import * as THREE from 'three';
import { SUN_RADIUS } from '../celestialObjects';
import { CENTER_TARGET, DEFAULT_POSITION, DESKTOP_TARGET, isDesktop } from '../scene';
import { followScalar, ramp, smoothstep } from '../utils';
import { endingView, retreatDistance } from './path';
import { VOYAGE_YAW, createVoyageRoute } from './voyagePath';
import type { VoyageRoute } from './voyagePath';
import type { ObservationDeck, StoryBeats, StoryCamera, VoyageState } from './types';

const SUN = CENTER_TARGET;
/** 全景就是星图的默认视角 */
const PANORAMA = DEFAULT_POSITION;
const PANORAMA_TARGET = { desktop: DESKTOP_TARGET, mobile: CENTER_TARGET };
/** 关于我：从斜上方贴近太阳，抬高一点避开行星和小行星带 */
const ABOUT_POSITION = new THREE.Vector3(0.18, 0.55, 0.95).normalize().multiplyScalar(2.2).add(new THREE.Vector3(0, -0.5, 0));
/** 太阳中心在画面里的位置（NDC）：放到画面外，只露出边缘——桌面占左边约 40%，手机占上面约 40% */
const ABOUT_SCREEN = { desktop: [-1.52, 0], mobile: [0, 2] } as const;
/** 倒退距离：第 2 镜窗棂入画，第 3 镜看到地板 */
const PULLBACK = 0.5;
const PULLBACK_FAR = 1;
const WINDOW_GAP = 0.1;
const PANE_DISTANCE = PULLBACK - WINDOW_GAP;
const FINAL_DISTANCE = PULLBACK_FAR - WINDOW_GAP;
/** 飞船飞过以后走廊往窗外推多远：主镜头不动，太阳和星星不变，只有走廊远去 */
const PULL_EXTRA = 0.7;
/** 第 3 镜里地板和窗脚的交线在画面上的高度（NDC） */
const FLOOR_NDC = -0.6;

/** 还没到结尾，不变焦 */
const NO_ZOOM: StoryBeats = { walk: 0, fly: 0, pull: 0, ending: 0, retreat: 0, voyage: 0, home: 0 };
/** 远航刚开始的这一段，镜头从慢慢追改成紧跟（航线本身已经够平滑，再追会和飞船错开） */
const GRIP_IN = 0.06;
/** 收尾时镜头在 home 的这一段之前飞回星图视角 */
const HOME_ARRIVE = 0.78;

const FORWARD = new THREE.Vector3(0, 0, -1);
const BACKWARD = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);

type ScreenKind = keyof typeof ABOUT_SCREEN;

export function createStoryCamera(
  camera: THREE.PerspectiveCamera,
  target: THREE.Vector3,
  deck: ObservationDeck,
): StoryCamera {
  const aboutRotation = new THREE.Quaternion();
  const panoramaRotation = new THREE.Quaternion();
  const pullbackAxis = new THREE.Vector3();
  const wantPosition = new THREE.Vector3();
  const wantRotation = new THREE.Quaternion();
  const offset = new THREE.Vector3();
  /** 最后一镜里太阳离画面中心最近的那一点边缘（NDC） */
  const sunLimb = new THREE.Vector2();
  let sunDepth = 0;
  /** 远航的航线，和它的坐标系在世界里的位置、朝向 */
  let route: VoyageRoute | undefined;
  const routeOrigin = new THREE.Vector3();
  const routeRotation = new THREE.Quaternion();
  const yawRotation = new THREE.Quaternion();
  /** 远航时镜头跟得多紧：0 慢慢追，1 完全贴住 */
  let grip = 0;
  let lastKind: ScreenKind | undefined;
  let lastFov = 0;
  let lastAspect = 0;

  /** 关于我那一镜沿视线往后退 distance 的位置 */
  const pullbackPoint = (distance: number): THREE.Vector3 => (
    new THREE.Vector3().copy(ABOUT_POSITION).addScaledVector(pullbackAxis, distance)
  );

  /** 按画面比例重新取景，摆好观景窗 */
  const frame = (kind: ScreenKind, tanH: number, tanV: number): void => {
    const [sx, sy] = ABOUT_SCREEN[kind];
    const look = new THREE.Matrix4();
    const sunInCamera = new THREE.Vector3(sx * tanH, sy * tanV, -1).normalize();

    // 先看向太阳，再把太阳移到指定的屏幕位置
    aboutRotation
      .setFromRotationMatrix(look.lookAt(ABOUT_POSITION, SUN, camera.up))
      .multiply(new THREE.Quaternion().setFromUnitVectors(sunInCamera, FORWARD));
    panoramaRotation.setFromRotationMatrix(look.lookAt(PANORAMA, PANORAMA_TARGET[kind], camera.up));
    pullbackAxis.copy(BACKWARD).applyQuaternion(aboutRotation);
    sunDepth = new THREE.Vector3().subVectors(ABOUT_POSITION, SUN).dot(pullbackAxis);

    // 太阳在最后一镜里离中心多远、张开多大角，算出它靠画面中心的边缘
    const sunFromFinal = pullbackPoint(PULLBACK_FAR).negate().add(SUN)
      .applyQuaternion(aboutRotation.clone().invert());
    const limbAngle = sunFromFinal.angleTo(FORWARD) - Math.asin(SUN_RADIUS / sunFromFinal.length());
    const side = new THREE.Vector2(sx, sy).normalize();
    sunLimb.set(side.x / tanH, side.y / tanV).multiplyScalar(Math.tan(limbAngle));

    // 窗棂按第 2 镜取景，地板高度按第 3 镜取景
    deck.place(pullbackPoint(WINDOW_GAP), aboutRotation, {
      tanH,
      tanV,
      paneDistance: PANE_DISTANCE,
      finalDistance: FINAL_DISTANCE,
      floorNdc: FLOOR_NDC,
      pullExtra: PULL_EXTRA,
      sunLimb,
      sunSide: side,
    });

    // 航线接在后退结束的镜头后面
    route = createVoyageRoute(tanH, tanV);
    routeRotation.copy(aboutRotation).multiply(yawRotation.setFromAxisAngle(UP, VOYAGE_YAW));
    routeOrigin.copy(route.from).applyQuaternion(routeRotation).negate()
      .add(pullbackPoint(PULLBACK_FAR + retreatDistance(1)));
    deck.voyage.place(routeOrigin, routeRotation);
  };

  /** 远航和收尾这两段镜头该在哪 */
  const voyageShot = ({ voyage, home }: StoryBeats): VoyageState | undefined => {
    if (!route || voyage <= 0) {
      return undefined;
    }
    const state = route.at(voyage);
    wantPosition.copy(state.camera).applyQuaternion(routeRotation).add(routeOrigin);
    wantRotation.copy(routeRotation).multiply(yawRotation.setFromAxisAngle(UP, state.yaw));
    const back = smoothstep(home / HOME_ARRIVE);
    wantPosition.lerp(PANORAMA, back);
    wantRotation.slerp(panoramaRotation, back);
    return state;
  };

  /**
   * 结尾飞船拉远时主镜头同时变焦：在原画面里取一块小画面放大，中心挪到太阳边缘。
   * 按画面比例给 fullWidth / fullHeight，setViewOffset 才不会把 aspect 改掉
   */
  const zoomTo = (beats: StoryBeats): void => {
    const view = endingView(beats, sunLimb);
    if (view.lens <= 1) {
      if (camera.view?.enabled) {
        camera.clearViewOffset();
      }
      return;
    }
    const { aspect } = camera;
    const size = 1 / view.lens;
    camera.setViewOffset(aspect, 1, (view.x + 1 - size) / 2 * aspect, (1 - view.y - size) / 2, size * aspect, size);
  };

  return {
    update: (progress, follow, beats) => {
      const kind: ScreenKind = isDesktop() ? 'desktop' : 'mobile';
      if (kind !== lastKind || camera.fov !== lastFov || camera.aspect !== lastAspect) {
        lastKind = kind;
        lastFov = camera.fov;
        lastAspect = camera.aspect;
        const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        frame(kind, tanV * camera.aspect, tanV);
      }

      const voyage = voyageShot(beats);
      if (voyage) {
        // 位置和朝向已经在 voyageShot 里算好
      } else if (progress <= 1) {
        const t = smoothstep(progress);
        wantPosition.lerpVectors(PANORAMA, ABOUT_POSITION, t);
        wantRotation.slerpQuaternions(panoramaRotation, aboutRotation, t);
      } else {
        // 沿视线倒退，1 → 3 一条缓动，中点正好是 PULLBACK；飞船拉远以后接着往后退
        const back = smoothstep((progress - 1) / 2) * PULLBACK_FAR + retreatDistance(beats.retreat);
        wantPosition.copy(ABOUT_POSITION).addScaledVector(pullbackAxis, back);
        wantRotation.copy(aboutRotation);
      }

      zoomTo(beats);
      grip = followScalar(grip, voyage ? 1 : 0, follow * 0.5);
      const chase = THREE.MathUtils.lerp(follow, 1, grip * ramp(beats.voyage, 0, GRIP_IN));
      camera.position.lerp(wantPosition, chase);
      camera.quaternion.slerp(wantRotation, chase);
      // 同步 OrbitControls 的 target，切回星图时不跳
      target.copy(FORWARD).applyQuaternion(camera.quaternion)
        .multiplyScalar(camera.position.length())
        .add(camera.position);

      const moving = camera.position.distanceToSquared(wantPosition) > 1e-6
        || 1 - Math.abs(camera.quaternion.dot(wantRotation)) > 1e-7;
      if (voyage) {
        return { inside: true, glass: 0, zoom: 1, moving, voyage };
      }

      // 镜头离倒退中轴线有多远：还在从全景飞过来的路上时，不显示窗框也不缩放
      offset.subVectors(camera.position, ABOUT_POSITION);
      const back = offset.dot(pullbackAxis);
      const inside = progress > 1 && back > 1e-3
        && offset.addScaledVector(pullbackAxis, -back).lengthSq() < 0.02 ** 2;

      return {
        inside,
        glass: inside ? ramp(back, WINDOW_GAP, PULLBACK) : 0,
        zoom: inside ? sunDepth / (sunDepth + back) : 1,
        moving,
      };
    },
    reset: () => zoomTo(NO_ZOOM),
    release: () => {
      grip = 0;
    },
  };
}
