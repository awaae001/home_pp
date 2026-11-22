import * as THREE from 'three';
import { disposeObject } from '../dispose';

/*
 * 飞船尾部的离子焰。坐标是模型的局部坐标，直接挂到模型上，跟着飞船一起缩放。
 * 每个喷口两层叠加发光的锥：外层蓝、长；内层发白、短。
 */

export interface Nozzle {
  /** 喷口中心 */
  readonly at: readonly [number, number, number];
  /** 喷口半宽、半高 */
  readonly size: readonly [number, number];
  /** 火焰长度 */
  readonly length: number;
}

const LAYERS = [
  { width: 1, length: 1, core: 0x9fd8ff, edge: 0x1f6bff, power: 0.9 },
  { width: 0.55, length: 0.45, core: 0xffffff, edge: 0x8fe3ff, power: 1.2 },
] as const;

const vertexShader = /* glsl */ `
  varying float vAlong;
  varying float vFacing;
  void main() {
    vAlong = 1.0 - uv.y;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vFacing = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
    gl_Position = projectionMatrix * mv;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uCore;
  uniform vec3 uEdge;
  uniform float uPower;
  varying float vAlong;
  varying float vFacing;
  void main() {
    float fade = pow(1.0 - vAlong, 1.6);
    float body = pow(vFacing, 1.4);
    vec3 color = mix(uEdge, uCore, clamp(body * (1.0 - vAlong) * 1.4, 0.0, 1.0));
    gl_FragColor = vec4(color, fade * body * uPower);
  }
`;

/** Insurgent 尾板上那两个凹进去的喷口，尾巴朝 -z */
export const INSURGENT_NOZZLES: readonly Nozzle[] = [
  { at: [0.45, 0.3, -2.75], size: [0.36, 0.38], length: 5 },
  { at: [-0.45, 0.3, -2.75], size: [0.36, 0.38], length: 5 },
];

/** craft_speederD 屁股上的两个方喷口，尾巴朝 +z */
export const SPEEDER_NOZZLES: readonly Nozzle[] = [
  { at: [0.4, 0.4, 1.01], size: [0.14, 0.13], length: 1.4 },
  { at: [-0.4, 0.4, 1.01], size: [0.14, 0.13], length: 1.4 },
];

/** 半径 1、长 1 的锥，宽口在原点，往 -z 收成细尾 */
function plumeGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(1, 0.2, 1, 32, 1, true);
  geometry.translate(0, -0.5, 0);
  geometry.rotateX(Math.PI / 2);
  return geometry;
}

export interface EngineFlames {
  readonly object: THREE.Group;
  /** thrust 0~1：0 熄火，1 全开；time 用来抖火苗 */
  readonly update: (thrust: number, time: number) => void;
  readonly dispose: () => void;
}

/** exhaust：火焰往 -z（-1）还是 +z（1）喷 */
export function createEngineFlames(nozzles: readonly Nozzle[], exhaust: 1 | -1 = -1): EngineFlames {
  const object = new THREE.Group();
  const plumes: { mesh: THREE.Mesh; material: THREE.ShaderMaterial; length: number; power: number; phase: number }[] = [];

  nozzles.forEach((nozzle, i) => {
    LAYERS.forEach((layer) => {
      const material = new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: {
          uCore: { value: new THREE.Color(layer.core) },
          uEdge: { value: new THREE.Color(layer.edge) },
          uPower: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(plumeGeometry(), material);
      mesh.position.set(...nozzle.at);
      mesh.rotation.y = exhaust > 0 ? Math.PI : 0;
      mesh.scale.set(nozzle.size[0] * layer.width, nozzle.size[1] * layer.width, 1);
      object.add(mesh);
      plumes.push({ mesh, material, length: nozzle.length * layer.length, power: layer.power, phase: i * 1.7 });
    });
  });
  object.visible = false;

  return {
    object,
    update: (thrust, time) => {
      object.visible = thrust > 0;
      if (!object.visible) {
        return;
      }
      // 点火：先亮起来，火焰再慢慢拉长
      const reach = 1 - (1 - thrust) ** 3;
      const glow = Math.min(thrust * 3, 1);
      plumes.forEach(({ mesh, material, length, power, phase }) => {
        const flicker = 1 + 0.06 * Math.sin(time * 37 + phase) + 0.04 * Math.sin(time * 61 + phase * 2.3);
        mesh.scale.z = Math.max(length * reach * flicker, 1e-3);
        material.uniforms.uPower.value = power * glow * (0.92 + 0.08 * flicker);
      });
    },
    dispose: () => disposeObject(object),
  };
}
