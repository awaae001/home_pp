import * as THREE from 'three';
import type { Vector2Like } from 'three';
import { clamp01, ramp, smoothstep } from './math';
import type {
  EndingState,
  EndingWords,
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
/** 那句话放在哪：镜头退到飞船看上去这么长（按半屏宽）时正好从它旁边穿过 */
const WORDS_PASS = 0.35;
/** 穿过以后，字从这么大缩到这么大的途中淡入 */
const WORDS_FADE_FROM = 8;
const WORDS_FADE_TO = 3;
/** 那句话停在太阳对面那半边的正中间（NDC，变焦后的画面） */
const WORDS_ON_DARK = 0.5;
/**
 * 飞船拉远以后镜头不停，接着沿视线一路往后退（retreat 0~1）：
 * 途中飞船点火往外飞、视角恢复，那句话淡掉，再从第二句话旁边退过去。
 * 画面一直按同样的速度往小里缩：视角恢复和镜头后退加起来，每屏缩的倍数和飞船拉远时一样（每屏约 e^3.6），
 * 所以这段的屏数要和 AboutSections 里一起改
 */
/** 后退开始时镜头到飞船的距离（最终镜头到窗口 + 走廊推远），按它算后退的缩放 */
const RETREAT_FROM = 1.6;
/** 一路退多远（世界单位），退到能看见整个太阳系 */
const RETREAT_FAR = 38;
/** 这段一共缩了多少（对数）：视角恢复 + 镜头后退 */
const RETREAT_ZOOM = Math.log(ENDING_LENS) + Math.log(1 + RETREAT_FAR / RETREAT_FROM);
/** 前面这段视角恢复和镜头后退各占一半速度，之后只剩后退 */
const UNZOOM_END = 2 * Math.log(ENDING_LENS) / RETREAT_ZOOM;
/** 点火推到全开 */
const IGNITE_FULL = 0.12;
/** 什么时候起步 */
const LAUNCH_GO = 0.05;
/**
 * 后退结束时飞船飞到哪：完整画面里的位置（NDC）和离镜头多远（世界单位）。
 * 它一直没离开过画面，只是成了右下方的一个小点；远航的镜头从这里推过去追它
 */
export const HANDOFF = { x: 0.5, y: -0.28, depth: 55 } as const;
/** 远航里飞船多长（世界单位）：故意做得很小，太空才显得大、船才显得沉 */
export const SHIP_LENGTH = 0.6;
/** 起飞路上上下飘多少（NDC），不是一条尺子画的直线 */
const LAUNCH_SWAY = 0.035;
/** 那句话淡掉的这一段 */
const WORDS_GONE_FROM = 0.35;
const WORDS_GONE_TO = 0.5;
/** 第二句话摆在后退路上，镜头退过这么远（世界单位）时从它旁边穿过 */
const DULL_AT = 2.6;
/** 远航走到这里时第二句话已经淡掉 */
const DULL_GONE = 0.035;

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
    tanH,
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

/** 飞船拉远的进度：黑块开始淡掉时起步，匀速，结束时接上镜头往后退 */
const endingBack = (t: number): number => ramp(t, ENDING_REVEAL, 1);

/** 飞船在画面上多长（按半屏宽） */
const shipSeen = (eased: number): number => SHIP_NEAR * (SHIP_FAR / SHIP_NEAR) ** eased;

interface EndingView {
  readonly lens: number;
  readonly x: number;
  readonly y: number;
}

const lensAt = (eased: number, sunLimb: Vector2Like): EndingView => (
  { lens: ENDING_LENS ** eased, x: sunLimb.x * eased, y: sunLimb.y * eased }
);

/**
 * 最后一段主镜头的变焦：放大 lens 倍，画面中心（原画面的 NDC）跟着挪到太阳边缘，
 * 拉远结束时太阳边缘正好在画面中间，太阳占半个画面；接着往后退时再恢复到原来的视角
 */
export function endingView({ ending, retreat }: StoryBeats, sunLimb: Vector2Like): EndingView {
  return lensAt(endingBack(ending) * (1 - ramp(retreat, 0, UNZOOM_END)), sunLimb);
}

/** 拉远以后镜头又往后退了多远（世界单位）：总缩放匀速，扣掉视角恢复那部分，剩下的交给后退 */
export function retreatDistance(retreat: number): number {
  const zoom = RETREAT_ZOOM * retreat - Math.log(ENDING_LENS) * ramp(retreat, 0, UNZOOM_END);
  return RETREAT_FROM * Math.expm1(zoom);
}

/** 字从身边穿过以后，从这么大缩到这么大的途中淡入 */
const passOpacity = (pass: number): number => (pass > 0 ? smoothstep(ramp(pass, WORDS_FADE_FROM, WORDS_FADE_TO)) : 0);

/**
 * 结尾那句话（NDC 位置、缩放、不透明度）：它早就摆在那里，镜头往后退时从它旁边穿过，
 * 它从画面外涌进来、越缩越小，停在太阳对面；接着跟着视角恢复、镜头后退一起缩，然后淡掉
 */
export function endingWords(beats: StoryBeats, sunLimb: Vector2Like, sunSide: Vector2Like): EndingWords {
  const away = 1 / shipSeen(endingBack(beats.ending)) - 1 / WORDS_PASS;
  const pass = away > 0 ? (1 / SHIP_FAR - 1 / WORDS_PASS) / away : 0;
  // 先按拉远结束时的变焦画面摆好，换回原画面，再跟着镜头后退往画面中心缩，最后换成这一帧的画面
  const settled = lensAt(1, sunLimb);
  const view = endingView(beats, sunLimb);
  const recede = RETREAT_FROM / (RETREAT_FROM + retreatDistance(beats.retreat));
  const fullX = (-sunSide.x * WORDS_ON_DARK * pass / settled.lens + settled.x) * recede;
  const fullY = (-sunSide.y * WORDS_ON_DARK * pass / settled.lens + settled.y) * recede;
  return {
    x: (fullX - view.x) * view.lens,
    y: (fullY - view.y) * view.lens,
    scale: pass / settled.lens * recede * view.lens,
    opacity: passOpacity(pass) * (1 - smoothstep(ramp(beats.retreat, WORDS_GONE_FROM, WORDS_GONE_TO))),
  };
}

/** 第二句话：摆在后退的路上，镜头从它旁边退过去，停在太阳对面，镜头转身时淡掉 */
export function retreatWords({ retreat, voyage }: StoryBeats, sunSide: Vector2Like): EndingWords {
  const depth = retreatDistance(retreat) - DULL_AT;
  const pass = depth > 0 ? (RETREAT_FAR - DULL_AT) / depth : 0;
  return {
    x: -sunSide.x * WORDS_ON_DARK * pass,
    y: -sunSide.y * WORDS_ON_DARK * pass,
    scale: pass,
    opacity: passOpacity(pass) * (1 - smoothstep(ramp(voyage, 0, DULL_GONE))),
  };
}

/** 最后一段：走到尽头、换飞船、再拉远；镜头接着往后退时点火往外飞 */
export function computeEndingState({ ending: t, retreat }: StoryBeats, layout: WalkLayout): EndingState {
  // 接着走路结束的位置继续往右走，直到黑块盖满
  const trackX = layout.walkLength - layout.enter + layout.approach * Math.min(t / ENDING_COVERED, 1);

  // 黑块淡掉时镜头正停在船头：机头在画面中间，船身往左伸；
  // 接着飞船从大缩到小、挪到太阳前面，像镜头从船头往后拉远。下面先按最终画面（NDC）算
  const eased = endingBack(t);
  // 飞船摆在世界里，起飞时恢复视角不影响它的位置
  const view = lensAt(eased, layout.sunLimb);
  const seen = shipSeen(eased);
  const nose = seen / 2 * Math.cos(SHIP_YAW) * (1 - eased);
  const x = layout.sunSide.x * SHIP_ON_SUN * eased - nose;
  const y = layout.sunSide.y * SHIP_ON_SUN * eased;

  // 下面是变焦前的画面（NDC）和离镜头的距离；没起飞时飞船停在世界里不动，镜头后退它就往画面中心缩
  const behind = 1 + retreatDistance(retreat) / RETREAT_FROM;
  let shipX = (x / view.lens + view.x) / behind;
  let shipY = (y / view.lens + view.y) / behind;
  let depth = RETREAT_FROM * behind;
  let length = seen / view.lens;
  if (retreat > 0) {
    // 起步很慢，越来越快，到最后速度还在，正好接上远航
    const t = ramp(retreat, LAUNCH_GO, 1);
    const flown = t * t * (2.2 - 1.2 * t);
    const { tanH } = layout;
    shipX = THREE.MathUtils.lerp(shipX, HANDOFF.x, flown);
    shipY = THREE.MathUtils.lerp(shipY, HANDOFF.y, flown) + LAUNCH_SWAY * Math.sin(flown * Math.PI * 2) * (1 - flown);
    depth *= (HANDOFF.depth / (RETREAT_FROM + RETREAT_FAR)) ** flown;
    length = THREE.MathUtils.lerp(length, SHIP_LENGTH / (HANDOFF.depth * tanH), flown);
  }
  const wide = depth / RETREAT_FROM;

  // 换成窗口坐标系里的长度（局部 +x 是画面左边，+z 朝窗外）
  return {
    trackX,
    // 盖满以后偷偷换：走廊、男人都收掉，换成飞船
    swapped: t >= ENDING_COVERED,
    clear: ramp(t, ENDING_REVEAL, ENDING_CLEAR),
    shipLength: length * layout.seenX * wide,
    shipX: -shipX * layout.seenX * wide,
    shipY: shipY * layout.seenY * wide,
    shipZ: depth - RETREAT_FROM * behind,
    thrust: ramp(retreat, 0, IGNITE_FULL),
  };
}
