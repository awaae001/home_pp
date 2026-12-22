import * as THREE from 'three';
import { withModel } from '../modelLoader';
import { isDesktop } from '../scene';
import { disposeObject, projectionTan } from '../utils';
import type { Speeder } from './types';

/*
 * 飞船尾部的离子焰。坐标是模型的局部坐标，直接挂到模型上，跟着飞船一起缩放。
 * 每个喷口两层叠加发光的锥：外层蓝、长；内层发白、短。
 */

interface Nozzle {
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
const INSURGENT_NOZZLES: readonly Nozzle[] = [
  { at: [0.45, 0.3, -2.75], size: [0.36, 0.38], length: 5 },
  { at: [-0.45, 0.3, -2.75], size: [0.36, 0.38], length: 5 },
];

/** craft_speederD 屁股上的两个方喷口，尾巴朝 +z */
const SPEEDER_NOZZLES: readonly Nozzle[] = [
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

interface EngineFlames {
  readonly object: THREE.Group;
  /** thrust 0~1：0 熄火，1 全开；time 用来抖火苗 */
  readonly update: (thrust: number, time: number) => void;
  readonly dispose: () => void;
}

/** exhaust：火焰往 -z（-1）还是 +z（1）喷 */
function createEngineFlames(nozzles: readonly Nozzle[], exhaust: 1 | -1 = -1): EngineFlames {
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

/** 结尾和远航里的飞船：Quaternius 的 Insurgent，机头朝 +z */
const SHIP_URL = '/models/Insurgent.glb';

interface Insurgent {
  readonly object: THREE.Group;
  readonly flames: EngineFlames;
  readonly dispose: () => void;
}

/** 模型居中、缩放到长度为 1；不拦着剧情，出场之前下载完就行 */
export function createInsurgent(): Insurgent {
  const object = new THREE.Group();
  object.visible = false;
  const flames = createEngineFlames(INSURGENT_NOZZLES);
  let disposed = false;

  withModel(SHIP_URL, 'Insurgent', (model) => {
    model.getObjectByName('Insurgent')?.add(flames.object);
    const box = new THREE.Box3().setFromObject(model);
    model.position.sub(box.getCenter(new THREE.Vector3()));
    const holder = new THREE.Group().add(model);
    holder.scale.setScalar(1 / box.getSize(new THREE.Vector3()).z);
    object.add(holder);
  }, () => !disposed);

  return {
    object,
    flames,
    dispose: () => {
      disposed = true;
      flames.dispose();
      // 飞船几何属于共享模板，只摘掉不释放
      object.clear();
    },
  };
}

const SPEEDER_URL = '/models/craft_speederD.glb';
/** 模型机头朝 -z，长约 2 */
const SPEEDER_SCALE = 0.08;

/**
 * 从窗外飞过的路线（桌面端，太阳在画面左边）：[NDC x, NDC y, 离镜头深度]。
 * 从右下画面外斜着冲向太阳，快到太阳边缘时往上拐出画面；窗户玻璃在深度 0.9。
 * 手机端太阳在上面，整条路线转 90°。
 */
const FLY_PATH = [
  [1.1, -1.4, 1.2],
  [0.3, -0.5, 1.4],
  [-0.15, 0.1, 1.7],
  [-0.1, 1.5, 1.9],
] as const;

/** 按原材料名上平涂色，受太阳点光源照亮 */
const COLORS: Record<string, number> = {
  metal: 0xd9dee6,
  metalDark: 0x6b7686,
  dark: 0x1f2630,
  metalRed: 0xff3d2e,
};

export function createSpeeder(scene: THREE.Scene): Speeder {
  const object = new THREE.Group();
  const materials = new Set<THREE.Material>();
  let disposed = false;
  const flames = createEngineFlames(SPEEDER_NOZZLES, 1);
  let time = 0;

  withModel(SPEEDER_URL, '飞船', (model) => {
    const palette = new Map<string, THREE.MeshStandardMaterial>();
    model.traverse((mesh) => {
      if (!(mesh instanceof THREE.Mesh)) {
        return;
      }
      const name = (mesh.material as THREE.Material).name;
      let material = palette.get(name);
      if (!material) {
        material = new THREE.MeshStandardMaterial({
          color: COLORS[name] ?? COLORS.metal,
          roughness: 0.7,
          flatShading: true,
        });
        palette.set(name, material);
        materials.add(material);
      }
      mesh.material = material;
    });
    model.add(flames.object);
    // 机头转到 +z，lookAt 时朝着前进方向
    model.rotation.y = Math.PI;
    model.scale.setScalar(SPEEDER_SCALE);
    object.add(model);
  }, () => !disposed);

  const ahead = new THREE.Vector3();
  const up = new THREE.Vector3();

  const curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
  const controls = [curve.v0, curve.v1, curve.v2, curve.v3];
  /** 按当前镜头把路线换到相机空间 */
  const layoutPath = (camera: THREE.PerspectiveCamera): void => {
    const { tanH, tanV } = projectionTan(camera);
    const desktop = isDesktop();
    FLY_PATH.forEach(([x, y, depth], i) => {
      // 手机端太阳在上：(x, y) → (y, -x)
      const [sx, sy] = desktop ? [x, y] : [y, -x];
      controls[i].set(sx * tanH * depth, sy * tanV * depth, -depth);
    });
  };

  const flyBy = (camera: THREE.PerspectiveCamera, t: number): void => {
    layoutPath(camera);
    curve.getPoint(t, object.position);
    curve.getTangent(t, ahead).add(object.position);
    object.position.applyQuaternion(camera.quaternion).add(camera.position);
    ahead.applyQuaternion(camera.quaternion).add(camera.position);
    // 机背朝着镜头，看到的是俯视的剪影
    object.up.copy(up.set(0, 0, 1).applyQuaternion(camera.quaternion));
    object.lookAt(ahead);
  };

  object.visible = false;
  scene.add(object);

  return {
    update: (delta, camera, fly) => {
      time += delta;
      if (fly === undefined || fly <= 0 || fly >= 1) {
        object.visible = false;
        return;
      }
      object.visible = true;
      flames.update(1, time);
      flyBy(camera, fly);
    },
    dispose: () => {
      disposed = true;
      scene.remove(object);
      object.clear();
      // 几何属于共享模板，只清理自己新建的材质
      materials.forEach((material) => material.dispose());
      flames.dispose();
    },
  };
}
