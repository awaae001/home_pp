import type {
  Camera,
  Matrix4,
  Object3D,
  PerspectiveCamera,
  Quaternion,
  Vector2Like,
  Vector3,
} from 'three';

/** 后面几段各占几屏 */
export interface StoryScreens {
  readonly walk: number;
  readonly fly: number;
  readonly pull: number;
  readonly ending: number;
  readonly retreat: number;
  readonly voyage: number;
  readonly home: number;
}

/** 第 3 屏以后各段走到了哪，都是 0~1 */
export interface StoryBeats {
  /** 男人走进画面，舱往左挪，对面走来另一个他擦肩而过 */
  readonly walk: number;
  /** 飞船从窗外飞过，他接着往前走 */
  readonly fly: number;
  /** 他还在走，走廊往窗外推远，太阳和星星不变；中途他走下楼梯离场 */
  readonly pull: number;
  /** 走到走廊尽头被黑块盖住，偷偷换成飞船，再拉远，途中穿过那句话 */
  readonly ending: number;
  /** 镜头接着匀速往后退：飞船点火往外飞、视角恢复，那句话淡掉，再穿过第二句话 */
  readonly retreat: number;
  /** 镜头转过来重新跟上飞船，陪它往外飞，一路点亮星星，最后退远看见整个星座 */
  readonly voyage: number;
  /** 镜头飞回星图的默认视角，回到开头那句话 */
  readonly home: number;
}

/** 远航走到某一刻的样子，坐标都在航线坐标系里（见 voyagePath.ts） */
export interface VoyageState {
  /** 转身、回望各走到哪，0~1 */
  readonly turn: number;
  readonly look: number;
  /** 飞到第几颗星：负数还没到第一颗，0 第一颗，小数在两颗之间 */
  readonly stop: number;
  readonly camera: Vector3;
  /** 镜头左右转了多少，0 是正对航线 */
  readonly yaw: number;
  readonly starScale: number;
  /** Rust 那颗星胀到多大 */
  readonly rust: number;
  /** 窗外星空暗下去多少 */
  readonly dim: number;
  /** AI 那片小星星亮到哪 */
  readonly burst: number;
}

export interface Voyage {
  /** 航线坐标 → 世界坐标 */
  readonly frame: Matrix4;
  /** 航线坐标系在世界里怎么摆 */
  readonly place: (position: Vector3, rotation: Quaternion) => void;
  /** state 为空时整个藏起来；fade 是整体不透明度 */
  readonly update: (state: VoyageState | undefined, fade: number, time: number) => void;
  readonly dispose: () => void;
}

export interface StoryShot {
  /** 镜头已经在倒退线上，可以显示窗框 */
  readonly inside: boolean;
  /** 镜头退到玻璃后面的程度 0~1，用来淡入玻璃模糊 */
  readonly glass: number;
  /** 太阳所在平面的缩放（倒退时 < 1），用来让文字跟着太阳一起变小 */
  readonly zoom: number;
  /** 镜头是否还没到位 */
  readonly moving: boolean;
  /** 远航走到哪了，还没开始时为空 */
  readonly voyage?: VoyageState;
}

export interface StoryCamera {
  /**
   * progress：0 全景 → 1 关于我 → 2 倒退进舱内 → 3 继续往后收，看到地板，之后镜头不再动；
   * follow 是这一帧往目标追多少，beats 用来做结尾的变焦
   */
  readonly update: (progress: number, follow: number, beats: StoryBeats) => StoryShot;
  /** 撤掉结尾的变焦 */
  readonly reset: () => void;
  /** 镜头交给了用户：下次接手时慢慢追回来，不要直接跳过去 */
  readonly release: () => void;
}

export interface DeckLayout {
  readonly tanH: number;
  readonly tanV: number;
  readonly paneDistance: number;
  readonly finalDistance: number;
  readonly floorNdc: number;
  /** 走廊最后往窗外推多远，用来摆走廊尽头 */
  readonly pullExtra: number;
  /** 最后一镜里太阳靠画面中心的边缘（NDC），结尾变焦往这里推 */
  readonly sunLimb: Vector2Like;
  /** 太阳在画面哪个方向（单位向量） */
  readonly sunSide: Vector2Like;
}

/** 世界单位：enter 走进画面，follow 舱往左挪，meet 对面的人走来擦肩而过，onward 飞船飞过时接着走，pull 镜头远拉时接着走（中途下楼梯离场） */
export interface WalkPath {
  readonly enter: number;
  readonly follow: number;
  readonly meet: number;
  readonly onward: number;
  readonly pull: number;
}

export interface ObservationDeck {
  /** 按最终镜头摆好窗口、走廊和两个人 */
  readonly place: (center: Vector3, rotation: Quaternion, layout: DeckLayout) => void;
  readonly setVisible: (visible: boolean) => void;
  /** 按剧情这一帧摆好走廊、两个人和结尾飞船 */
  readonly update: (beats: StoryBeats) => DeckState;
  /** 远航里的飞船和星星 */
  readonly voyage: Voyage;
  readonly render: (camera: Camera) => void;
  readonly resize: () => void;
  readonly dispose: () => void;
}

export interface DeckState {
  /** 舱往左挪了多少（NDC），卡片和玻璃上的字跟着挪 */
  readonly shift: number;
  /** 玻璃平面在画面上缩到多少，玻璃上的字跟着缩 */
  readonly recede: number;
  /** 结尾那两句话 */
  readonly words: readonly [EndingWords, EndingWords];
}

/** 结尾那句话在画面上的样子：位置是 NDC（y 朝上） */
export interface EndingWords {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly opacity: number;
}

export interface Stair {
  /** 井口左右：x0 < x1 */
  readonly x0: number;
  readonly x1: number;
  /** 井口靠窗那头、最上面一级、井口靠镜头那头（v） */
  readonly back: number;
  readonly top: number;
  readonly end: number;
  /** 台阶水平总长、总深、级数 */
  readonly run: number;
  readonly depth: number;
  readonly steps: number;
}

export interface WalkerStage {
  /** 站在地板上的高度 */
  readonly floorY: number;
  /** 离窗口平面往舱里多远（局部 -z） */
  readonly z: number;
  readonly height: number;
  /** 起点、终点（局部 x） */
  readonly fromX: number;
  readonly toX: number;
}

export interface Walker {
  readonly object: Object3D;
  /** 一个人在画面上多宽（世界单位），用来摆起点 */
  readonly strideFor: (height: number) => number;
  readonly setStage: (stage: WalkerStage) => void;
  /** progress 0 → 1：从起点走到终点 */
  readonly update: (progress: number) => void;
  readonly dispose: () => void;
}

export interface Speeder {
  /** 只在剧情飞过时出现，其余时间（包括主星图）藏起来 */
  readonly update: (delta: number, camera: PerspectiveCamera, fly?: number) => void;
  readonly dispose: () => void;
}

export interface InvertText {
  readonly update: (camera: PerspectiveCamera) => void;
}

/** 算走廊和楼梯要用的外部尺寸 */
export interface WalkLayoutInput extends Omit<DeckLayout, 'paneDistance'> {
  readonly strideFor: (height: number) => number;
  /** 窗棂间距的一半（世界单位），和 ticks 相乘得到刻度位置 */
  readonly unit: number;
  readonly ticks: readonly number[];
}

/** place 一次算好的全部尺寸，之后每帧 update 直接用 */
export interface WalkLayout {
  readonly floorY: number;
  readonly glassHalfWidth: number;
  readonly height: number;
  readonly z: number;
  readonly otherZ: number;
  readonly fromX: number;
  readonly toStair: number;
  readonly downLength: number;
  readonly turnLength: number;
  readonly walkLength: number;
  readonly enter: number;
  readonly follow: number;
  readonly driftLength: number;
  readonly stair: Stair;
  readonly walkPath: WalkPath;
  readonly otherFrom: number;
  readonly xEnd: number;
  readonly approach: number;
  /** 最终镜头到窗口的距离、走廊最后往窗外推多远 */
  readonly finalDistance: number;
  readonly pullExtra: number;
  readonly tanH: number;
  /** 走廊推远以后，窗口平面上的画面半宽、半高 */
  readonly seenX: number;
  readonly seenY: number;
  readonly sunLimb: Vector2Like;
  readonly sunSide: Vector2Like;
}

export interface WalkState {
  readonly trackX: number;
  readonly walked: number;
  readonly walkerProgress: number;
  readonly otherProgress: number;
}

export interface StairPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotationY: number;
}

export interface EndingState {
  readonly trackX: number;
  readonly swapped: boolean;
  readonly clear: number;
  readonly shipLength: number;
  readonly shipX: number;
  readonly shipY: number;
  readonly shipZ: number;
  /** 引擎推力 0~1 */
  readonly thrust: number;
}
