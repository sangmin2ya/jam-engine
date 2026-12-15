import { AnimationClip, Object3D, Texture, TextureLoader, SRGBColorSpace, NearestFilter } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';

/** Resolve a project-relative asset path ("assets/models/a.glb") against the app base. */
export function resolveUrl(path: string): string {
  if (/^(https?:|data:|blob:|\/)/.test(path)) return path;
  const base = (import.meta as any).env?.BASE_URL ?? './';
  return base.endsWith('/') ? base + path : base + '/' + path;
}

interface GltfEntry {
  scene: Object3D;
  animations: AnimationClip[];
}

const gltfCache = new Map<string, Promise<GltfEntry>>();
const texCache = new Map<string, Promise<Texture>>();
let gltfLoader: GLTFLoader | null = null;

export function loadGltf(path: string): Promise<GltfEntry> {
  let p = gltfCache.get(path);
  if (!p) {
    gltfLoader ??= new GLTFLoader();
    p = gltfLoader.loadAsync(resolveUrl(path)).then((g) => ({ scene: g.scene, animations: g.animations }));
    p.catch(() => gltfCache.delete(path));
    gltfCache.set(path, p);
  }
  return p;
}

/** Load a model and return an independent clone (skinned meshes supported). */
export async function instantiateModel(path: string): Promise<{ object: Object3D; animations: AnimationClip[] }> {
  const entry = await loadGltf(path);
  return { object: skeletonClone(entry.scene), animations: entry.animations };
}

export function loadTexture(path: string, pixel = false): Promise<Texture> {
  const key = path + (pixel ? '#px' : '');
  let p = texCache.get(key);
  if (!p) {
    p = new TextureLoader().loadAsync(resolveUrl(path)).then((t) => {
      t.colorSpace = SRGBColorSpace;
      if (pixel) {
        t.magFilter = NearestFilter;
        t.minFilter = NearestFilter;
        t.generateMipmaps = false;
      }
      return t;
    });
    p.catch(() => texCache.delete(key));
    texCache.set(key, p);
  }
  return p;
}

export function clearAssetCache(path?: string) {
  if (path) {
    gltfCache.delete(path);
    texCache.delete(path);
    texCache.delete(path + '#px');
  } else {
    gltfCache.clear();
    texCache.clear();
  }
}
