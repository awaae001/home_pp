import * as THREE from 'three';
import { flat, rect, replaceChild } from './shapes';
import type { Stair } from './types';

/*
 * 观景窗走廊：一整面玻璃幕墙，镜头里只看到其中一扇——两根细窗棂贴着画面两边，
 * 往外每隔一扇再来一根，上下都伸出画面；脚下铺地砖，靠镜头那边也是一排柱子。
 * 局部坐标：原点在窗口中心，+z 朝窗外，舱内往 -z。
 */

/** 窗棂在第 2 镜里的位置（占半屏宽的比例） */
const POST_NDC = 0.92;
/** 窗棂高度超出画面多少 */
const OVERSIZE = 4;
/** 窗棂宽度：按一扇半宽的比例 */
const POST_WIDTH = 0.012;
/** 左右各再铺几扇 */
const PANES = 12;

/** 地砖多宽：按一扇半宽的比例 */
const TILE = 0.5;
/** 窗外的冷光：光带从窗脚往舱里伸多长（到第一格地砖前） */
const LIGHT_LENGTH = TILE * 0.9;

const COLORS = {
  floor: 0x121821,
  slab: 0x0a0e14,
  seam: 0x000000,
  light: 0xdce8ff,
  post: 0x2a3444,
  red: 0xff3d2e,
  scratch: 0xc8d4e6,
} as const;

/** 玻璃上的划痕：[x, y, 长度, 角度]，坐标按一扇的半宽/半高归一化 */
const SCRATCHES: readonly (readonly [number, number, number, number])[] = [
  [-0.62, 0.48, 0.22, 0.35],
  [-0.55, 0.43, 0.12, 0.42],
  [0.34, -0.38, 0.3, -0.18],
  [0.41, -0.46, 0.08, -0.1],
  [0.7, 0.62, 0.16, 1.2],
  [-0.2, -0.72, 0.18, 0.08],
  [0.08, 0.3, 0.06, 2.4],
];

/** 窗棂上的红色刻度：每隔一根窗棂一个（按一扇半宽，x = -1, 3, -5, 7 …） */
export const TICKS = Array.from({ length: PANES }, (_, i) => 4 * (i - Math.floor(PANES / 2)) - 1);

/** 地板上的楼梯口：x0 < x1，v0 < v1 */
interface Hole {
  readonly x0: number;
  readonly x1: number;
  readonly v0: number;
  readonly v1: number;
}

/**
 * 平铺在地板上的一层：坐标 (x, v)，v 是离窗脚往舱里的距离。
 * 地面正常做深度测试并写深度，地板下面的东西（尽头黑块埋在地下的部分）才会被挡住；
 * 光带、砖缝是贴在同一平面上的半透明层，不做深度测试，靠 renderOrder 叠上去，免得和地面打架。
 */
function floorLayer(shapes: THREE.Shape[], color: number, order: number, opacity = 1): THREE.Mesh {
  const material = flat(color);
  material.transparent = opacity < 1;
  material.depthTest = !material.transparent;
  material.opacity = opacity;
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shapes), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = order;
  return mesh;
}

/** 以一扇窗的半宽为 1，铺地板、冷白光带和砖缝；depth 是走廊进深，slab 是地板厚度 */
function createFloor(depth: number, slab: number, hole: Hole): THREE.Group {
  const span = PANES * 2;
  const seam = POST_WIDTH * 0.6;
  const seams: THREE.Shape[] = [];
  // 砖缝碰到楼梯口就断开
  for (let x = -span; x <= span; x += TILE) {
    if (x + seam > hole.x0 && x - seam < hole.x1) {
      seams.push(rect(x - seam, 0, x + seam, hole.v0), rect(x - seam, hole.v1, x + seam, depth));
    } else {
      seams.push(rect(x - seam, 0, x + seam, depth));
    }
  }
  for (let v = TILE; v < depth; v += TILE) {
    if (v + seam > hole.v0 && v - seam < hole.v1) {
      seams.push(rect(-span, v - seam, hole.x0, v + seam), rect(hole.x1, v - seam, span, v + seam));
    } else {
      seams.push(rect(-span, v - seam, span, v + seam));
    }
  }
  const ground = rect(-span, 0, span, depth);
  ground.holes.push(rect(hole.x0, hole.v0, hole.x1, hole.v1));

  // 地板靠镜头这一侧的断面，镜头退出走廊以后能看到厚度
  const edge = new THREE.Mesh(new THREE.ShapeGeometry(rect(-span, -slab, span, 0)), flat(COLORS.slab));
  edge.position.z = -depth;

  return new THREE.Group().add(
    edge,
    floorLayer([ground], COLORS.floor, 0),
    floorLayer([rect(-span, 0, span, LIGHT_LENGTH)], COLORS.light, 1, 0.06),
    floorLayer(seams, COLORS.seam, 2, 0.45),
  );
}

export interface CorridorLayout {
  /** 第 2 镜里窗口平面上的画面半宽、半高 */
  readonly halfW: number;
  readonly halfH: number;
  readonly floorY: number;
  /** 走廊进深、地板厚度 */
  readonly depth: number;
  readonly slab: number;
  readonly stair: Stair;
}

export interface Corridor {
  readonly object: THREE.Group;
  /** 窗棂间距的一半（世界单位），刻度的位置按它算 */
  readonly unit: (halfW: number) => number;
  readonly layout: (layout: CorridorLayout) => void;
}

export function createCorridor(): Corridor {
  const shapes = Array.from({ length: PANES * 2 }, (_, i) => {
    const x = 2 * (i - PANES) + 1;
    return rect(x - POST_WIDTH / 2, 0, x + POST_WIDTH / 2, 1);
  });
  const posts = new THREE.Mesh(new THREE.ShapeGeometry(shapes), flat(COLORS.post));
  // 靠镜头那排柱子：砖缝和男人都在半透明队列里且不做深度测试，柱子也放进去排在最后，才能压在它们前面
  const nearMaterial = flat(COLORS.post);
  nearMaterial.transparent = true;
  const nearPosts = new THREE.Mesh(posts.geometry, nearMaterial);
  nearPosts.renderOrder = 6;
  let floor = new THREE.Group();

  const scratchMaterial = new THREE.MeshBasicMaterial({
    color: COLORS.scratch,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
  });
  const scratches = SCRATCHES.map(([, , length, angle]) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(length, POST_WIDTH * 0.12), scratchMaterial);
    mesh.rotation.z = angle;
    return mesh;
  });
  const ticks = TICKS.map((x) => rect(x - POST_WIDTH * 2.5, -POST_WIDTH * 0.4, x + POST_WIDTH * 2.5, POST_WIDTH * 0.4));
  const tick = new THREE.Mesh(new THREE.ShapeGeometry(ticks), flat(COLORS.red));
  const object = new THREE.Group().add(posts, nearPosts, floor, ...scratches, tick);

  return {
    object,
    unit: (halfW) => halfW * POST_NDC,
    layout: ({ halfW, halfH, floorY, depth, slab, stair }) => {
      const w = halfW * POST_NDC;
      posts.scale.set(w, halfH * OVERSIZE - floorY, 1);
      posts.position.y = floorY;
      nearPosts.scale.copy(posts.scale);
      nearPosts.position.set(0, floorY, -depth);

      // 砖缝条数跟着进深走，换尺寸时重铺
      floor = replaceChild(object, floor, createFloor(depth / w, slab / w, {
        x0: stair.x0 / w,
        x1: stair.x1 / w,
        v0: stair.back / w,
        v1: stair.end / w,
      }));
      floor.position.y = floorY;
      floor.scale.setScalar(w);

      // 划痕等比缩放，窗口比例变了也不改变划痕角度
      scratches.forEach((mesh, i) => {
        const [x, y] = SCRATCHES[i];
        mesh.position.set(x * w, y * halfH, 0);
        mesh.scale.setScalar(w);
      });
      tick.position.set(0, halfH * 0.55, -w * POST_WIDTH * 0.01);
      tick.scale.setScalar(w);
    },
  };
}
