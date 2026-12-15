import { Camera, MathUtils, Object3D, Scene, WebGLRenderer } from 'three';
import { emitHook, hookState } from './hook';
import { getProjectData, onProjectData } from './project';
import { RenderPipeline } from './pipeline/pipeline';

/**
 * Compat mode: attach the editor to an existing three.js project.
 *
 *   import { attach } from '@jam/runtime/compat';
 *   attach({ scene, camera, renderer });
 *
 * Applies saved overrides (data/overrides.json) and lets the editor inspect the live scene.
 */
export interface AttachOptions {
  scene: Scene;
  camera: Camera;
  renderer: WebGLRenderer;
  pipeline?: RenderPipeline;
}

export interface ObjectOverride {
  position?: [number, number, number];
  /** degrees */
  rotation?: [number, number, number];
  scale?: [number, number, number];
  visible?: boolean;
  /** camera props: fov, zoom, near, far, orthoSize */
  camera?: Record<string, number>;
}

export type OverridesData = Record<string, ObjectOverride>;

export interface Attached extends AttachOptions {
  applyOverrides(data?: OverridesData): void;
  unresolved: string[];
}

/** path of an object from the scene root: "Level/Player" (unnamed -> "#index") */
export function objectPath(obj: Object3D, root: Object3D): string {
  const parts: string[] = [];
  for (let o: Object3D | null = obj; o && o !== root; o = o.parent) {
    const parent = o.parent;
    if (!parent) break;
    if (o.name) {
      const same = parent.children.filter((c) => c.name === o!.name);
      parts.unshift(same.length > 1 ? `${o.name}[${same.indexOf(o)}]` : o.name);
    } else {
      parts.unshift(`#${parent.children.indexOf(o)}`);
    }
  }
  return parts.join('/');
}

export function resolvePath(root: Object3D, path: string): Object3D | undefined {
  let cur: Object3D | undefined = root;
  for (const part of path.split('/')) {
    if (!cur) return undefined;
    if (part.startsWith('#')) {
      cur = cur.children[Number(part.slice(1))];
      continue;
    }
    const m = /^(.*)\[(\d+)\]$/.exec(part);
    const name = m ? m[1] : part;
    const same: Object3D[] = cur.children.filter((c) => c.name === name);
    cur = same[m ? Number(m[2]) : 0];
  }
  return cur;
}

export function applyOverride(obj: Object3D, ov: ObjectOverride) {
  if (ov.position) obj.position.fromArray(ov.position);
  if (ov.rotation) obj.rotation.set(ov.rotation[0] * MathUtils.DEG2RAD, ov.rotation[1] * MathUtils.DEG2RAD, ov.rotation[2] * MathUtils.DEG2RAD, 'YXZ');
  if (ov.scale) obj.scale.fromArray(ov.scale);
  if (ov.visible !== undefined) obj.visible = ov.visible;
  if (ov.camera && (obj as any).isCamera) {
    const cam: any = obj;
    for (const [k, v] of Object.entries(ov.camera)) {
      if (k === 'orthoSize') cam.userData.orthoSize = v;
      else cam[k] = v;
    }
    cam.updateProjectionMatrix?.();
  }
}

export function attach(opts: AttachOptions): Attached {
  const state: Attached = {
    ...opts,
    unresolved: [],
    applyOverrides(data = (getProjectData() as any).overrides ?? {}) {
      const pending = new Map(Object.entries(data as OverridesData));
      const tryApply = () => {
        for (const [path, ov] of pending) {
          const obj = resolvePath(opts.scene, path);
          if (obj) {
            applyOverride(obj, ov);
            pending.delete(path);
          }
        }
        state.unresolved = [...pending.keys()];
      };
      tryApply();
      // objects created later (async model loads): retry for a while
      let tries = 0;
      const timer = setInterval(() => {
        tryApply();
        if (pending.size === 0 || ++tries > 40) clearInterval(timer);
      }, 250);
    },
  };
  state.applyOverrides();
  onProjectData((p: any) => p.overrides && state.applyOverrides(p.overrides));
  emitHook('attach', state);
  return state;
}

/**
 * Use the jam render pipeline in an existing project. Call pipeline.render(dt) instead of renderer.render().
 * The stack comes from data/pipeline.json and updates live from the editor.
 */
export function createPipeline(renderer: WebGLRenderer, scene: Scene, camera: Camera): RenderPipeline {
  const p = new RenderPipeline(renderer, scene, camera);
  p.setData(getProjectData().pipeline);
  onProjectData((d) => p.setData(d.pipeline));
  const h: any = hookState();
  (h.pipelines ??= []).push(p);
  return p;
}

export { tunables } from './tunables';
