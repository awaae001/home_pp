import * as THREE from 'three';

export const clamp01 = (value: number): number => THREE.MathUtils.clamp(value, 0, 1);

/** value 在 start → end 之间走到了哪，0~1 */
export const ramp = (value: number, start: number, end: number): number => clamp01((value - start) / (end - start));

/** 两头缓的 0~1 缓动 */
export const smoothstep = (t: number): number => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};

/** 快进慢出的 0~1 缓动 */
export const easeOutCubic = (t: number): number => 1 - (1 - clamp01(t)) ** 3;

/** 追一个目标值，足够近时直接落上去，避免永远差一点 */
export const followScalar = (current: number, target: number, amount: number): number => (
  Math.abs(target - current) < 1e-5 ? target : THREE.MathUtils.lerp(current, target, amount)
);

/** 按当前投影矩阵（含 view offset）取半视角的正切 */
export const projectionTan = (camera: THREE.PerspectiveCamera): { tanH: number; tanV: number } => {
  const m = camera.projectionMatrix.elements;
  return { tanH: 1 / m[0], tanV: 1 / m[5] };
};
