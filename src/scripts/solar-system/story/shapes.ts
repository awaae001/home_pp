import * as THREE from 'three';
import { disposeObject } from '../dispose';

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
