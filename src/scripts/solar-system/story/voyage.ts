import * as THREE from 'three';
import { disposeObject } from '../dispose';
import { createInsurgent } from './insurgent';
import { ramp, smoothstep } from './math';
import { SHIP_LENGTH } from './path';
import { RUST, STATIONS, shipAt, stationLit, stationRing } from './voyagePath';
import type { Voyage } from './types';

/*
 * 「远航」里看得见的东西：飞船、一路点亮的星、星星之间的连线、Rust 那颗大星、AI 那一大片小星星。
 * 都挂在一个 Group 下，坐标就是航线坐标（见 voyagePath.ts）。
 */

/** 机背往镜头这边歪多少，能看到船顶；追上去的途中慢慢歪过来 */
const SHIP_TILT = 0.55;
/** 镜头留下来看星座时，飞船自己每秒往前飞多远（按星星的间隔），停下滚轮也不停 */
const CRUISE = 0.12;
const wave = (t: number, slow: number, fast: number, phase: number): number => (
  0.65 * Math.sin(t * slow + phase) + 0.35 * Math.sin(t * fast + phase * 2.3)
);
const WANDER = { x: 1.6, y: 0.95, z: 1.5 } as const;
const IDLE = { x: 0.12, y: 0.09 } as const;
/** 侧倾：跟着起伏歪多少、随时间晃多少 */
const BANK = 0.38;
const BANK_IDLE = 0.07;
/** 量航向时往前看多远（按星星的间隔） */
const HEADING_STEP = 0.05;

/** 星星那块方片的边长（光晕、十字光都画在里面） */
const STAR_SIZE = 4;
/** Rust 那颗星最大时的半径，放在航线后面一点，飞船从它前面飞过 */
const RUST_RADIUS = 5.6;
const RUST_Z = -3;
/** AI 那片小星星：多少颗、铺多远 */
const SPARKS = 2600;
const SPARK_REACH = 46;

const starVertex = /* glsl */ `
  varying vec2 vAt;
  void main() {
    vAt = uv * 2.0 - 1.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const starFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uLit;
  uniform float uRing;
  uniform float uOpacity;
  varying vec2 vAt;
  void main() {
    float d = length(vAt);
    float edge = 1.0 - smoothstep(0.7, 1.0, d);
    float core = 1.0 - smoothstep(0.05, 0.075, d);
    float halo = exp(-d * 9.0) * 0.75;
    vec2 a = abs(vAt);
    float flare = exp(-a.x * 70.0) * exp(-a.y * 6.0) + exp(-a.y * 70.0) * exp(-a.x * 6.0);
    float ring = (1.0 - smoothstep(0.0, 0.03, abs(d - uRing * 0.9))) * (1.0 - uRing) * step(0.001, uRing);
    float glow = core * mix(0.35, 1.0, uLit) + ((halo + flare * 0.6) * uLit + ring * 0.7) * edge;
    vec3 color = mix(vec3(0.7), mix(uColor, vec3(1.0), core * 0.55), uLit);
    gl_FragColor = vec4(color, glow * uOpacity);
  }
`;

const sparkVertex = /* glsl */ `
  attribute float reach;
  attribute float phase;
  uniform float uSpread;
  uniform float uTime;
  uniform float uPixel;
  varying float vGlow;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    // 从中间往外一圈圈亮起来，刚亮的时候最亮
    float since = uSpread * 1.15 - reach;
    float on = smoothstep(0.0, 0.05, since);
    float flash = on * (1.0 - smoothstep(0.0, 0.35, since));
    vGlow = on * (0.4 + 0.25 * sin(uTime * 1.3 + phase)) + flash * 0.6;
    gl_PointSize = uPixel * clamp(42.0 / max(-mv.z, 1.0), 1.6, 5.0) * (1.0 + flash);
    gl_Position = projectionMatrix * mv;
  }
`;

const sparkFragment = /* glsl */ `
  uniform float uOpacity;
  varying float vGlow;
  void main() {
    vec2 at = abs(gl_PointCoord - 0.5);
    if (at.x + at.y > 0.5) discard;
    gl_FragColor = vec4(0.78, 0.9, 1.0, vGlow * uOpacity);
  }
`;

type ShaderMesh = THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

function createStar(color: number, [x, y]: readonly [number, number]): ShaderMesh {
  const star = new THREE.Mesh(
    new THREE.PlaneGeometry(STAR_SIZE, STAR_SIZE),
    new THREE.ShaderMaterial({
      vertexShader: starVertex,
      fragmentShader: starFragment,
      uniforms: {
        uColor: { value: new THREE.Color(color) },
        uLit: { value: 0 },
        uRing: { value: 0 },
        uOpacity: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  star.position.set(x, y, 0);
  star.renderOrder = 2;
  return star;
}

/** 以最后一颗星为中心铺开的小星星，越靠中间越密 */
function createSparks(): THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const [cx, cy] = STATIONS[STATIONS.length - 1].at;
  const positions = new Float32Array(SPARKS * 3);
  const reaches = new Float32Array(SPARKS);
  const phases = new Float32Array(SPARKS);
  for (let i = 0; i < SPARKS; i += 1) {
    const reach = Math.random() ** 0.8;
    const angle = Math.random() * Math.PI * 2;
    positions[i * 3] = cx + Math.cos(angle) * reach * SPARK_REACH;
    positions[i * 3 + 1] = cy + Math.sin(angle) * reach * SPARK_REACH * 0.7;
    positions[i * 3 + 2] = 3 - Math.random() * 24;
    reaches[i] = reach;
    phases[i] = Math.random() * Math.PI * 2;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('reach', new THREE.BufferAttribute(reaches, 1));
  geometry.setAttribute('phase', new THREE.BufferAttribute(phases, 1));
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    vertexShader: sparkVertex,
    fragmentShader: sparkFragment,
    uniforms: {
      uSpread: { value: 0 },
      uTime: { value: 0 },
      uPixel: { value: Math.min(window.devicePixelRatio, 2) },
      uOpacity: { value: 1 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  points.frustumCulled = false;
  return points;
}

export function createVoyage(scene: THREE.Scene): Voyage {
  const object = new THREE.Group();
  object.visible = false;

  const stars = STATIONS.map(({ at, color }) => createStar(color, at));
  const sparks = createSparks();
  const ship = createInsurgent();
  ship.object.scale.setScalar(SHIP_LENGTH);

  const rust = new THREE.Mesh(
    new THREE.CircleGeometry(1, 96),
    new THREE.MeshBasicMaterial({ color: STATIONS[RUST].color }),
  );
  rust.position.set(...STATIONS[RUST].at, RUST_Z);

  // 每颗星一个点，再加一个往下一颗星伸的线头
  const linePoints = new THREE.BufferAttribute(new Float32Array((STATIONS.length + 1) * 3), 3);
  const line = new THREE.Line(
    new THREE.BufferGeometry().setAttribute('position', linePoints),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false }),
  );
  line.frustumCulled = false;
  line.renderOrder = 1;

  object.add(rust, line, sparks, ...stars, ship.object);
  // 灯一直留在场景里，只调亮度：灯的数量一变，所有材质都要重新编译
  const key = new THREE.DirectionalLight(0xffffff, 0);
  scene.add(object, key, key.target);

  const look = new THREE.Matrix4();
  const origin = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const next = new THREE.Vector3();
  const up = new THREE.Vector3();
  let cruised = 0;
  let lastTime = 0;

  /** 航线上的位置加上飘动；sway 是飘动开到多大，刚接上起飞那段时是 0 */
  const shipPosition = (stop: number, time: number, sway: number, out: THREE.Vector3): THREE.Vector3 => {
    shipAt(stop, out, forward);
    out.x += sway * (WANDER.x * wave(stop, 1.1, 2.3, 0.4) + IDLE.x * wave(time, 0.3, 0.7, 1));
    out.y += sway * (WANDER.y * wave(stop, 1.7, 3.1, 2) + IDLE.y * wave(time, 0.55, 1.1, 0));
    out.z += sway * WANDER.z * wave(stop, 0.9, 2, 4);
    return out;
  };

  return {
    frame: object.matrixWorld,
    place: (position, rotation) => {
      object.position.copy(position);
      object.quaternion.copy(rotation);
      object.updateMatrixWorld();
      // 从镜头左上方打过来
      key.target.position.copy(position);
      key.position.set(-3, 5, 6).applyQuaternion(rotation).add(position);
    },
    update: (state, fade, time) => {
      const delta = time - lastTime;
      lastTime = time;
      object.visible = state !== undefined && fade > 0;
      key.intensity = object.visible ? 2.4 : 0;
      if (!state || !object.visible) {
        return;
      }
      const { stop, starScale } = state;

      stars.forEach((star, i) => {
        star.scale.setScalar(starScale);
        star.material.uniforms.uLit.value = stationLit(i, stop);
        star.material.uniforms.uRing.value = stationRing(i, stop);
        star.material.uniforms.uOpacity.value = fade;
      });

      const passed = THREE.MathUtils.clamp(Math.floor(stop) + 1, 0, STATIONS.length);
      const sailing = passed > 0 && passed < STATIONS.length;
      for (let i = 0; i < passed; i += 1) {
        linePoints.setXYZ(i, ...STATIONS[i].at, 0);
      }
      if (sailing) {
        const [ax, ay] = STATIONS[passed - 1].at;
        const [bx, by] = STATIONS[passed].at;
        const reach = stop - (passed - 1);
        linePoints.setXYZ(passed, THREE.MathUtils.lerp(ax, bx, reach), THREE.MathUtils.lerp(ay, by, reach), 0);
      }
      linePoints.needsUpdate = true;
      line.geometry.setDrawRange(0, sailing ? passed + 1 : passed);
      line.material.opacity = 0.4 * fade;

      rust.visible = state.rust > 0;
      rust.scale.setScalar(Math.max(state.rust * RUST_RADIUS, 1e-3));

      sparks.visible = state.burst > 0;
      sparks.material.uniforms.uSpread.value = state.burst;
      sparks.material.uniforms.uTime.value = time;
      sparks.material.uniforms.uOpacity.value = fade * (1 - 0.45 * state.look);

      ship.object.visible = true;
      cruised = state.look > 0 ? cruised + delta * CRUISE : 0;
      const flown = stop + cruised * smoothstep(ramp(state.look, 0, 0.3));
      const sway = smoothstep(state.turn);
      shipPosition(flown + HEADING_STEP, time, sway, next);
      shipPosition(flown, time, sway, ship.object.position);
      // 船头沿着实际飞的方向，再加上航线本身提前转头的那部分
      next.sub(ship.object.position).normalize();
      forward.lerp(next, 0.6 * sway).normalize();
      const bank = sway * (BANK * wave(flown, 1.4, 2.6, 1) + BANK_IDLE * wave(time, 0.6, 1.3, 2));
      // 模型机头朝 +z，lookAt 的矩阵是从目标指回来的，所以用反方向
      look.lookAt(forward, origin, up.set(0, 1, SHIP_TILT * sway + bank));
      ship.object.quaternion.setFromRotationMatrix(look);
      ship.flames.update(1 - sway * (0.3 + 0.3 * wave(flown, 2, 4.1, 0)), time);
    },
    dispose: () => {
      // 先把飞船摘掉，它的几何是共享的
      object.remove(ship.object);
      ship.dispose();
      disposeObject(object);
      scene.remove(object, key, key.target);
      key.dispose();
    },
  };
}
