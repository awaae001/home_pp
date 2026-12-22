import * as THREE from 'three';
import { fitCanvas, pixelRatio } from './utils';

const RADIUS = 1000;
const CLUSTERED_STAR_RATIO = 0.2;
const CLUSTER_SPREAD = 100;
const CLUSTER_COUNT = 3;

const randomVector = (length: number): THREE.Vector3 => new THREE.Vector3().randomDirection().multiplyScalar(length);

export interface StarField {
  readonly object: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly update: (elapsed: number, delta: number) => void;
  readonly resize: () => void;
  readonly dispose: () => void;
}

/** innerRadius 以内不放星星，手机上少画一些 */
export function createStarField(innerRadius: number): StarField {
  const count = window.innerWidth < 768 ? 5000 : 24000;
  const positions = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  const clusters = Array.from({ length: CLUSTER_COUNT }, () => randomVector(RADIUS * (0.4 + Math.random() * 0.3)));

  for (let index = 0; index < count; index += 1) {
    const star = Math.random() < CLUSTERED_STAR_RATIO
      ? randomVector(CLUSTER_SPREAD * 0.5 * Math.random() ** 2).add(clusters[Math.floor(Math.random() * CLUSTER_COUNT)])
      : randomVector(THREE.MathUtils.lerp(innerRadius, RADIUS, Math.random()));
    star.toArray(positions, index * 3);
    phases[index] = Math.random() * Math.PI * 2;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('phase', new THREE.BufferAttribute(phases, 1));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    uniforms: {
      time: { value: 0 },
      pixelRatio: { value: pixelRatio() },
    },
    vertexShader: `
      attribute float phase;
      uniform float time;
      uniform float pixelRatio;
      varying float brightness;

      void main() {
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        brightness = 0.65 + 0.25 * (0.5 + 0.5 * sin(time * 0.3 + phase));
        gl_PointSize = 0.55 * pixelRatio * 300.0 / max(-viewPosition.z, 1.0);
        gl_Position = projectionMatrix * viewPosition;
      }
    `,
    fragmentShader: `
      varying float brightness;

      void main() {
        vec2 pt = gl_PointCoord - 0.5;
        if (abs(pt.x) + abs(pt.y) > 0.5) discard;
        gl_FragColor = vec4(vec3(1.0), brightness);
      }
    `,
  });

  const object = new THREE.Points(geometry, material);

  return {
    object,
    update: (elapsed, delta) => {
      object.rotation.y += 0.0001 * delta;
      material.uniforms.time.value = elapsed;
    },
    resize: () => {
      material.uniforms.pixelRatio.value = pixelRatio();
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}

/** 工具箱和项目页的背景：只有星空 */
export function initStarfield(canvas: HTMLCanvasElement): () => void {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1600);
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: false,
    powerPreference: 'low-power',
  });
  const stars = createStarField(120);
  const timer = new THREE.Timer();
  let animationFrame: number | null = null;
  let disposed = false;

  scene.add(stars.object);
  timer.connect(document);

  const resize = (): void => {
    fitCanvas(renderer, camera);
    stars.resize();
  };

  const frame = (timestamp: number): void => {
    if (disposed) {
      return;
    }

    timer.update(timestamp);
    stars.update(timer.getElapsed(), Math.min(timer.getDelta(), 0.1));
    renderer.render(scene, camera);
    animationFrame = window.requestAnimationFrame(frame);
  };

  resize();
  window.addEventListener('resize', resize);
  animationFrame = window.requestAnimationFrame(frame);

  return () => {
    disposed = true;
    if (animationFrame !== null) {
      window.cancelAnimationFrame(animationFrame);
    }
    window.removeEventListener('resize', resize);
    scene.remove(stars.object);
    stars.dispose();
    timer.dispose();
    renderer.dispose();
  };
}
