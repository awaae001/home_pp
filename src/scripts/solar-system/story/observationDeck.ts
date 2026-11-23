import * as THREE from 'three';
import { disposeObject } from '../dispose';
import { withModel } from '../modelLoader';
import { TICKS, createCorridor } from './corridor';
import { INSURGENT_NOZZLES, createEngineFlames } from './engineFlame';
import {
  END_SLANT,
  SHIP_YAW,
  computeEndingState,
  computeStairPose,
  computeWalkState,
  createWalkLayout,
  endingWords,
  retreatWords,
  pullDistance,
  walkDistance,
} from './path';
import { replaceChild } from './shapes';
import { createStairwell } from './stairwell';
import { createWalker } from './walker';
import type { ObservationDeck, WalkLayout } from './types';

/*
 * 星舰观景窗：走廊、两个男人、尽头黑块和最后换上的飞船。
 * 单独画在一层画布上，这样窗外的星空可以模糊，玻璃上的东西保持清晰。
 */

const FLIP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/** 走廊进深、地板厚度（按最终镜头到窗口的距离） */
const CORRIDOR_DEPTH = 1.4;
const SLAB = 0.1;
const BLOCK_COLOR = 0x05070a;
/** 黑块面积缩到原来的多少 */
const MASK_AREA = 0.005;
/** 换上的飞船：Quaternius 的 Insurgent，机头朝 +z */
const SHIP_URL = '/models/Insurgent.glb';
/** 机头朝画面右边（局部 -x），再往镜头这边（局部 -z）偏一点，从前右方看飞船 */
const SHIP_POSE = new THREE.Euler(0, -Math.PI / 2 - SHIP_YAW, 0);

const NO_WORDS = { x: 0, y: 0, scale: 0, opacity: 0 };

type EndBlock = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

const blockMaterial = (): THREE.MeshBasicMaterial => (
  new THREE.MeshBasicMaterial({ color: BLOCK_COLOR, side: THREE.DoubleSide, transparent: true })
);

/** 走廊尽头：xEnd 往画面右边（局部 -x）都是实心的黑块，前沿下面竖直、地板往上斜着退开，占满走廊进深 */
function createEndBlock(xEnd: number, floorY: number, depth: number): EndBlock {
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
  const mesh = new THREE.Mesh(geometry, blockMaterial());
  mesh.renderOrder = 7;
  return mesh;
}

/** 最后换上的飞船，模型缩放到长度为 1；不拦着剧情，盖住之前下载完就行 */
function createEndingShip(alive: () => boolean) {
  const object = new THREE.Group();
  object.visible = false;
  object.rotation.copy(SHIP_POSE);
  const flames = createEngineFlames(INSURGENT_NOZZLES);

  withModel(SHIP_URL, 'Insurgent', (model) => {
    model.getObjectByName('Insurgent')?.add(flames.object);
    const box = new THREE.Box3().setFromObject(model);
    model.position.sub(box.getCenter(new THREE.Vector3()));
    const holder = new THREE.Group().add(model);
    holder.scale.setScalar(1 / box.getSize(new THREE.Vector3()).z);
    object.add(holder);
  }, alive);

  return { object, flames };
}

export function createObservationDeck(canvas: HTMLCanvasElement): ObservationDeck {
  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const root = new THREE.Group();
  // 窗户、地板、男人一起往左挪，窗外不动
  const track = new THREE.Group();
  const corridor = createCorridor();
  const walker = createWalker();
  const other = createWalker();
  let stairwell = new THREE.Group();
  let endBlock: EndBlock = new THREE.Mesh(new THREE.BufferGeometry(), blockMaterial());
  root.visible = false;
  track.add(corridor.object, walker.object, other.object, stairwell, endBlock);
  root.add(track);
  scene.add(root);

  let disposed = false;
  let drawn = false;
  let layout: WalkLayout | undefined;
  let thrust = 0;

  // 飞船受太阳照亮（和主场景一样的点光），再从镜头这边补一点光；走廊和男人都是不受光的平涂
  const fill = new THREE.DirectionalLight(0xffffff, 1.2);
  fill.position.set(0.5, 1, -3);
  root.add(fill, fill.target);
  scene.add(new THREE.AmbientLight(0xffffff, 0.5), new THREE.PointLight(0xfdb813, 60, 100));
  const ship = createEndingShip(() => !disposed);
  root.add(ship.object);

  const center = new THREE.Vector3();
  const outward = new THREE.Vector3();

  const resize = (): void => {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight, false);
    drawn = false;
  };
  resize();

  return {
    place: (at, rotation, deckLayout) => {
      const { tanH, tanV, paneDistance, finalDistance } = deckLayout;
      const next = createWalkLayout({
        ...deckLayout,
        strideFor: walker.strideFor,
        unit: corridor.unit(paneDistance * tanH),
        ticks: TICKS,
      });
      layout = next;

      const depth = CORRIDOR_DEPTH * finalDistance;
      corridor.layout({
        halfW: paneDistance * tanH,
        halfH: paneDistance * tanV,
        floorY: next.floorY,
        depth,
        slab: SLAB * finalDistance,
        stair: next.stair,
      });
      stairwell = replaceChild(track, stairwell, createStairwell(next.stair, next.floorY));
      endBlock = replaceChild(track, endBlock, createEndBlock(next.xEnd, next.floorY, depth));

      // 动画按整条路（沿走廊 + 下楼梯）配步子，位置在 update 里自己摆
      const { floorY, height } = next;
      walker.setStage({ floorY, height, z: next.z, fromX: next.fromX, toX: next.fromX - next.toStair - next.downLength });
      other.setStage({ floorY, height, z: next.otherZ, fromX: next.otherFrom, toX: next.otherFrom + next.walkLength });

      center.copy(at);
      root.position.copy(at);
      // 相机看 -z，窗口的 +z 要朝窗外，所以绕 y 转半圈
      root.quaternion.copy(rotation).multiply(FLIP);
      outward.set(0, 0, 1).applyQuaternion(root.quaternion);
    },
    setVisible: (visible) => {
      root.visible = visible;
    },
    update: (beats) => {
      if (!layout) {
        return { shift: 0, recede: 1, words: [NO_WORDS, NO_WORDS] };
      }

      const walked = computeWalkState(walkDistance(beats, layout.walkPath), layout);
      track.position.x = walked.trackX;
      walker.update(walked.walkerProgress);
      const pose = computeStairPose(walked.walked, layout);
      if (pose) {
        walker.object.position.set(pose.x, pose.y, pose.z);
      }
      walker.object.rotation.y = pose?.rotationY ?? 0;
      other.update(walked.otherProgress);

      // 走廊整体往窗外推，窗外的太阳和星星不动
      const pull = pullDistance(beats.pull, layout);
      root.position.copy(center).addScaledVector(outward, pull);

      const end = computeEndingState(beats, layout);
      if (beats.ending > 0) {
        track.position.x = end.trackX;
      }
      corridor.object.visible = stairwell.visible = walker.object.visible = other.object.visible = !end.swapped;
      // 飞出画面以后镜头还在往后退，别让它又露出来
      ship.object.visible = end.swapped && !end.gone;
      ship.object.scale.setScalar(end.shipLength);
      ship.object.position.set(end.shipX, end.shipY, end.shipZ);
      endBlock.material.opacity = 1 - end.clear;
      endBlock.visible = end.clear < 1;
      thrust = end.swapped ? end.thrust : 0;
      return {
        shift: track.position.x / layout.glassHalfWidth,
        recede: layout.finalDistance / (layout.finalDistance + pull),
        words: [endingWords(beats, layout.sunLimb, layout.sunSide), retreatWords(beats.retreat, layout.sunSide)],
      };
    },
    render: (camera) => {
      // 不显示时清一次就够了
      if (!root.visible && !drawn) {
        return;
      }
      ship.flames.update(thrust, performance.now() / 1000);
      renderer.render(scene, camera);
      drawn = root.visible;
    },
    resize,
    dispose: () => {
      disposed = true;
      walker.dispose();
      other.dispose();
      disposeObject(corridor.object);
      disposeObject(stairwell);
      disposeObject(endBlock);
      ship.flames.dispose();
      // 飞船几何属于共享模板，只摘掉不释放
      ship.object.clear();
      renderer.dispose();
    },
  };
}
