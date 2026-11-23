import * as THREE from 'three';
import { disposeObject } from '../dispose';
import { cloneModel, loadModel } from '../modelLoader';
import { INSURGENT_NOZZLES, createEngineFlames } from './engineFlame';
import { createStairwell } from './stairwell';
import { createWalker } from './walker';
import { END_SLANT, SHIP_YAW, computeEndingState, computeStairPose, computeWalkState, createWalkLayout } from './path';
import type { ObservationDeck, WalkLayout } from './types';

export { GLASS_FOLLOW_SHIFT, GLASS_ONWARD_SHIFT } from './path';

/*
 * 星舰观景窗。局部坐标：原点在窗口中心，+z 朝窗外，舱内往 -z。
 * 一整面玻璃幕墙，镜头里只看到其中一扇：两根细窗棂贴着画面两边，
 * 窗棂外面还是星空，往外每隔一扇再来一根，上下都伸出画面。
 * 单独画在一层画布上，这样窗外的星空可以模糊，玻璃上的东西保持清晰。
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

const flat = (color: number) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });

/**
 * 平铺在地板上的一层：坐标 (x, v)，v 是离窗脚往舱里的距离。
 * 地面本身正常做深度测试并写深度，地板下面的东西（尽头黑块埋在地下的部分）才会被挡住；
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

const rect = (left: number, bottom: number, right: number, top: number): THREE.Shape => (
  new THREE.Shape([
    new THREE.Vector2(left, bottom),
    new THREE.Vector2(right, bottom),
    new THREE.Vector2(right, top),
    new THREE.Vector2(left, top),
  ])
);

/** 地板上的楼梯口：x0 < x1，v0 < v1 */
interface Hole {
  readonly x0: number;
  readonly x1: number;
  readonly v0: number;
  readonly v1: number;
}

/** 以一扇窗的半宽为 1，铺地板、冷白光带和砖缝，depth 是走廊进深，slab 是地板厚度，hole 是楼梯口 */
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

/** 窗棂上的红色刻度：每隔一根窗棂一个（按一扇半宽，x = -1, 3, -5, 7 …） */
const TICKS = Array.from({ length: PANES }, (_, i) => 4 * (i - Math.floor(PANES / 2)) - 1);

function createWindow() {
  const shapes = Array.from({ length: PANES * 2 }, (_, i) => {
    const x = 2 * (i - PANES) + 1;
    return rect(x - POST_WIDTH / 2, 0, x + POST_WIDTH / 2, 1);
  });
  const posts = new THREE.Mesh(new THREE.ShapeGeometry(shapes), flat(COLORS.post));
  // 走廊靠镜头这一边也是一排玻璃柱子，和窗户这边对齐
  // 地板的砖缝和男人都在半透明队列里且不做深度测试，柱子也放进去排在最后，才能压在它们前面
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
    /** 窗棂间距的一半（世界单位），刻度的位置按它算 */
    unit: (halfW: number): number => halfW * POST_NDC,
    /** depth：走廊进深，slab：地板厚度，hole：楼梯口（世界单位） */
    layout: (halfW: number, halfH: number, floorY: number, depth: number, slab: number, hole: Hole): void => {
      const w = halfW * POST_NDC;
      posts.scale.set(w, halfH * OVERSIZE - floorY, 1);
      nearPosts.scale.copy(posts.scale);
      nearPosts.position.set(0, floorY, -depth);
      posts.position.y = floorY;

      // 砖缝条数跟着进深走，换尺寸时重铺
      disposeObject(floor);
      object.remove(floor);
      floor = createFloor(depth / w, slab / w, { x0: hole.x0 / w, x1: hole.x1 / w, v0: hole.v0 / w, v1: hole.v1 / w });
      floor.position.y = floorY;
      floor.scale.setScalar(w);
      object.add(floor);

      // 划痕等比缩放，窗口比例变了也不改变划痕角度。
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

const FLIP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

const CORRIDOR_DEPTH = 1.4;
const SLAB = 0.1;
const BLOCK_COLOR = 0x05070a;
/** 黑块面积缩到原来的多少 */
const MASK_AREA = 0.005;
/** 换上的飞船：Quaternius 的 Insurgent，机头朝 +z */
const SHIP_URL = '/models/Insurgent.glb';
/** 机头朝画面右边（局部 -x），再往镜头这边（局部 -z）偏一点，从前右方看飞船 */
const SHIP_POSE = new THREE.Euler(0, -Math.PI / 2 - SHIP_YAW, 0);

/** 走廊尽头：xEnd 往画面右边（局部 -x）都是实心的黑块，前沿下面竖直、地板往上斜着退开，占满走廊进深 */
function createEndBlock(xEnd: number, floorY: number, depth: number, material: THREE.Material): THREE.Mesh {
  const big = 50 * Math.sqrt(MASK_AREA);
  const shape = new THREE.Shape([
    new THREE.Vector2(xEnd, floorY - big),
    new THREE.Vector2(xEnd, floorY),
    new THREE.Vector2(xEnd - END_SLANT * big, floorY + big),
    new THREE.Vector2(xEnd - big * 2, floorY + big),
    new THREE.Vector2(xEnd - big * 2, floorY - big),
  ]);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  // 前脸比靠镜头那排柱子再近一点，免得和柱子打架
  geometry.translate(0, 0, -depth * 1.01);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 7;
  return mesh;
}

export function createObservationDeck(canvas: HTMLCanvasElement): ObservationDeck {
  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const root = new THREE.Group();
  // 窗户、地板、男人一起往左挪，窗外不动
  const track = new THREE.Group();
  const room = createWindow();
  const walker = createWalker();
  const other = createWalker();
  root.visible = false;
  track.add(room.object, walker.object, other.object);
  root.add(track);
  scene.add(root);
  let drawn = false;
  let layout: WalkLayout | undefined;
  let stairwell = new THREE.Group();

  const blockMaterial = new THREE.MeshBasicMaterial({ color: BLOCK_COLOR, side: THREE.DoubleSide, transparent: true });
  let endBlock = new THREE.Mesh();

  // 飞船受太阳照亮（和主场景一样的点光），再从镜头这边补一点光；走廊和男人都是不受光的平涂
  const fill = new THREE.DirectionalLight(0xffffff, 1.2);
  fill.position.set(0.5, 1, -3);
  root.add(fill, fill.target);
  scene.add(new THREE.AmbientLight(0xffffff, 0.5), new THREE.PointLight(0xfdb813, 60, 100));
  const ship = new THREE.Group();
  ship.visible = false;
  ship.rotation.copy(SHIP_POSE);
  root.add(ship);
  const flames = createEngineFlames(INSURGENT_NOZZLES);
  let thrust = 0;
  // 不拦着剧情，盖住之前下载完就行；模型缩放到长度为 1
  loadModel(SHIP_URL).then(({ scene: template }) => {
    const model = cloneModel(template);
    model.getObjectByName('Insurgent')?.add(flames.object);
    const box = new THREE.Box3().setFromObject(model);
    model.position.sub(box.getCenter(new THREE.Vector3()));
    const holder = new THREE.Group().add(model);
    holder.scale.setScalar(1 / box.getSize(new THREE.Vector3()).z);
    ship.add(holder);
  }).catch((err) => console.warn('[Solar] Insurgent 模型加载失败:', err));
  const center = new THREE.Vector3();
  const outward = new THREE.Vector3();

  const resize = (): void => {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight, false);
    drawn = false;
  };
  resize();

  return {
    place: (at, rotation, { tanH, tanV, paneDistance, finalDistance, floorNdc, pull: pullExtra, sunLimb, sunSide }) => {
      const next = createWalkLayout({
        tanH,
        tanV,
        finalDistance,
        floorNdc,
        pullExtra,
        strideFor: walker.strideFor,
        unit: room.unit(paneDistance * tanH),
        ticks: TICKS,
        sunLimb,
        sunSide,
      });
      layout = next;

      room.layout(paneDistance * tanH, paneDistance * tanV, next.floorY, CORRIDOR_DEPTH * finalDistance, SLAB * finalDistance,
        { x0: next.stair.x0, x1: next.stair.x1, v0: next.stair.back, v1: next.stair.end });
      disposeObject(stairwell);
      track.remove(stairwell);
      stairwell = createStairwell(next.stair, next.floorY);
      track.add(stairwell);

      track.remove(endBlock);
      endBlock.geometry.dispose();
      endBlock = createEndBlock(next.xEnd, next.floorY, CORRIDOR_DEPTH * finalDistance, blockMaterial);
      track.add(endBlock);

      // 动画按整条路（沿走廊 + 下楼梯）配步子，位置在 walk 里自己摆
      walker.setStage({ floorY: next.floorY, z: next.z, height: next.height, fromX: next.fromX, toX: next.fromX - next.toStair - next.downLength });
      other.setStage({ floorY: next.floorY, z: next.otherZ, height: next.height, fromX: next.otherFrom, toX: next.otherFrom + next.walkLength });
      center.copy(at);
      root.position.copy(at);
      // 相机看 -z，窗口的 +z 要朝窗外，所以绕 y 转半圈
      root.quaternion.copy(rotation).multiply(FLIP);
      outward.set(0, 0, 1).applyQuaternion(root.quaternion);
      return next.walkPath;
    },
    setVisible: (visible) => {
      root.visible = visible;
    },
    walk: (distance) => {
      if (!layout) {
        return 0;
      }
      const state = computeWalkState(distance, layout);
      track.position.x = state.trackX;
      walker.update(state.walkerProgress);
      const pose = computeStairPose(state.walked, layout);
      if (pose) {
        walker.object.position.set(pose.x, pose.y, pose.z);
        walker.object.rotation.y = pose.rotationY;
      } else {
        walker.object.rotation.y = 0;
      }
      other.update(state.otherProgress);
      return state.glassShift;
    },
    recede: (distance) => {
      root.position.copy(center).addScaledVector(outward, distance);
    },
    ending: (t) => {
      if (!layout) {
        return 0;
      }
      const state = computeEndingState(t, layout);
      if (t > 0) {
        track.position.x = state.trackX;
      }
      room.object.visible = stairwell.visible = walker.object.visible = other.object.visible = !state.swapped;
      ship.visible = state.swapped;
      blockMaterial.opacity = 1 - state.clear;
      endBlock.visible = state.clear < 1;
      ship.scale.setScalar(state.shipLength);
      ship.position.set(state.shipX, state.shipY, 0);
      thrust = state.swapped ? state.thrust : 0;
      return track.position.x / layout.glassHalfWidth;
    },
    render: (camera) => {
      // 不显示时清一次就够了
      if (!root.visible && !drawn) {
        return;
      }
      flames.update(thrust, performance.now() / 1000);
      renderer.render(scene, camera);
      drawn = root.visible;
    },
    resize,
    dispose: () => {
      walker.dispose();
      other.dispose();
      disposeObject(room.object);
      disposeObject(stairwell);
      endBlock.geometry.dispose();
      blockMaterial.dispose();
      flames.dispose();
      ship.clear();
      renderer.dispose();
    },
  };
}
