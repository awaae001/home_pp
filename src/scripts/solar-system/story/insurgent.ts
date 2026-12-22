import * as THREE from 'three';
import { withModel } from '../modelLoader';
import { INSURGENT_NOZZLES, createEngineFlames } from './engineFlame';
import type { EngineFlames } from './engineFlame';

/** 结尾和远航里的飞船：Quaternius 的 Insurgent，机头朝 +z */
const SHIP_URL = '/models/Insurgent.glb';

export interface Insurgent {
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
