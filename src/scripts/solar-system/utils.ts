import * as THREE from 'three';

export const clamp01 = (value: number): number => THREE.MathUtils.clamp(value, 0, 1);

/** value 在 start → end 之间走到了哪，0~1 */
export const ramp = (value: number, start: number, end: number): number => clamp01((value - start) / (end - start));

/** 两头缓的 0~1 缓动，可以给 start、end；end 比 start 小（倒着走）也行，所以先过一遍 ramp */
export const smoothstep = (value: number, start = 0, end = 1): number => (
  THREE.MathUtils.smoothstep(ramp(value, start, end), 0, 1)
);

/** 追一个目标值，足够近时直接落上去，避免永远差一点 */
export const followScalar = (current: number, target: number, amount: number): number => (
  Math.abs(target - current) < 1e-5 ? target : THREE.MathUtils.lerp(current, target, amount)
);

/** 按当前投影矩阵（含 view offset）取半视角的正切 */
export const projectionTan = (camera: THREE.PerspectiveCamera): { tanH: number; tanV: number } => {
  const m = camera.projectionMatrix.elements;
  return { tanH: 1 / m[0], tanV: 1 / m[5] };
};

/** 画布分辨率最多按 2 倍屏算 */
export const pixelRatio = (): number => Math.min(window.devicePixelRatio, 2);

/** 让画布分辨率跟上页面尺寸，给了镜头就连画面比例一起改 */
export function fitCanvas(renderer: THREE.WebGLRenderer, camera?: THREE.PerspectiveCamera): void {
  const canvas = renderer.domElement;
  const width = canvas.clientWidth || window.innerWidth;
  const height = canvas.clientHeight || window.innerHeight;
  renderer.setPixelRatio(pixelRatio());
  renderer.setSize(width, height, false);
  if (camera) {
    camera.aspect = width / Math.max(height, 1);
    camera.updateProjectionMatrix();
  }
}

function disposeMaterial(material: THREE.Material): void {
  for (const value of Object.values(material)) {
    if (value instanceof THREE.Texture) {
      value.dispose();
    }
  }
  material.dispose();
}

export function disposeObject(root: THREE.Object3D): void {
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points)) {
      return;
    }

    object.geometry.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach(disposeMaterial);
  });
}

/** 不受光的双面平涂材质 */
export const flat = (color: number): THREE.MeshBasicMaterial => (
  new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
);

export const rect = (left: number, bottom: number, right: number, top: number): THREE.Shape => (
  new THREE.Shape([
    new THREE.Vector2(left, bottom),
    new THREE.Vector2(right, bottom),
    new THREE.Vector2(right, top),
    new THREE.Vector2(left, top),
  ])
);

/** 换掉 parent 下的一个子物体，旧的连同几何、材质一起释放 */
export function replaceChild<T extends THREE.Object3D>(parent: THREE.Object3D, previous: THREE.Object3D, next: T): T {
  disposeObject(previous);
  parent.remove(previous);
  parent.add(next);
  return next;
}
