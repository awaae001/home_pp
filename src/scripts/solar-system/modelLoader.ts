import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';

/*
 * 所有 glb 都走这里：同一个 URL 只下载、解析一次，重复使用的地方拿克隆。
 * 克隆会共享几何和材质，所以实例销毁时只清理自己新建的材质，不要 dispose 几何。
 */

export interface LoadedModel {
  readonly scene: THREE.Object3D;
  readonly animations: readonly THREE.AnimationClip[];
}

/** 剧情需要的两个模型：舱内走路的男人、窗外飞过的飞船 */
const STORY_MODEL_URLS = ['/models/walker.glb', '/models/craft_speederD.glb'] as const;

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<LoadedModel>>();

export function loadModel(url: string): Promise<LoadedModel> {
  let pending = cache.get(url);
  if (!pending) {
    pending = loader.loadAsync(url).then(({ scene, animations }) => ({ scene, animations }));
    cache.set(url, pending);
    pending.catch(() => cache.delete(url));
  }
  return pending;
}

export function cloneModel(source: THREE.Object3D): THREE.Object3D {
  return cloneSkeleton(source);
}

/** 后台加载一份克隆交给 onLoad，失败只打日志；alive 返回 false（已经销毁）时直接丢掉 */
export function withModel(
  url: string,
  label: string,
  onLoad: (model: THREE.Object3D, animations: readonly THREE.AnimationClip[]) => void,
  alive: () => boolean = () => true,
): void {
  loadModel(url)
    .then(({ scene, animations }) => {
      if (alive()) {
        onLoad(cloneModel(scene), animations);
      }
    })
    .catch((err) => console.warn(`[Solar] ${label} 模型加载失败:`, err));
}

let storyReady: Promise<void> | undefined;

/** 两个剧情模型都就绪（或确认失败）后 resolve，失败时下次调用会重试 */
export function whenStoryModelsReady(): Promise<void> {
  storyReady ??= Promise.allSettled(STORY_MODEL_URLS.map(loadModel)).then((results) => {
    const failed = results.filter((result) => result.status === 'rejected');
    if (failed.length === 0) {
      return;
    }
    failed.forEach((result) => {
      console.warn('[Solar] 剧情模型加载失败:', (result as PromiseRejectedResult).reason);
    });
    storyReady = undefined;
  });
  return storyReady;
}
