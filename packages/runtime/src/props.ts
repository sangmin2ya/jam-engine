// Inspector-visible property schema. Used by components, render passes and tunables.

export type PropKind =
  | 'number'
  | 'boolean'
  | 'string'
  | 'color'
  | 'vec2'
  | 'vec3'
  | 'enum'
  | 'node'
  | 'asset'
  | 'button'
  | 'group';

export interface PropDef<T = unknown> {
  kind: PropKind;
  default: T;
  min?: number;
  max?: number;
  step?: number;
  /** enum options */
  options?: string[];
  /** asset kind: model | texture | prefab | palette */
  assetKind?: string;
  /** shown as tooltip */
  tooltip?: string;
  /** display label override */
  label?: string;
  /** button: method name on the component to call */
  action?: string;
  /** group/tab name. props after a group() share it until the next group() */
  group?: string;
  /** render as tab instead of foldout */
  tab?: boolean;
  /** show only when other props have these values, e.g. { mode: ['hull'] } (all keys must match) */
  when?: Record<string, unknown | unknown[]>;
}

export type PropSchema = Record<string, PropDef>;

type NumOpts = { min?: number; max?: number; step?: number; tooltip?: string; label?: string; when?: PropDef['when'] };

export const prop = {
  number: (d = 0, o: NumOpts = {}): PropDef<number> => ({ kind: 'number', default: d, ...o }),
  boolean: (d = false, o: { tooltip?: string; label?: string; when?: PropDef['when'] } = {}): PropDef<boolean> => ({ kind: 'boolean', default: d, ...o }),
  string: (d = '', o: { tooltip?: string; label?: string; when?: PropDef['when'] } = {}): PropDef<string> => ({ kind: 'string', default: d, ...o }),
  color: (d = '#ffffff', o: { tooltip?: string; label?: string; when?: PropDef['when'] } = {}): PropDef<string> => ({ kind: 'color', default: d, ...o }),
  vec2: (d: [number, number] = [0, 0], o: NumOpts = {}): PropDef<[number, number]> => ({ kind: 'vec2', default: d, ...o }),
  vec3: (d: [number, number, number] = [0, 0, 0], o: NumOpts = {}): PropDef<[number, number, number]> => ({ kind: 'vec3', default: d, ...o }),
  enum: <T extends string>(options: T[], d?: T, o: { tooltip?: string; label?: string; when?: PropDef['when'] } = {}): PropDef<T> => ({ kind: 'enum', options, default: (d ?? options[0]) as T, ...o }),
  /** reference to another scene node (stores node id) */
  node: (o: { tooltip?: string; label?: string; when?: PropDef['when'] } = {}): PropDef<string | null> => ({ kind: 'node', default: null, ...o }),
  asset: (assetKind: 'model' | 'texture' | 'prefab' | 'palette', d: string | null = null, o: { tooltip?: string; label?: string; when?: PropDef['when'] } = {}): PropDef<string | null> => ({ kind: 'asset', assetKind, default: d, ...o }),
  /** inspector button that calls `this[action]()` on the component */
  button: (action: string, label?: string): PropDef<null> => ({ kind: 'button', default: null, action, label }),
  /** starts a foldout group (or a tab with {tab:true}) for the following props */
  group: (name: string, o: { tab?: boolean } = {}): PropDef<null> => ({ kind: 'group', default: null, group: name, tab: o.tab }),
};

/** Resolve values for a schema: defaults overridden by stored values. */
export function resolveProps(schema: PropSchema, values: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, def] of Object.entries(schema)) {
    if (def.kind === 'button' || def.kind === 'group') continue;
    const v = values[key];
    out[key] = v === undefined ? clone(def.default) : clone(v);
  }
  return out;
}

/** Schema serialisable to JSON (for sending to the editor). */
export function serializeSchema(schema: PropSchema): [string, PropDef][] {
  return Object.entries(schema).map(([k, d]) => [k, { ...d }]);
}

function clone<T>(v: T): T {
  return Array.isArray(v) ? (v.slice() as T) : v;
}
