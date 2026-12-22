import * as THREE from 'three';
import { SUN_RADIUS } from '../celestialObjects';
import { projectionTan, smoothstep } from '../utils';
import type { InvertText, StoryBeats, VoyageState } from './types';
import { STATIONS, stationInk } from './voyagePath';

/**
 * 太阳在画面上一个方向的中心和半径（像素）：a 是相机空间里这个方向的坐标，depth 是到镜头的深度，
 * shift 是结尾变焦时画面中心的偏移（NDC）
 */
function sunSpan(a: number, depth: number, tanHalf: number, shift: number, size: number): [center: number, radius: number] {
  const theta = Math.atan2(a, depth);
  const spread = Math.asin(Math.min(SUN_RADIUS / Math.hypot(a, depth), 1));
  const low = Math.tan(theta - spread) / tanHalf - shift;
  const high = Math.tan(theta + spread) / tanHalf - shift;
  return [((low + high) / 2 + 1) / 2 * size, (high - low) / 4 * size];
}

/** 太阳在画面上的椭圆（像素），太阳在镜头后面时返回 undefined */
function sunOnScreen(camera: THREE.PerspectiveCamera): [x: number, y: number, rx: number, ry: number] | undefined {
  camera.updateMatrixWorld();
  const sun = new THREE.Vector3().applyMatrix4(camera.matrixWorldInverse);
  if (sun.z > -SUN_RADIUS) {
    return undefined;
  }
  const { tanH, tanV } = projectionTan(camera);
  const m = camera.projectionMatrix.elements;
  const [x, rx] = sunSpan(sun.x, -sun.z, tanH, m[8], window.innerWidth);
  const [y, ry] = sunSpan(-sun.y, -sun.z, tanV, -m[9], window.innerHeight);
  return [x, y, rx, ry];
}

/** 文字压在太阳上的部分变黑：把太阳的椭圆换算到每段文字自己的坐标里，写进 --sun */
export function createInvertText(texts: Iterable<HTMLElement>): InvertText {
  const list = [...texts];
  return {
    update: (camera) => {
      const sun = sunOnScreen(camera);
      for (const text of list) {
        const rect = text.getBoundingClientRect();
        if (!sun || rect.width === 0) {
          text.style.removeProperty('--sun');
          continue;
        }
        // 文字可能被缩放（倒退时卡片跟着太阳变小），换回它自己的像素
        const k = text.offsetWidth / rect.width;
        const [x, y, rx, ry] = sun;
        text.style.setProperty('--sun', `${rx * k}px ${ry * k}px at ${(x - rect.left) * k}px ${(y - rect.top) * k}px`);
      }
    },
  };
}

/** 远航和收尾里网页上的字（VoyageOverlay.astro）：每帧给出位置和不透明度 */
export interface VoyageText {
  readonly update: (
    camera: THREE.PerspectiveCamera,
    frame: THREE.Matrix4,
    beats: StoryBeats,
    state: VoyageState | undefined,
  ) => void;
  readonly hide: () => void;
}

/** 在 from 淡入、在 to 淡出，各用 edge 这么长 */
const between = (t: number, from: number, to: number, edge: number): number => (
  smoothstep(t, from, from + edge) * (1 - smoothstep(t, to - edge, to))
);
/** 从 from 开始淡入，之后一直在 */
const since = (t: number, from: number, edge: number): number => smoothstep(t, from, from + edge);

/** 每句话什么时候在：前两句在转身时，中间两句在回望时，最后几句在回家路上 */
const INK: Record<string, (beats: StoryBeats, state: VoyageState | undefined) => number> = {
  ticket: (_, state) => (state ? between(state.turn, 0.2, 1, 0.16) : 0),
  depart: (_, state) => (state ? between(state.turn, 0.42, 1, 0.16) : 0),
  verse: ({ home }, state) => (state ? since(state.look, 0.4, 0.2) * (1 - since(home, 0, 0.12)) : 0),
  sigh: ({ home }, state) => (state ? since(state.look, 0.7, 0.2) * (1 - since(home, 0.04, 0.12)) : 0),
  idle: ({ home }) => between(home, 0.18, 0.66, 0.12),
  lunch: ({ home }) => since(home, 0.74, 0.12),
  exits: ({ home }) => since(home, 0.84, 0.12),
};

function show(element: HTMLElement, ink: number): void {
  element.style.setProperty('--ink-in', ink.toFixed(3));
  element.toggleAttribute('data-shown', ink > 0);
}

export function createVoyageText(): VoyageText {
  const words = [...document.querySelectorAll<HTMLElement>('[data-voyage-words]')];
  const stops = [...document.querySelectorAll<HTMLElement>('[data-voyage-stop]')];
  const at = new THREE.Vector3();

  return {
    update: (camera, frame, beats, state) => {
      for (const element of words) {
        show(element, INK[element.dataset.voyageWords ?? '']?.(beats, state) ?? 0);
      }
      camera.updateMatrixWorld();
      stops.forEach((element, i) => {
        // 路过时整句都在，回望时只留名字，像星座图上的标注
        const line = state ? stationInk(i, state) : 0;
        const name = state ? since(state.look, 0.35, 0.25) * (1 - since(beats.home, 0, 0.12)) : 0;
        show(element, Math.max(line, name));
        if (Math.max(line, name) <= 0) {
          return;
        }
        at.set(...STATIONS[i].at, 0).applyMatrix4(frame).project(camera);
        element.style.setProperty('--x', at.x.toFixed(4));
        element.style.setProperty('--y', at.y.toFixed(4));
        element.style.setProperty('--line', line.toFixed(3));
        element.toggleAttribute('data-chart', name > line);
      });
    },
    hide: () => [...words, ...stops].forEach((element) => show(element, 0)),
  };
}
