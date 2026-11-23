import * as THREE from 'three';

export const DESKTOP_BREAKPOINT = 768;

export const isDesktop = (): boolean => window.innerWidth >= DESKTOP_BREAKPOINT;

export const clamp01 = (value: number): number => THREE.MathUtils.clamp(value, 0, 1);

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
