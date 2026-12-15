import { prop, type PropDef } from './props';

/**
 * Game balance values editable from the editor's Tunables panel.
 *
 *   const cfg = tunables('player', { speed: 5, jump: { value: 8, min: 0, max: 20 } });
 *   cfg.speed // always the current value
 *
 * Code holds the defaults; data/tunables.json (saved by the editor) overrides them.
 */

type TunableSpec =
  | number
  | boolean
  | string
  | { value: number; min?: number; max?: number; step?: number; tooltip?: string }
  | { value: boolean | string; tooltip?: string; options?: string[] };

type Resolved<T> = { [K in keyof T]: T[K] extends { value: infer V } ? V : T[K] };

export interface TunableGroup {
  name: string;
  schema: Record<string, PropDef>;
  values: Record<string, unknown>;
}

const groups = new Map<string, TunableGroup>();
let saved: Record<string, Record<string, unknown>> = {};
const listeners = new Set<(group: string, key: string, value: unknown) => void>();

function toDef(spec: TunableSpec): PropDef {
  if (typeof spec === 'number') return prop.number(spec);
  if (typeof spec === 'boolean') return prop.boolean(spec);
  if (typeof spec === 'string') return prop.string(spec);
  const v = (spec as any).value;
  if (typeof v === 'number') return { ...prop.number(v), ...spec, kind: 'number', default: v };
  if (typeof v === 'boolean') return { ...prop.boolean(v), tooltip: spec.tooltip };
  if ((spec as any).options) return prop.enum((spec as any).options, v, { tooltip: spec.tooltip });
  if (/^#[0-9a-f]{6}$/i.test(v)) return prop.color(v, { tooltip: spec.tooltip });
  return prop.string(v, { tooltip: spec.tooltip });
}

export function tunables<T extends Record<string, TunableSpec>>(name: string, specs: T): Resolved<T> {
  let g = groups.get(name);
  if (!g) {
    g = { name, schema: {}, values: {} };
    groups.set(name, g);
  }
  const group = g;
  const proxy: any = {};
  for (const [key, spec] of Object.entries(specs)) {
    const def = toDef(spec);
    group.schema[key] = def;
    const stored = saved[name]?.[key];
    if (!(key in group.values)) group.values[key] = stored !== undefined ? stored : def.default;
    Object.defineProperty(proxy, key, {
      enumerable: true,
      get: () => group.values[key],
      set: (v) => setTunable(name, key, v),
    });
  }
  return proxy;
}

export function setTunable(group: string, key: string, value: unknown) {
  const g = groups.get(group);
  if (!g) return;
  g.values[key] = value;
  liveSet.add(group + '\u0000' + key);
  listeners.forEach((l) => l(group, key, value));
}
/** keys changed at runtime (editor tuning): a later reload of tunables.json (HMR) must not revert them */
const liveSet = new Set<string>();

/** Apply values saved in data/tunables.json */
export function loadTunables(data: Record<string, Record<string, unknown>> | undefined) {
  saved = structuredClone(data ?? {});
  for (const [name, vals] of Object.entries(saved)) {
    const g = groups.get(name);
    if (!g) continue;
    for (const [k, v] of Object.entries(vals)) if (k in g.schema && !liveSet.has(name + '\u0000' + k)) g.values[k] = v;
  }
}

export function listTunables(): TunableGroup[] {
  return [...groups.values()];
}

/** Current values in tunables.json format (only values that differ from code defaults). */
export function exportTunables(all = false): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = structuredClone(saved);
  for (const g of groups.values()) {
    for (const [k, def] of Object.entries(g.schema)) {
      const v = g.values[k];
      const same = JSON.stringify(v) === JSON.stringify(def.default);
      if (same && !all) {
        if (out[g.name]) delete out[g.name][k];
      } else {
        (out[g.name] ??= {})[k] = v;
      }
    }
    if (out[g.name] && Object.keys(out[g.name]).length === 0) delete out[g.name];
  }
  return out;
}

export function onTunableChange(fn: (group: string, key: string, value: unknown) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
