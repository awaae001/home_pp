import * as THREE from 'three';
import type { Vector2Like } from 'three';
import { clamp01, easeOutCubic, ramp, smoothstep } from './math';
import type {
  EndingState,
  StoryBeats,
  Stair,
  StairPose,
  WalkLayout,
  WalkLayoutInput,
  WalkPath,
  WalkState,
} from './types';

/** 男人站在离镜头多远（占最终镜头到窗口距离的比例）、多高（占画面高度）、停在画面哪里（NDC x） */
const MAN_DEPTH = 0.66;
const MAN_HEIGHT = 0.55;
const MAN_STOP = -0.45;
/** 舱往左挪多远（占半屏宽） */
const MAN_FOLLOW = 2;
/** 舱挪动时男人比窗户快一点，最后停在这里（NDC x） */
const MAN_END = 0.4;
/** 跟拍结束后舱接着往左挪多远（占半屏宽），他钉在画面右边继续走 */
const MEET_SHIFT = 1.5;
/** 飞船飞过时他接着往前走，舱接着往左挪多远（占半屏宽），速度和前面差不多 */
const ONWARD_SHIFT = 1.8;
/** 镜头远拉时他还在走，舱接着往左挪多远（占半屏宽） */
const PULL_SHIFT = 2.7;
/** 对面的人和他同时出发、同样步速，在这一段的这个位置擦肩而过 */
const PASS_AT = 0.3;
/** 对面的人比他离窗户近一点（占他到镜头距离的比例），擦肩时在他身后 */
const OTHER_BEHIND = 0.1;
/** 楼梯（按男人身高）：多宽、多深、多陡、几级、底下平台多长、井口往窗那边让出多少 */
const STAIR_WIDTH = 0.6;
const STAIR_DEPTH = 1.3;
const STAIR_SLOPE = Math.tan(THREE.MathUtils.degToRad(40));
const STAIR_STEPS = 10;
const STAIR_LANDING = 0.3;
const STAIR_BACK = 0.1;
/** 走到底以后再往地板下面钻多远，保证整个人都被地板挡住 */
const STAIR_BEYOND = 0.5;
/** 远拉进行到这里时，他走到脚下那根带红刻度的窗棂前，转身朝镜头走下楼梯 */
const STAIR_AT = 0.25;
/** 转身用多长的路（按身高） */
const TURN = 0.2;

/** 跟拍结束时玻璃往左挪了多少（NDC），用来摆后面玻璃上的字 */
export const GLASS_FOLLOW_SHIFT = MAN_FOLLOW * MAN_DEPTH;
export const GLASS_ONWARD_SHIFT = (MAN_FOLLOW + MEET_SHIFT + ONWARD_SHIFT) * MAN_DEPTH;

/**
 * 最后一段（0~1）：镜头接着往右走，走廊尽头一块斜着的黑块把画面整个盖住（COVERED 时盖满）；
 * 盖住时走廊偷偷换成飞船，中间黑着的这段放借物表；从 REVEAL 开始黑块淡掉，飞船从大缩到小，像镜头再次拉远
 */
export const ENDING_COVERED = 0.4;
const ENDING_REVEAL = 0.545;
const ENDING_CLEAR = 0.75;
/** 引擎点火：黑块快淡完时点着，拉远途中推到全开 */
const ENDING_IGNITE = 0.635;
const ENDING_FULL_THRUST = 0.91;
/** 借物表：黑块快盖满时就淡入，盖满时已经完全显示；黑块开始淡掉时才跟着淡出 */
const CREDITS_IN = 0.04;
const CREDITS_OUT = 0.08;
/** 玻璃上的字在黑块盖过来的这段里淡掉（字在网页上，黑块挡不住） */
const GLASS_INK_FADE = 0.25;
/** 黑块前沿的斜率：地板往上每高 1，前沿往画面右边退多少 */
export const END_SLANT = 1;
/** 飞船在画面上的长度（按半屏宽）：刚露出来时、拉远以后（约 4% 屏宽） */
const SHIP_NEAR = 2.5;
const SHIP_FAR = 0.08;
/** 船身偏向镜头多少，从前右方看飞船 */
export const SHIP_YAW = THREE.MathUtils.degToRad(35);
/** 拉远以后飞船停在太阳那半边的正中间（NDC，沿太阳方向） */
const SHIP_ON_SUN = 0.5;
/** 拉远时主镜头同时变焦到几倍：飞船越拉越小，太阳反而越涨越大 */
const ENDING_LENS = 3;

/** 按最终镜头把整条走廊、楼梯和两个人的路线算出来 */
export function createWalkLayout({
  tanH,
  tanV,
  finalDistance,
  floorNdc,
  pullExtra,
  strideFor,
  unit,
  ticks,
  sunLimb,
  sunSide,
}: WalkLayoutInput): WalkLayout {
  const floorY = finalDistance * tanV * floorNdc;
  const glassHalfWidth = finalDistance * tanH;

  // 局部 x 和画面左右是反的（窗口绕 y 转了半圈）
  const distance = finalDistance * MAN_DEPTH;
  const height = MAN_HEIGHT * 2 * distance * tanV;
  const halfWidth = distance * tanH;
  const fromX = halfWidth + strideFor(height);
  const stopX = -MAN_STOP * halfWidth;
  const enter = fromX - stopX;
  const follow = MAN_FOLLOW * halfWidth;
  const driftLength = (MAN_END - MAN_STOP) * halfWidth;

  const meet = MEET_SHIFT * halfWidth;
  const onward = ONWARD_SHIFT * halfWidth;
  const pull = PULL_SHIFT * halfWidth;
  const walkLength = enter + follow + meet + onward + pull;

  const z = -(finalDistance - distance);
  const pullEnd = fromX - walkLength - driftLength;

  // 楼梯口在红刻度那根窗棂脚下，顺着地砖往镜头这边下去
  const depth = STAIR_DEPTH * height;
  const run = depth / STAIR_SLOPE;
  const top = -z;
  const end = top + run + STAIR_LANDING * height;
  const downLength = end + STAIR_BEYOND * height - top;
  // 挑离 STAIR_AT 那一刻他脚下最近的刻度，而且走到以后剩下的路够他走完楼梯
  const target = pullEnd + (1 - STAIR_AT) * pull;
  const marks = ticks.map((x) => x * unit).filter((x) => x >= pullEnd + downLength);
  const stairX = marks.reduce(
    (best, x) => (Math.abs(x - target) < Math.abs(best - target) ? x : best),
    marks[0] ?? target,
  );
  const toStair = fromX - stairX;
  const turnLength = TURN * height;
  const half = STAIR_WIDTH * height / 2;
  const stair: Stair = {
    x0: stairX - half,
    x1: stairX + half,
    back: top - STAIR_BACK * height,
    top,
    end,
    run,
    depth,
    steps: STAIR_STEPS,
  };

  // 走廊尽头：远拉结束时刚好在画面右边外；窗玻璃那一层上，画面半宽 seenX、地板往上到画面顶 seenY
  const cameraX = enter - walkLength;
  const seenX = (finalDistance + pullExtra) * tanH;
  const seenY = (finalDistance + pullExtra) * tanV;
  const xEnd = cameraX - seenX * 1.2;
  // 斜前沿扫过整个画面（画面顶那一角最后盖上）还要挪多远
  const approach = cameraX - xEnd + seenX + END_SLANT * (seenY - floorY) + seenX * 0.1;

  // 对面的人从开头就在走、一直走到最后：倒推出发点，让他在 PASS_AT 正好走到他身边
  const passX = pullEnd + pull + onward + (1 - PASS_AT) * meet;
  const otherFrom = passX - (enter + follow + PASS_AT * meet);

  return {
    floorY,
    glassHalfWidth,
    height,
    z,
    otherZ: z + OTHER_BEHIND * distance,
    fromX,
    toStair,
    downLength,
    turnLength,
    walkLength,
    enter,
    follow,
    driftLength,
    stair,
    walkPath: { enter, follow, meet, onward, pull },
    otherFrom,
    xEnd,
    approach,
    finalDistance,
    pullExtra,
    seenX,
    seenY,
    sunLimb,
    sunSide,
  };
}

/** 男人从起点走了多远：走路这段走到擦肩而过，飞船飞过、走廊推远时都接着走 */
export function walkDistance({ walk, fly, pull }: StoryBeats, path: WalkPath): number {
  return walk * (path.enter + path.follow + path.meet) + fly * path.onward + pull * path.pull;
}

/** 走廊往窗外推了多远（世界单位） */
export const pullDistance = (pull: number, layout: WalkLayout): number => smoothstep(pull) * layout.pullExtra;

/** 走廊挪到哪、两个人各走到哪 */
export function computeWalkState(distance: number, layout: WalkLayout): WalkState {
  // 局部 +x 是画面左边；舱挪多少他就多走多少，再加一点领先量，领先量两头都缓
  const t = ramp(distance, layout.enter, layout.enter + layout.follow);
  const trackX = THREE.MathUtils.clamp(distance - layout.enter, 0, layout.walkLength - layout.enter);
  const walked = Math.min(distance, layout.enter) + trackX + layout.driftLength * smoothstep(t);

  return {
    trackX,
    walked,
    walkerProgress: Math.min(walked / (layout.toStair + layout.downLength), 1),
    otherProgress: clamp01(distance / layout.walkLength),
  };
}

/** 走到楼梯口以后：停在窗棂脚下，转身朝镜头，顺着台阶往下 */
export function computeStairPose(walked: number, layout: WalkLayout): StairPose | undefined {
  const turned = walked - layout.toStair;
  if (turned <= 0) {
    return undefined;
  }

  const { stair } = layout;
  const v = stair.top + Math.min(turned, layout.downLength);

  return {
    x: (stair.x0 + stair.x1) / 2,
    y: layout.floorY - clamp01((v - stair.top) / stair.run) * stair.depth,
    z: -v,
    rotationY: -Math.PI / 2 * smoothstep(turned / layout.turnLength),
  };
}

/** 借物表的不透明度：整个黑屏都在，前后各搭一点黑块盖过来、淡掉的过程 */
export function creditsOpacity(t: number): number {
  return smoothstep(ramp(t, ENDING_COVERED - CREDITS_IN, ENDING_COVERED))
    * (1 - smoothstep(ramp(t, ENDING_REVEAL, ENDING_REVEAL + CREDITS_OUT)));
}

/** 玻璃上那些字的不透明度 */
export const glassInkOpacity = (t: number): number => 1 - ramp(t, 0, GLASS_INK_FADE);

/** 飞船拉远的进度：黑块开始淡掉时从 0 起步，快进慢出 */
const endingBack = (t: number): number => easeOutCubic(ramp(t, ENDING_REVEAL, 1));

/**
 * 最后一段主镜头的变焦：放大 lens 倍，画面中心（原画面的 NDC）跟着挪到太阳边缘，
 * 拉远结束时太阳边缘正好在画面中间，太阳占半个画面
 */
export function endingView(t: number, sunLimb: Vector2Like): { lens: number; x: number; y: number } {
  const eased = endingBack(t);
  return { lens: ENDING_LENS ** eased, x: sunLimb.x * eased, y: sunLimb.y * eased };
}

/** 最后一段：走到尽头、换飞船、再拉远 */
export function computeEndingState(t: number, layout: WalkLayout): EndingState {
  // 接着走路结束的位置继续往右走，直到黑块盖满
  const trackX = layout.walkLength - layout.enter + layout.approach * Math.min(t / ENDING_COVERED, 1);

  // 黑块淡掉时镜头正停在船头：机头在画面中间，船身往左伸；
  // 接着飞船从大缩到小、挪到太阳前面，像镜头从船头往后拉远。下面先按最终画面（NDC）算
  const eased = endingBack(t);
  const view = endingView(t, layout.sunLimb);
  const seen = SHIP_NEAR * (SHIP_FAR / SHIP_NEAR) ** eased;
  const nose = seen / 2 * Math.cos(SHIP_YAW) * (1 - eased);
  const x = layout.sunSide.x * SHIP_ON_SUN * eased - nose;
  const y = layout.sunSide.y * SHIP_ON_SUN * eased;

  // 换回变焦前的画面，再换成窗口平面上的长度（局部 +x 是画面左边）
  return {
    trackX,
    // 盖满以后偷偷换：走廊、男人都收掉，换成飞船
    swapped: t >= ENDING_COVERED,
    clear: ramp(t, ENDING_REVEAL, ENDING_CLEAR),
    shipLength: seen / view.lens * layout.seenX,
    shipX: -(x / view.lens + view.x) * layout.seenX,
    shipY: (y / view.lens + view.y) * layout.seenY,
    thrust: ramp(t, ENDING_IGNITE, ENDING_FULL_THRUST),
  };
}
