import * as THREE from 'three';
import { isDesktop } from './math';
import { cloneModel, loadModel } from '../modelLoader';
import { SPEEDER_NOZZLES, createEngineFlames } from './engineFlame';
import type { Speeder } from './types';

const MODEL_URL = '/models/craft_speederD.glb';
/** 模型机头朝 -z，长约 2 */
const SCALE = 0.08;
/** 绕太阳的圆轨道：在黄道面上，比第一颗行星（3）更靠里，避开镜头倒退的那条线 */
const ORBIT_RADIUS = 2.4;
/** 一圈约 20 秒，逆时针（从上往下看） */
const ANGULAR_SPEED = 0.3;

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
  let angle = Math.random() * Math.PI * 2;
  // 一直在飞，引擎常开
  const flames = createEngineFlames(SPEEDER_NOZZLES, 1);
  let time = 0;

  loadModel(MODEL_URL).then(({ scene: template }) => {
    if (disposed) {
      return;
    }
    const model = cloneModel(template);
    const palette = new Map<string, THREE.MeshStandardMaterial>();
    model.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) {
        return;
      }
      const mesh = child as THREE.Mesh;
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
    model.scale.setScalar(SCALE);
    object.add(model);
  }).catch((err) => console.warn('[Solar] 飞船模型加载失败:', err));

  const ahead = new THREE.Vector3();
  const up = new THREE.Vector3();
  const orbit = (): void => {
    object.up.set(0, 1, 0);
    object.position.set(Math.cos(angle), 0, -Math.sin(angle)).multiplyScalar(ORBIT_RADIUS);
    ahead.set(-Math.sin(angle), 0, -Math.cos(angle)).add(object.position);
    object.lookAt(ahead);
  };

  const curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
  const controls = [curve.v0, curve.v1, curve.v2, curve.v3];
  /** 按当前镜头把路线换到相机空间 */
  const layoutPath = (camera: THREE.PerspectiveCamera): void => {
    const tanH = 1 / camera.projectionMatrix.elements[0];
    const tanV = 1 / camera.projectionMatrix.elements[5];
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

  orbit();
  scene.add(object);

  return {
    object,
    update: (delta, camera, fly) => {
      time += delta;
      flames.update(1, time);
      if (fly === undefined) {
        object.visible = true;
        angle += ANGULAR_SPEED * delta;
        orbit();
        return;
      }
      object.visible = fly > 0 && fly < 1;
      if (object.visible) {
        flyBy(camera, fly);
      }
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
