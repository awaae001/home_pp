import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { flat } from './shapes';
import type { Stair } from './types';

/*
 * 地板上开的楼梯口：在窗棂脚下，顺着地砖从窗边往镜头这边一路往下，走到底是一小段平台。
 * 井口四面围上墙，从上往下看只能看到台阶和墙，看不到地板下面的星空。
 * 坐标和地板一样：局部 x，v 是离窗脚往舱里的距离（z = -v），都是世界单位。
 */

const COLORS = {
  tread: 0x1a2230,
  riser: 0x07090d,
  wall: 0x0a0e14,
} as const;

/** 水平面：v 从 a 到 b，高 y */
function tread(a: number, b: number, y: number, { x0, x1 }: Stair): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(x1 - x0, Math.abs(b - a));
  geometry.rotateX(-Math.PI / 2);
  geometry.translate((x0 + x1) / 2, y, -(a + b) / 2);
  return geometry;
}

/** 横跨井口的竖墙：在 v 处，从 bottom 到 top */
function across(v: number, bottom: number, top: number, { x0, x1 }: Stair): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(x1 - x0, top - bottom);
  geometry.translate((x0 + x1) / 2, (bottom + top) / 2, -v);
  return geometry;
}

/** 顺着井口的竖墙：在 x 处，v 从 a 到 b */
function along(x: number, a: number, b: number, bottom: number, top: number): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(Math.abs(b - a), top - bottom);
  geometry.rotateY(Math.PI / 2);
  geometry.translate(x, (bottom + top) / 2, -(a + b) / 2);
  return geometry;
}

/** 一组面合成一个 mesh */
const merged = (geometries: THREE.BufferGeometry[], color: number): THREE.Mesh => {
  const geometry = mergeGeometries(geometries);
  geometries.forEach((g) => g.dispose());
  return new THREE.Mesh(geometry, flat(color));
};

/** floorY 是地板面的高度 */
export function createStairwell(stair: Stair, floorY: number): THREE.Group {
  const { x0, x1, back, top, end, run, depth, steps } = stair;
  const step = run / steps;
  const rise = depth / steps;
  const bottom = floorY - depth;

  // 台阶中心正好落在 top → top + run 这条斜线上，第一级是和地板齐平的（连着井口靠窗那一截）
  const treads = Array.from({ length: steps }, (_, i) => (
    tread(i === 0 ? back : top + (i - 0.5) * step, top + (i + 0.5) * step, floorY - i * rise, stair)
  ));
  treads.push(tread(top + (steps - 0.5) * step, end, bottom, stair));
  const risers = Array.from({ length: steps }, (_, i) => (
    across(top + (i + 0.5) * step, floorY - (i + 1) * rise, floorY - i * rise, stair)
  ));
  const walls = [
    along(x0, back, end, bottom, floorY),
    along(x1, back, end, bottom, floorY),
    across(back, bottom, floorY, stair),
    across(end, bottom, floorY, stair),
  ];

  return new THREE.Group().add(
    merged(treads, COLORS.tread),
    merged(risers, COLORS.riser),
    merged(walls, COLORS.wall),
  );
}
