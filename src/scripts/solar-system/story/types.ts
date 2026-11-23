import type {
  Camera,
  Object3D,
  PerspectiveCamera,
  Quaternion,
  Vector2Like,
  Vector3,
} from 'three';

/** 镜头是否仍在移动 */
export interface StoryFrame {
  readonly moving: boolean;
  /** 太阳所在平面的缩放（倒退时 < 1），用来让文字跟着太阳一起变小 */
  readonly zoom: number;
  /** 镜头已经在倒退线上，可以显示窗框 */
  readonly inside: boolean;
  /** 镜头退到玻璃后面的程度 0~1，用来淡入玻璃模糊 */
  readonly glass: number;
  /** 男人从起点走了多远（世界单位） */
  readonly walk: number;
  /** 飞船从窗外飞过的进度 0~1 */
  readonly fly: number;
  /** 远拉时走廊往窗外推了多远（世界单位） */
  readonly pull: number;
  /** 玻璃平面在画面上缩到多少，玻璃上的字跟着缩 */
  readonly recede: number;
  /** 最后一段：走到尽头被黑块盖住、换成飞船再拉远，0~1 */
  readonly ending: number;
}

/** 后面几段各占几屏 */
export interface StoryScreens {
  readonly walk: number;
  readonly fly: number;
  readonly pull: number;
  readonly ending: number;
}

export interface StoryCamera {
  /**
   * progress：0 全景 → 1 关于我 → 2 倒退进舱内 → 3 继续往后收，看到地板
   * → 3 + walkScreens 男人走进画面，舱往左挪，对面走来另一个他擦肩而过
   * → 3 + walk + fly 飞船从窗外飞过，他接着往前走
   * → 3 + walk + fly + pull 他还在走，走廊往窗外推远，太阳和星星不变；中途他走下楼梯离场
   * → 3 + walk + fly + pull + ending 镜头接着走到走廊尽头被黑块盖住，偷偷换成飞船，再拉远
   */
  readonly update: (progress: number, delta: number, screens: StoryScreens) => StoryFrame;
}

export interface DeckLayout {
  readonly tanH: number;
  readonly tanV: number;
  readonly paneDistance: number;
  readonly finalDistance: number;
  readonly floorNdc: number;
  /** 走廊最后往窗外推多远，用来摆走廊尽头 */
  readonly pull: number;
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
  /** 摆好窗口和男人，返回他要走的路线 */
  readonly place: (center: Vector3, rotation: Quaternion, layout: DeckLayout) => WalkPath;
  readonly setVisible: (visible: boolean) => void;
  /** 从起点走了多远（世界单位），返回玻璃往左挪了多少（NDC） */
  readonly walk: (distance: number) => number;
  /** 走廊整体往窗外推多远（世界单位），窗外的太阳和星星不动 */
  readonly recede: (distance: number) => void;
  /** 0~1：走到尽头被黑块盖住，换成飞船再拉远；返回玻璃往左挪了多少（NDC） */
  readonly ending: (t: number) => number;
  readonly render: (camera: Camera) => void;
  readonly resize: () => void;
  readonly dispose: () => void;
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
  readonly object: Object3D;
  /** 只在剧情飞过时出现，其余时间（包括主星图）藏起来 */
  readonly update: (delta: number, camera: PerspectiveCamera, fly?: number) => void;
  readonly dispose: () => void;
}

export interface InvertText {
  readonly update: (camera: PerspectiveCamera) => void;
}


/** 计算走廊和楼梯需要的外部尺寸 */
export interface WalkLayoutInput {
  readonly tanH: number;
  readonly tanV: number;
  readonly finalDistance: number;
  readonly floorNdc: number;
  /** 走廊最后往窗外推多远 */
  readonly pullExtra: number;
  readonly strideFor: (height: number) => number;
  /** 一根窗棂的间距（世界单位） */
  readonly unit: number;
  readonly ticks: readonly number[];
  readonly sunLimb: Vector2Like;
  readonly sunSide: Vector2Like;
}

/** place 一次算好的全部尺寸，后面 walk / ending 直接用 */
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
  readonly glassShift: number;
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
  /** 引擎推力 0~1 */
  readonly thrust: number;
}
