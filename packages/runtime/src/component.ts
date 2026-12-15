import type { Object3D } from 'three';
import type { PropSchema } from './props';
import type { Game } from './game';
import type { NodeData } from './types';

/**
 * Base class for scripts attached to scene nodes (Unity MonoBehaviour style).
 *
 *   export class Spinner extends Component {
 *     static props = { speed: prop.number(90) };
 *     declare speed: number;
 *     update(dt: number) { this.object.rotation.y += this.speed * dt * Math.PI / 180; }
 *   }
 *
 * Props declared in `static props` are assigned onto the instance (this.speed).
 */
export class Component {
  static props: PropSchema = {};
  /** optional icon name shown in the hierarchy (lucide icon name) */
  static icon?: string;
  /** run in edit mode too (default false) */
  static executeInEditMode = false;

  /** registered type name (export name) */
  type = '';
  object!: Object3D;
  game!: Game;
  node?: NodeData;
  enabled = true;
  /** index in the node's `components` array (scene data) */
  dataIndex = -1;
  /** @internal */ _started = false;

  awake(): void {}
  start(): void {}
  update(_dt: number): void {}
  lateUpdate(_dt: number): void {}
  onDestroy(): void {}
  onEnable(): void {}
  onDisable(): void {}

  // collider callbacks (see colliders.ts)
  onTriggerEnter?(other: import('./colliders').Collider): void;
  onTriggerStay?(other: import('./colliders').Collider): void;
  onTriggerExit?(other: import('./colliders').Collider): void;
  onCollisionEnter?(other: import('./colliders').Collider): void;
  onCollisionExit?(other: import('./colliders').Collider): void;

  /** Called by the editor/bridge when a prop changes at runtime. */
  onValidate(): void {}

  getComponent<T extends Component>(ctor: new () => T): T | undefined {
    return this.game.getComponent(this.object, ctor);
  }

  setEnabled(v: boolean) {
    if (this.enabled === v) return;
    this.enabled = v;
    v ? this.onEnable() : this.onDisable();
  }
}

export type ComponentClass = (new () => Component) & {
  props: PropSchema;
  icon?: string;
  executeInEditMode?: boolean;
};

const registry = new Map<string, ComponentClass>();
const listeners = new Set<() => void>();

export function registerComponent(name: string, ctor: ComponentClass) {
  registry.set(name, ctor);
  listeners.forEach((l) => l());
}

/** Register every exported Component subclass of a module namespace (used by virtual:jam/components). */
export function registerModule(mod: Record<string, unknown>) {
  for (const [name, value] of Object.entries(mod)) {
    if (typeof value === 'function' && value.prototype instanceof Component) {
      registry.set(name, value as ComponentClass);
    }
  }
  listeners.forEach((l) => l());
}

export function getComponentClass(name: string) {
  return registry.get(name);
}

export function listComponents(): [string, ComponentClass][] {
  return [...registry.entries()];
}

export function onRegistryChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
