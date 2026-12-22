import * as THREE from 'three';
import { ramp, smoothstep } from './math';
import { HANDOFF, SHIP_YAW } from './path';
import type { VoyageState } from './types';

/*
 * 「远航」这段的路线和时间，只做计算。
 * 坐标都在航线自己的坐标系里：x 是前进方向（画面右边），y 朝上，z 朝镜头；星星和飞船在 z = 0 附近，
 * 坐标系在世界里怎么摆由 storyCamera 按后退结束的镜头算好。
 */

/** 远航里每一小段占几屏，加起来要等于 AboutSections 里的 VOYAGE_SCREENS */
const TURN = 1.5;
const SAIL = 3;
const BURST = 0.5;
const LOOK = 1;
const TOTAL = TURN + SAIL + BURST + LOOK;

/** 一路点亮的星：位置和颜色，横着间隔一样；顺序和 VoyageOverlay 里的文字一样 */
export const STATIONS: readonly { readonly at: readonly [number, number]; readonly color: number }[] = [
  { at: [6, 0.3], color: 0x4aa8ff }, // Hexo
  { at: [17, 2], color: 0xf7df1e }, // JavaScript
  { at: [28, 0], color: 0x6ea8dc }, // Python
  { at: [39, 1.6], color: 0x00add8 }, // Go
  { at: [50, 0.4], color: 0xce422b }, // Rust
  { at: [61, -2.2], color: 0xa8b9cc }, // C
  { at: [72, -7.2], color: 0xffffff }, // AI
];
export const RUST = 4;
const C = 5;
const AI = 6;

/*
 * 飞船是个大家伙，不能跟着星星上下拐：它几乎一直线匀速往前开，星星在航线上方，从下面开过去时点亮；
 * 只有过了 Rust 才慢慢压低船头往下沉，坡度是一点点加上去的。
 */
const SPACING = 11;
const FIRST = STATIONS[0].at[0];
/** 航线比星星低多少 */
const COURSE_Y = -2.4;
/** 往下沉：压到多陡、从哪开始压、压到底时走到哪 */
const SINK_SLOPE = 0.5;
const SINK_FROM = RUST;
const SINK_FULL = C + 0.2;
/** 船头比航线早一点转过去（按星星的间隔）：大船都是先转头，再慢慢拐过去 */
const NOSE_AHEAD = 0.2;
const courseX = (stop: number): number => FIRST + stop * SPACING;
const courseSlope = (stop: number): number => -SINK_SLOPE * smoothstep(ramp(stop, SINK_FROM, SINK_FULL));
/** 坡度从头积到这里，就是沉了多深 */
function courseY(stop: number): number {
  const u = ramp(stop, SINK_FROM, SINK_FULL);
  const easing = (SINK_FULL - SINK_FROM) * (u ** 3 - u ** 4 / 2);
  return COURSE_Y - SINK_SLOPE * SPACING * (easing + Math.max(stop - SINK_FULL, 0));
}

/** 前进方向相对后退那段视线往右转了多少：和飞船起飞的航向完全一样，它一条线飞到底 */
export const VOYAGE_YAW = -SHIP_YAW;
const UP = new THREE.Vector3(0, 1, 0);

/** 跟拍时镜头离航线多远；窄屏上退远一点，让半屏至少能看到这么宽 */
const NEAR_DEPTH = 9.5;
const NEAR_HALF_WIDTH = 8;
/** 跟拍时镜头比飞船靠前多少 */
const LEAD = 0.8;
/** 刚进来时镜头还带着上一段后退的惯性（每屏多远）：先再退远一点，然后才推过去追飞船 */
const DRIFT_BACK = 100;
const SAIL_SPEED = (C + 1) * SPACING / SAIL;

/** 回望时整个星座占画面多宽、多高 */
const FIT_WIDTH = 0.66;
const FIT_HEIGHT = 0.5;

const bounds = new THREE.Box2().setFromPoints(STATIONS.map(({ at }) => new THREE.Vector2(...at)));
const middle = bounds.getCenter(new THREE.Vector2());
const extent = bounds.getSize(new THREE.Vector2());

/** 滚到第几屏时飞到第几颗星：从头到尾一个速度，还没到第一颗时是负数 */
const stopAt = (screen: number): number => (screen - TURN) / SAIL * (C + 1) - 1;

/** 飞船在航线上的位置和朝向；它一直匀速往前，不会停 */
export function shipAt(stop: number, position: THREE.Vector3, forward: THREE.Vector3): void {
  position.set(courseX(stop), courseY(stop), 0);
  forward.set(1, courseSlope(stop + NOSE_AHEAD), 0).normalize();
}

export interface VoyageRoute {
  /** 转身开始时镜头在航线坐标系里的位置，用来把坐标系摆进世界 */
  readonly from: THREE.Vector3;
  /** 走到 t（0~1）时镜头、星星各是什么样；返回的对象每次复用 */
  readonly at: (t: number) => VoyageState;
}

/** 按画面比例算好整条航线 */
export function createVoyageRoute(tanH: number, tanV: number): VoyageRoute {
  const near = Math.max(NEAR_DEPTH, NEAR_HALF_WIDTH / tanH);
  const far = Math.max(extent.x / 2 / FIT_WIDTH / tanH, extent.y / 2 / FIT_HEIGHT / tanV);

  const ship = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const camera = new THREE.Vector3();
  const pulled = new THREE.Vector3(middle.x, middle.y, far);

  // 刚进来时飞船正好在上一段留下的位置（HANDOFF），反推镜头在哪
  shipAt(stopAt(0), ship, forward);
  const from = new THREE.Vector3(HANDOFF.x * tanH, HANDOFF.y * tanV, -1)
    .multiplyScalar(-HANDOFF.depth)
    .applyAxisAngle(UP, SHIP_YAW)
    .add(ship);
  const settled = new THREE.Vector3(courseX(-1) + LEAD, 0, near);
  const speedIn = new THREE.Vector3(0, 0, DRIFT_BACK * TURN).applyAxisAngle(UP, SHIP_YAW);
  const speedOut = new THREE.Vector3(SAIL_SPEED * TURN, 0, 0);

  /** 追飞船：先顺着惯性退远，再推近，最后和它并排；三次 Hermite，两头速度接上前后两段 */
  const chase = (t: number): void => {
    const rest = 1 - t;
    camera.set(0, 0, 0)
      .addScaledVector(from, rest * rest * (1 + 2 * t))
      .addScaledVector(settled, t * t * (3 - 2 * t))
      .addScaledVector(speedIn, t * rest * rest)
      .addScaledVector(speedOut, -t * t * rest);
  };

  return {
    from,
    at: (t) => {
      const screen = t * TOTAL;
      const turn = ramp(screen, 0, TURN);
      const look = ramp(screen, TURN + SAIL + BURST, TOTAL);
      const stop = stopAt(screen);
      shipAt(stop, ship, forward);
      if (turn < 1) {
        chase(turn);
      } else {
        // 跟拍：和飞船并排往前走，一起往下沉；回望时镜头留下来退远，飞船自己接着飞
        camera.set(ship.x + LEAD, ship.y - COURSE_Y, near).lerp(pulled, smoothstep(look));
      }

      return {
        turn,
        stop,
        look,
        camera,
        yaw: SHIP_YAW * (1 - smoothstep(turn)),
        // 星星跟着镜头距离放大，拉远以后也看得清
        starScale: turn < 1 ? 1 : (camera.z / near) ** 0.75,
        rust: smoothstep(ramp(stop, RUST - 0.7, RUST - 0.05)) * (1 - smoothstep(ramp(stop, RUST + 0.6, C))),
        dim: smoothstep(ramp(stop, RUST + 0.3, C)) * (1 - smoothstep(ramp(look, 0.1, 0.7))),
        burst: ramp(screen, TURN + SAIL + BURST * 0.35, TURN + SAIL + BURST * 1.3),
      };
    },
  };
}

/** 路过第 i 颗星时那句话的不透明度：快到时出现，去下一颗的路上淡掉 */
export function stationInk(i: number, { stop, look }: VoyageState): number {
  const shown = smoothstep(ramp(stop, i - 0.45, i - 0.1));
  return i === AI
    ? shown * (1 - smoothstep(ramp(look, 0.05, 0.25)))
    : shown * (1 - smoothstep(ramp(stop, i + 0.35, i + 0.6)));
}

/** 第 i 颗星点亮了多少 */
export const stationLit = (i: number, stop: number): number => ramp(stop, i - 0.06, i + 0.12);
/** 点亮时往外扩的那一圈走到哪 */
export const stationRing = (i: number, stop: number): number => ramp(stop, i - 0.03, i + 0.45);
