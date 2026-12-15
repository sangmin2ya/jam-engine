// Pure helpers for editing scene documents (SceneData). All return new objects or mutate a draft clone.
import { FORMAT_VERSION } from '@jam/runtime/migrate';
import type { NodeData, NodeType, SceneData, PrefabData } from '@jam/runtime';
import { t } from './i18n';

export type { NodeData, NodeType, SceneData, PrefabData };

export function newId(): string {
  return 'n_' + Math.random().toString(36).slice(2, 8);
}

export function walk(nodes: NodeData[], fn: (n: NodeData, parent: NodeData | null, depth: number) => void | boolean, parent: NodeData | null = null, depth = 0) {
  for (const n of nodes) {
    if (fn(n, parent, depth) === false) continue;
    if (n.children) walk(n.children, fn, n, depth + 1);
  }
}

export function findNode(doc: SceneData, id: string): NodeData | undefined {
  let found: NodeData | undefined;
  walk(doc.nodes, (n) => {
    if (n.id === id) found = n;
  });
  return found;
}

export function findParent(doc: SceneData, id: string): { parent: NodeData | null; list: NodeData[]; index: number } | null {
  let out: { parent: NodeData | null; list: NodeData[]; index: number } | null = null;
  const visit = (list: NodeData[], parent: NodeData | null) => {
    list.forEach((n, i) => {
      if (n.id === id) out = { parent, list, index: i };
      else if (n.children) visit(n.children, n);
    });
  };
  visit(doc.nodes, null);
  return out;
}

export function isAncestor(doc: SceneData, ancestorId: string, id: string): boolean {
  const a = findNode(doc, ancestorId);
  if (!a) return false;
  let hit = false;
  walk(a.children ?? [], (n) => {
    if (n.id === id) hit = true;
  });
  return hit;
}

/** remove nodes (children go with them) */
export function removeNodes(doc: SceneData, ids: string[]) {
  const set = new Set(ids);
  const prune = (list: NodeData[]): NodeData[] =>
    list.filter((n) => !set.has(n.id)).map((n) => (n.children ? { ...n, children: prune(n.children) } : n));
  doc.nodes = prune(doc.nodes);
}

/** insert node: parentId null = root. index undefined = end */
export function insertNode(doc: SceneData, node: NodeData, parentId: string | null, index?: number) {
  const list = parentId ? ((findNode(doc, parentId)!.children ??= [])) : doc.nodes;
  if (index === undefined || index > list.length) list.push(node);
  else list.splice(index, 0, node);
}

/** deep copy with fresh ids */
export function cloneWithNewIds(node: NodeData): NodeData {
  const c: NodeData = structuredClone(node);
  const visit = (n: NodeData) => {
    n.id = newId();
    n.children?.forEach(visit);
  };
  visit(c);
  return c;
}

/** move nodes under a new parent (keeps local transforms) */
export function moveNodes(doc: SceneData, ids: string[], parentId: string | null, index?: number) {
  const nodes: NodeData[] = [];
  for (const id of ids) {
    if (parentId && (id === parentId || isAncestor(doc, id, parentId))) continue;
    const n = findNode(doc, id);
    if (n) nodes.push(structuredClone(n));
  }
  if (!nodes.length) return;
  // adjust target index for removals above it in the same list
  let idx = index;
  if (idx !== undefined) {
    const list = parentId ? findNode(doc, parentId)?.children ?? [] : doc.nodes;
    const before = list.slice(0, idx).filter((n) => nodes.some((m) => m.id === n.id)).length;
    idx -= before;
  }
  removeNodes(doc, nodes.map((n) => n.id));
  nodes.forEach((n, i) => insertNode(doc, n, parentId, idx === undefined ? undefined : idx + i));
}

export function uniqueName(doc: SceneData, base: string): string {
  const names = new Set<string>();
  walk(doc.nodes, (n) => {
    names.add(n.name);
  });
  if (!names.has(base)) return base;
  const stem = base.replace(/\s*\(\d+\)$/, '');
  for (let i = 1; ; i++) if (!names.has(`${stem} (${i})`)) return `${stem} (${i})`;
}

export const NODE_TEMPLATES: Record<string, () => Omit<NodeData, 'id'>> = {
  empty: () => ({ name: 'Node', type: 'empty' }),
  box: () => ({ name: 'Box', type: 'primitive', position: [0, 0.5, 0], props: { shape: 'box' } }),
  sphere: () => ({ name: 'Sphere', type: 'primitive', position: [0, 0.5, 0], props: { shape: 'sphere' } }),
  plane: () => ({ name: 'Plane', type: 'primitive', scale: [10, 1, 10], props: { shape: 'plane' } }),
  cylinder: () => ({ name: 'Cylinder', type: 'primitive', position: [0, 0.5, 0], props: { shape: 'cylinder' } }),
  capsule: () => ({ name: 'Capsule', type: 'primitive', position: [0, 1, 0], props: { shape: 'capsule' } }),
  directional: () => ({ name: 'DirectionalLight', type: 'light', position: [3, 8, 3], rotation: [-50, 30, 0], props: { kind: 'directional' } }),
  point: () => ({ name: 'PointLight', type: 'light', position: [0, 3, 0], props: { kind: 'point', intensity: 10 } }),
  spot: () => ({ name: 'SpotLight', type: 'light', position: [0, 5, 0], rotation: [-90, 0, 0], props: { kind: 'spot', intensity: 20 } }),
  hemisphere: () => ({ name: 'HemisphereLight', type: 'light', props: { kind: 'hemisphere', intensity: 1 } }),
  camera: () => ({ name: 'Camera', type: 'camera', position: [0, 5, 10], rotation: [-25, 0, 0] }),
  sprite: () => ({ name: 'Sprite', type: 'sprite' }),
  marker: () => ({ name: 'Marker', type: 'marker' }),
};

export function emptyScene(): SceneData {
  return {
    version: FORMAT_VERSION,
    settings: { background: '#2b3a55', ambient: { color: '#ffffff', intensity: 0.5 }, shadows: true, toneMapping: 'none' },
    nodes: [
      { id: newId(), name: 'MainCamera', type: 'camera', tags: ['main'], position: [0, 6, 10], rotation: [-30, 0, 0] },
      { id: newId(), name: 'Sun', type: 'light', position: [3, 8, 3], rotation: [-50, 30, 0], props: { kind: 'directional' } },
      { id: newId(), name: 'Ground', type: 'primitive', scale: [20, 1, 20], props: { shape: 'plane', color: '#6c8a5a' } },
    ],
  };
}

/** prefab document <-> editable scene document */
export function prefabToScene(p: PrefabData): SceneData {
  return { version: FORMAT_VERSION, settings: { background: '#3a3f4b', ambient: { color: '#ffffff', intensity: 1 } }, nodes: [structuredClone(p.root)] };
}
export function sceneToPrefab(s: SceneData): PrefabData {
  // a prefab has exactly one root; stray top-level nodes (should not happen, see prefabParent) are
  // kept as children of the root rather than silently dropped
  const [root, ...rest] = structuredClone(s.nodes);
  if (!root) throw new Error(t('프리팹에는 루트 노드가 하나 있어야 합니다'));
  if (rest.length) root.children = [...(root.children ?? []), ...rest];
  return { version: FORMAT_VERSION, root };
}

/**
 * Immutable path-copy update: only the patched nodes and their ancestors are copied, everything else
 * is shared (cheap per-pointermove updates during gizmo drags instead of cloning the whole doc).
 */
export function patchNodes(doc: SceneData, patches: Map<string, Partial<NodeData>>): SceneData {
  const visit = (nodes: NodeData[]): NodeData[] => {
    let changed = false;
    const out = nodes.map((n) => {
      const p = patches.get(n.id);
      const kids = n.children?.length ? visit(n.children) : n.children;
      if (!p && kids === n.children) return n;
      changed = true;
      return { ...n, ...p, children: kids };
    });
    return changed ? out : nodes;
  };
  return { ...doc, nodes: visit(doc.nodes) };
}

/** stable JSON (2-space, trailing newline) for diff-friendly files */
export function toJson(v: unknown): string {
  return JSON.stringify(v, null, 2) + '\n';
}

/** compact numeric arrays onto one line: [1, 2, 3] instead of one number per line */
export function toPrettyJson(v: unknown): string {
  // numbers contain no commas, so splitting is safe; string arrays are re-tokenised with a JSON-aware
  // regex (a comma inside a string value must survive untouched)
  const STR = /"(?:[^"\\\n]|\\.)*"/g;
  return toJson(v)
    .replace(/\[\s*(-?[\d.eE+-]+(?:,\s*-?[\d.eE+-]+)*)\s*\]/g, (_m, inner: string) => `[${inner.split(/,\s*/).join(', ')}]`)
    .replace(/\[\s*("(?:[^"\\\n]|\\.)*"(?:,\s*"(?:[^"\\\n]|\\.)*")*)\s*\]/g, (_m, inner: string) => `[${(inner.match(STR) ?? []).join(', ')}]`);
}
