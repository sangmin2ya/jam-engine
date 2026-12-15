import type { NodeData, PipelineData, PrefabData, SceneData } from '@jam/runtime';
import { FORMAT_VERSION, migratePrefab, migrateScene } from '@jam/runtime/migrate';
import { api } from './api';
import { rememberEditCamera } from './connection';
import { refreshGit } from './git';
import {
  NODE_TEMPLATES,
  cloneWithNewIds,
  emptyScene,
  findNode,
  findParent,
  insertNode,
  moveNodes,
  newId,
  patchNodes,
  prefabToScene,
  removeNodes,
  sceneToPrefab,
  toPrettyJson,
  uniqueName,
  walk,
} from './doc';
import { getState, isAnyDirty, isDocDirty, isPipelineDirty, jsonOf, log, savePref, setState, toast, type Snapshot } from './store';
import { t } from './i18n';

// ------------------------------------------------------------------ history

type Sync =
  | { kind: 'none' }
  | { kind: 'transform'; ids: string[] }
  | { kind: 'nodes'; ids: string[] }
  | { kind: 'active'; ids: string[] }
  | { kind: 'scene' }
  | { kind: 'settings' };

let lastCommit = { key: '', time: 0 };

function snapshot(): Snapshot {
  const s = getState();
  return { doc: s.doc && structuredClone(s.doc), pipeline: structuredClone(s.pipeline), selection: s.selection.slice() };
}

function pushHistory(snap: Snapshot, coalesceKey?: string) {
  const now = performance.now();
  const coalesce = coalesceKey && lastCommit.key === coalesceKey && now - lastCommit.time < 800;
  lastCommit = { key: coalesceKey ?? '', time: now };
  if (coalesce) {
    setState({ future: [] });
    return;
  }
  setState((s) => ({ past: [...s.past.slice(-199), snap], future: [] }));
}

/** mutate the scene document as one undoable step */
export function commit(mutator: (doc: SceneData) => void, sync: Sync, coalesceKey?: string) {
  const s = getState();
  if (!s.doc) return;
  const doc = structuredClone(s.doc);
  mutator(doc);
  if (JSON.stringify(doc) === jsonOf(s.doc)) return;
  pushHistory(snapshot(), coalesceKey);
  setState({ doc });
  applySync(sync, doc);
}

export function applySync(sync: Sync, doc = getState().doc) {
  const { bridge, bridgeMode } = getState();
  if (!bridge || bridgeMode !== 'edit' || !doc) return;
  switch (sync.kind) {
    case 'transform':
      for (const id of sync.ids) {
        const n = findNode(doc, id);
        if (n) bridge.patchTransform(id, { position: n.position ?? [0, 0, 0], rotation: n.rotation ?? [0, 0, 0], scale: n.scale ?? [1, 1, 1] });
      }
      break;
    case 'active':
      for (const id of sync.ids) {
        const n = findNode(doc, id);
        if (n) bridge.patchActive(id, n.active !== false);
      }
      break;
    case 'nodes':
      for (const id of sync.ids) {
        const n = findNode(doc, id);
        if (n) bridge.rebuildNode(n);
      }
      break;
    case 'scene':
      bridge.loadScene(doc);
      break;
    case 'settings':
      bridge.applySettings(doc.settings ?? {});
      break;
  }
}

export function undo() {
  const s = getState();
  const prev = s.past[s.past.length - 1];
  if (!prev) return;
  setState({ past: s.past.slice(0, -1), future: [snapshot(), ...s.future] });
  restore(prev);
}

export function redo() {
  const s = getState();
  const next = s.future[0];
  if (!next) return;
  setState({ future: s.future.slice(1), past: [...s.past, snapshot()] });
  restore(next);
}

function restore(snap: Snapshot) {
  lastCommit = { key: '', time: 0 };
  setState({ doc: snap.doc, pipeline: snap.pipeline, selection: snap.selection });
  const { bridge, bridgeMode } = getState();
  if (bridge && bridgeMode === 'edit') {
    if (snap.doc) bridge.loadScene(snap.doc);
    bridge.setPipeline(snap.pipeline);
    bridge.setSelection(snap.selection);
  } else bridge?.setPipeline(snap.pipeline);
}

// ------------------------------------------------------------------ live drag from the viewport

let dragSnapshot: Snapshot | null = null;

export function onTransforming(items: { key: string; jamId?: string; trs: any }[]) {
  const s = getState();
  if (s.bridgeMode !== 'edit' || !s.doc) return;
  dragSnapshot ??= snapshot();
  setState({ doc: patchNodes(s.doc, new Map(items.map((it) => [it.key, it.trs]))) });
}

export function onTransformed(items: { key: string; jamId?: string; before: any; after: any }[]) {
  const s = getState();
  if (s.bridgeMode === 'edit' && s.doc) {
    const snap = dragSnapshot ?? snapshot();
    dragSnapshot = null;
    if (items.every((i) => JSON.stringify(i.before) === JSON.stringify(i.after))) {
      setState({ doc: snap.doc }); // dragged back to the start: nothing to record
      return;
    }
    const doc = structuredClone(s.doc);
    for (const it of items) {
      const n = findNode(doc, it.key);
      if (n) Object.assign(n, it.after);
    }
    pushHistory(snap);
    setState({ doc });
  } else if (s.bridgeMode === 'compat') {
    for (const it of items) recordOverride(it.key, { position: it.after.position, rotation: it.after.rotation, scale: it.after.scale });
  }
}

// ------------------------------------------------------------------ selection

export function select(ids: string[], additive = false) {
  const s = getState();
  let next = ids;
  if (additive) {
    const set = new Set(s.selection);
    for (const id of ids) set.has(id) ? set.delete(id) : set.add(id);
    next = [...set];
  }
  if (JSON.stringify(next) === JSON.stringify(s.selection)) return;
  const hist = s.selHistory.slice(0, s.selHistIndex + 1);
  if (next.length) hist.push(next);
  setState({ selection: next, selHistory: hist.slice(-50), selHistIndex: Math.min(hist.length, 50) - 1 });
  s.bridge?.setSelection(next);
  // reveal in hierarchy
  if (s.doc && next.length) {
    const expanded = { ...getState().expanded };
    for (const id of next) {
      let p = findParent(s.doc, id)?.parent;
      while (p) {
        expanded[p.id] = true;
        p = findParent(s.doc, p.id)?.parent ?? null;
      }
    }
    setState({ expanded });
  }
}

export function navSelection(dir: -1 | 1) {
  const s = getState();
  const i = s.selHistIndex + dir;
  if (i < 0 || i >= s.selHistory.length) return;
  const sel = s.selHistory[i];
  setState({ selHistIndex: i, selection: sel });
  s.bridge?.setSelection(sel);
}

export function toggleBookmark(id: string) {
  const s = getState();
  const list = s.nodeBookmarks.includes(id) ? s.nodeBookmarks.filter((x) => x !== id) : [...s.nodeBookmarks, id];
  setState({ nodeBookmarks: list });
  if (s.docPath) savePref('bookmarks:' + s.docPath, list);
}

// ------------------------------------------------------------------ node operations

/** new nodes go to the scene root unless a parent is given */
function selectionParent(): string | null {
  return null;
}

/** a prefab document has exactly one root: "the root level" means "under the prefab root" there */
function rootParent(parentId: string | null): string | null {
  const s = getState();
  if (parentId === null && s.docKind === 'prefab') return s.doc?.nodes[0]?.id ?? null;
  return parentId;
}
const isPrefabRoot = (id: string) => getState().docKind === 'prefab' && getState().doc?.nodes[0]?.id === id;

/** where new nodes appear: the scene-view orbit pivot (what the user is looking at), snapped to 0.5 */
function spawnPoint(): [number, number, number] | undefined {
  const st = getState().bridge?.getEditorCamera?.() as { pivot?: number[] } | undefined;
  if (!st?.pivot) return undefined;
  const r = (v: number) => Math.round(v * 2) / 2;
  return [r(st.pivot[0]), 0, r(st.pivot[2])];
}

export function addNode(template: keyof typeof NODE_TEMPLATES | NodeData, opts: { parentId?: string | null; position?: [number, number, number]; select?: boolean } = {}) {
  const s = getState();
  if (!s.doc || s.playing) return;
  const base = typeof template === 'string' ? NODE_TEMPLATES[template]() : template;
  const node: NodeData = { ...structuredClone(base), id: newId() } as NodeData;
  node.name = uniqueName(s.doc, node.name);
  if (opts.position) node.position = opts.position;
  else if (typeof template === 'string' && getState().docKind === 'scene') { const p = spawnPoint(); if (p) node.position = p; }
  const parentId = rootParent(opts.parentId === undefined ? selectionParent() : opts.parentId);
  commit((d) => insertNode(d, node, parentId), { kind: 'scene' });
  if (opts.select !== false) select([node.id]);
  return node.id;
}

export function deleteNodes(ids = getState().selection) {
  const s = getState();
  if (!s.doc || !ids.length || s.playing) return;
  if (ids.some(isPrefabRoot)) {
    toast(t('프리팹 루트는 삭제할 수 없습니다'));
    ids = ids.filter((id) => !isPrefabRoot(id));
    if (!ids.length) return;
  }
  commit((d) => removeNodes(d, ids), { kind: 'scene' });
  select([]);
}

export function duplicateNodes(ids = getState().selection) {
  const s = getState();
  if (!s.doc || !ids.length || s.playing) return;
  if (ids.some(isPrefabRoot)) {
    toast(t('프리팹 루트는 복제할 수 없습니다'));
    ids = ids.filter((id) => !isPrefabRoot(id));
    if (!ids.length) return;
  }
  const newIds: string[] = [];
  commit((d) => {
    for (const id of ids) {
      const loc = findParent(d, id);
      const n = findNode(d, id);
      if (!loc || !n) continue;
      const c = cloneWithNewIds(n);
      c.name = uniqueName(d, n.name);
      loc.list.splice(loc.index + 1, 0, c);
      newIds.push(c.id);
    }
  }, { kind: 'scene' });
  select(newIds);
}

export function renameNode(id: string, name: string) {
  commit((d) => {
    const n = findNode(d, id);
    if (n && name.trim()) n.name = name.trim();
  }, { kind: 'none' });
  const n = getState().doc && findNode(getState().doc!, id);
  // object name matters for game.find(): rebuild
  if (n) applySync({ kind: 'nodes', ids: [id] });
}

export function setNodeFields(ids: string[], patch: (n: NodeData) => void, sync: 'transform' | 'nodes' | 'active' | 'none', coalesceKey?: string) {
  commit((d) => {
    for (const id of ids) {
      const n = findNode(d, id);
      if (n) patch(n);
    }
  }, sync === 'none' ? { kind: 'none' } : { kind: sync, ids }, coalesceKey);
}

export function toggleActive(ids = getState().selection) {
  const s = getState();
  if (!s.doc || !ids.length) return;
  const first = findNode(s.doc, ids[0]);
  const v = first?.active === false;
  setNodeFields(ids, (n) => {
    if (v) delete n.active;
    else n.active = false;
  }, 'active');
}

export function reparent(ids: string[], parentId: string | null, index?: number) {
  ids = ids.filter((id) => !isPrefabRoot(id));
  if (!ids.length) return;
  parentId = rootParent(parentId);
  commit((d) => moveNodes(d, ids, parentId, index), { kind: 'scene' });
}

export function setEditorMeta(id: string, meta: Partial<NonNullable<NodeData['editor']>>) {
  setNodeFields([id], (n) => {
    n.editor = { ...(n.editor ?? {}), ...meta };
    for (const k of Object.keys(n.editor) as (keyof NonNullable<NodeData['editor']>)[]) if (n.editor[k] === undefined || n.editor[k] === false || n.editor[k] === '') delete n.editor[k];
    if (!Object.keys(n.editor).length) delete n.editor;
  }, 'none');
  syncLocked();
}

export function syncLocked() {
  const s = getState();
  if (!s.doc) return;
  const locked: string[] = [];
  walk(s.doc.nodes, (n) => {
    if (n.editor?.locked) locked.push(n.id);
  });
  s.bridge?.setLocked?.(locked);
}

// ------------------------------------------------------------------ components

export function addComponent(id: string, type: string, props?: Record<string, unknown>) {
  setNodeFields([id], (n) => {
    (n.components ??= []).push(props ? { type, props: structuredClone(props) } : { type });
  }, 'nodes');
}

export function removeComponent(id: string, index: number) {
  setNodeFields([id], (n) => {
    n.components?.splice(index, 1);
    if (n.components && !n.components.length) delete n.components;
  }, 'nodes');
}

export function setComponentProp(id: string, index: number, key: string, value: unknown) {
  setNodeFields([id], (n) => {
    const c = n.components?.[index];
    if (!c) return;
    (c.props ??= {})[key] = structuredClone(value);
  }, 'nodes', `comp:${id}:${index}:${key}`);
}

export function setComponentProps(id: string, index: number, values: Record<string, unknown>, sync: 'nodes' | 'none' = 'nodes') {
  setNodeFields([id], (n) => {
    const c = n.components?.[index];
    if (!c) return;
    c.props = { ...(c.props ?? {}), ...structuredClone(values) };
  }, sync);
}

export function toggleComponent(id: string, index: number) {
  setNodeFields([id], (n) => {
    const c = n.components?.[index];
    if (!c) return;
    if (c.enabled === false) delete c.enabled;
    else c.enabled = false;
  }, 'nodes');
}

export function resetComponent(id: string, index: number) {
  setNodeFields([id], (n) => {
    const c = n.components?.[index];
    if (c) delete c.props;
  }, 'nodes');
}

export function copyComponent(id: string, index: number) {
  const s = getState();
  const c = s.doc && findNode(s.doc, id)?.components?.[index];
  if (!c) return;
  setState({ componentClipboard: { type: c.type, props: structuredClone(c.props ?? {}), enabled: c.enabled } });
  toast(t('{name} 복사됨', { name: c.type }));
}

/** paste: onto a component of the same type = values only, otherwise add as new */
export function pasteComponent(ids: string[], index?: number) {
  const s = getState();
  const clip = s.componentClipboard;
  if (!clip || !s.doc) return;
  setNodeFields(ids, (n) => {
    const target = index !== undefined ? n.components?.[index] : undefined;
    if (target && target.type === clip.type) target.props = structuredClone(clip.props);
    else (n.components ??= []).push({ type: clip.type, props: structuredClone(clip.props) });
  }, 'nodes');
  toast(t('{name} 붙여넣기', { name: clip.type }));
}

/** Shift+C: add a collider that fits the mesh */
export function addColliderAuto(ids = getState().selection) {
  const s = getState();
  if (!s.bridge || s.bridgeMode !== 'edit' || !s.doc) return;
  for (const id of ids) {
    const fit = s.bridge.computeColliderFit(id);
    if (!fit) continue;
    const type = fit.suggested as 'BoxCollider' | 'SphereCollider' | 'CapsuleCollider';
    addComponent(id, type, fit[type] as any);
  }
  if (ids.length) toast(t('콜라이더 추가됨'));
}

export function invokeComponentAction(id: string, index: number, action: string) {
  const s = getState();
  const vals = s.bridge?.invokeAction(id, index, action);
  if (vals) setComponentProps(id, index, vals, 'nodes');
}

// ------------------------------------------------------------------ prefabs

export async function createPrefab(id: string) {
  const s = getState();
  const n = s.doc && findNode(s.doc, id);
  if (!n || !s.doc) return;
  const safe = n.name.replace(/[^\w\-가-힣]/g, '_');
  let path = `src/prefabs/${safe}.prefab.json`;
  for (let i = 1; s.files.some((f) => f.path === path); i++) path = `src/prefabs/${safe}_${i}.prefab.json`;
  const root: NodeData = structuredClone(n);
  root.position = [0, 0, 0];
  root.rotation = [0, 0, 0];
  root.scale = [1, 1, 1];
  const prefab: PrefabData = { version: FORMAT_VERSION, root };
  await writeTracked(path, toPrettyJson(prefab));
  s.bridge?.setPrefabs({ [path]: prefab });
  commit((d) => {
    const loc = findParent(d, id);
    if (!loc) return;
    loc.list[loc.index] = { id: n.id, name: n.name, type: 'prefab', src: path, position: n.position, rotation: n.rotation, scale: n.scale };
  }, { kind: 'scene' });
  refreshFiles();
  toast(t('프리팹 생성: {path}', { path }));
}

export async function unpackPrefab(id: string) {
  const s = getState();
  const n = s.doc && findNode(s.doc, id);
  if (!n || n.type !== 'prefab' || !n.src) return;
  const prefab = await api.readJson<PrefabData>(n.src);
  commit((d) => {
    const loc = findParent(d, id);
    if (!loc) return;
    const inner = cloneWithNewIds(prefab.root);
    loc.list[loc.index] = { id: n.id, name: n.name, type: 'empty', position: n.position, rotation: n.rotation, scale: n.scale, children: [inner] };
  }, { kind: 'scene' });
}

// ------------------------------------------------------------------ files

const ownWrites = new Map<string, string>();

export async function writeTracked(path: string, text: string) {
  ownWrites.set(path, text);
  await api.write(path, text);
}

export async function refreshFiles() {
  const files = await api.files();
  const hasScenes = files.some((f) => f.kind === 'scene');
  setState({ files, projectKind: getState().projectKind ?? (hasScenes ? 'engine' : 'compat') });
  return files;
}

export async function onFsEvent(e: { event: string; path: string }) {
  if (e.event !== 'change') {
    refreshFiles();
    return;
  }
  const s = getState();
  if (e.path === s.docPath) {
    const text = await api.read(e.path).catch(() => null);
    if (text === null) return;
    if (ownWrites.get(e.path) === text) return;
    if (isDocDirty()) {
      toast(t('씬 파일이 외부에서 변경됨 (저장하지 않은 변경이 있어 다시 불러오지 않음)'));
      return;
    }
    await openDoc(e.path, s.docKind, text);
    toast(t('외부 변경을 다시 불러옴'));
  }
  if (e.path === 'src/data/pipeline.json' && !isPipelineDirty()) {
    const text = await api.read(e.path).catch(() => null);
    if (text && ownWrites.get(e.path) !== text) {
      const p = JSON.parse(text);
      setState({ pipeline: p, savedPipeline: JSON.stringify(p) });
      s.bridge?.setPipeline(p);
    }
  }
  // component / pass source changed: refresh schemas
  if (/^src\/(components|passes)\//.test(e.path)) {
    setTimeout(() => {
      const b = getState().bridge;
      if (b) setState({ schemas: b.schemas() as any });
    }, 400);
  }
}

export async function openDoc(path: string, kind: 'scene' | 'prefab', text?: string) {
  text ??= await api.read(path);
  const data = JSON.parse(text);
  const migrated = kind === 'prefab' ? migratePrefab(data) : migrateScene(data);
  const doc: SceneData = kind === 'prefab' ? prefabToScene(data) : data;
  const nodeBookmarks = JSON.parse(localStorage.getItem('jam-editor:bookmarks:' + path) ?? '[]');
  // a migrated (older-format) file opens as modified so saving writes the new format
  setState({ doc, docPath: path, docKind: kind, savedDoc: migrated ? '' : JSON.stringify(doc), past: [], future: [], selection: [], selHistory: [[]], selHistIndex: 0, nodeBookmarks });
  if (kind === 'scene') localStorage.setItem('jam-editor:lastScene', path);
  const { bridge, bridgeMode } = getState();
  if (bridge && bridgeMode === 'edit') {
    await bridge.loadScene(doc);
    bridge.setSelection([]);
    syncLocked();
  }
  // expand top level by default
  const expanded: Record<string, boolean> = {};
  for (const n of doc.nodes) expanded[n.id] = doc.nodes.length < 12;
  setState({ expanded });
}

export async function confirmDiscard(): Promise<boolean> {
  if (!isDocDirty()) return true;
  return confirm(t('저장하지 않은 변경이 있습니다. 버리고 계속할까요?'));
}

export async function openScene(path: string) {
  if (getState().playing) await stop();
  if (!(await confirmDiscard())) return;
  await openDoc(path, path.endsWith('.prefab.json') ? 'prefab' : 'scene');
}

export async function newScene() {
  const name = prompt(t('새 씬 이름'), 'level');
  if (!name) return;
  const path = `src/scenes/${name.replace(/[^\w\-가-힣]/g, '_')}.scene.json`;
  if (getState().files.some((f) => f.path === path)) return toast(t('이미 있는 이름입니다'));
  await writeTracked(path, toPrettyJson(emptyScene()));
  await refreshFiles();
  await openScene(path);
}

export async function saveAll() {
  const s = getState();
  const tasks: Promise<unknown>[] = [];
  if (s.doc && s.docPath && isDocDirty(s)) {
    const data = s.docKind === 'prefab' ? sceneToPrefab(s.doc) : s.doc;
    tasks.push(writeTracked(s.docPath, toPrettyJson(data)));
    if (s.docKind === 'prefab') s.bridge?.setPrefabs({ [s.docPath]: data as PrefabData });
  }
  if (isPipelineDirty(s)) tasks.push(writeTracked('src/data/pipeline.json', toPrettyJson(s.pipeline)));
  if (s.tunablesDirty) {
    const existing = await api.readJson('src/data/tunables.json').catch(() => ({}));
    const merged: Record<string, Record<string, unknown>> = { ...existing };
    for (const [g, vals] of Object.entries(s.tunableEdits)) merged[g] = { ...(merged[g] ?? {}), ...vals };
    tasks.push(writeTracked('src/data/tunables.json', toPrettyJson(merged)));
  }
  if (s.overridesDirty) tasks.push(writeTracked('src/data/overrides.json', toPrettyJson(s.overrides)));
  if (!tasks.length) return toast(t('변경 사항 없음'));
  try {
    await Promise.all(tasks);
    setState({ savedDoc: JSON.stringify(s.doc), savedPipeline: JSON.stringify(s.pipeline), tunablesDirty: false, overridesDirty: false });
    toast(t('저장됨'));
    refreshFiles();
    refreshGit();
  } catch (e: any) {
    log('error', t('저장 실패: ') + e.message);
    toast(t('저장 실패: ') + e.message);
  }
}

// ------------------------------------------------------------------ play mode

/** selection before Play, restored on Stop (Unity keeps it) */
let editSelection: string[] = [];
/** set when the live inspector changed something during play (for the Stop summary) */
let liveEdited = false;
export function markLiveEdited() {
  liveEdited = true;
}

export async function play() {
  const s = getState();
  if (s.playing) return stop();
  // unsaved edits are handed to the game iframe in memory (connection.ts unsaved()), nothing is written
  rememberEditCamera();
  editSelection = s.selection;
  setState((st) => ({ playing: true, paused: false, selection: [], liveTree: [], viewportNonce: st.viewportNonce + 1, bridge: null, bridgeMode: null }));
}

export async function stop() {
  const s = getState();
  const kept: string[] = [];
  if (s.tunablesDirty) kept.push(t('튜너블'));
  if (isPipelineDirty(s)) kept.push(t('파이프라인'));
  if (kept.length) toast(t('플레이 종료: {list} 변경은 유지됨 (Ctrl+S로 저장)', { list: kept.join(' · ') }));
  else if (liveEdited) toast(t('플레이 종료: 플레이 중 인스펙터 변경은 폐기됨'));
  liveEdited = false;
  setState((st) => ({ playing: false, paused: false, detached: false, selection: editSelection, liveTree: [], viewportNonce: st.viewportNonce + 1, bridge: null, bridgeMode: null }));
}

export function togglePause() {
  const s = getState();
  if (!s.playing) return;
  s.bridge?.setPaused(!s.paused);
  setState({ paused: !s.paused });
}

export function stepFrame() {
  const s = getState();
  if (!s.playing) return;
  if (!s.paused) togglePause();
  s.bridge?.step();
}

export function reloadViewport() {
  rememberEditCamera();
  setState((st) => ({ viewportNonce: st.viewportNonce + 1, bridge: null, bridgeMode: null }));
}

/** play mode: copy live values back into the scene document */
export function applyLiveToScene(key: string, what: 'transform' | { compIndex: number }) {
  const s = getState();
  const info = s.bridge?.inspect(key);
  if (!info?.jamId || !s.doc) return toast(t('씬 노드와 연결되지 않은 오브젝트입니다'));
  if (!findNode(s.doc, info.jamId)) return toast(t('현재 열린 씬에 없는 노드입니다'));
  if (what === 'transform') setNodeFields([info.jamId], (n) => Object.assign(n, info.transform), 'none');
  else {
    const c = info.components.find((x: any) => x.dataIndex === what.compIndex);
    if (c) setComponentProps(info.jamId, what.compIndex, c.values, 'none');
  }
  toast(t('씬에 적용됨 (정지 후 저장하세요)'));
}

// ------------------------------------------------------------------ compat overrides

export function recordOverride(key: string, patch: Record<string, unknown>) {
  const s = getState();
  const info = s.bridge?.inspect(key);
  if (!info) return;
  const path = info.path;
  setState({ overrides: { ...s.overrides, [path]: { ...(s.overrides[path] ?? {}), ...structuredClone(patch) } }, overridesDirty: true });
}

// ------------------------------------------------------------------ pipeline

export function setPipeline(p: PipelineData, coalesceKey?: string) {
  pushHistory(snapshot(), coalesceKey);
  setState({ pipeline: p });
  getState().bridge?.setPipeline(p);
}

export function setPassParam(index: number, key: string, value: unknown) {
  const s = getState();
  const p = structuredClone(s.pipeline);
  const pass = p.passes[index];
  if (!pass) return;
  (pass.params ??= {})[key] = structuredClone(value);
  pushHistory(snapshot(), `pass:${index}:${key}`);
  setState({ pipeline: p });
  // enum/strings may change shader-side lookups (palette): cheap path is setParam
  s.bridge?.setPassParam(index, key, value);
}

// ------------------------------------------------------------------ tunables

export function setTunable(group: string, key: string, value: unknown) {
  const s = getState();
  s.bridge?.setTunable(group, key, value);
  setState({ tunableEdits: { ...s.tunableEdits, [group]: { ...(s.tunableEdits[group] ?? {}), [key]: value } }, tunablesDirty: true });
}

// ------------------------------------------------------------------ viewport tools

export function focusSelection() {
  const s = getState();
  s.bridge?.focus(s.selection.length ? s.selection : undefined);
}

export function alignWithView() {
  const s = getState();
  const id = s.selection[0];
  if (!id || !s.bridge) return;
  const trs = s.bridge.alignNodeToView(id);
  if (!trs) return;
  if (s.bridgeMode === 'edit') setNodeFields([id], (n) => Object.assign(n, { position: trs.position, rotation: trs.rotation }), 'transform');
  else {
    s.bridge.setLive(id, 'position', trs.position);
    s.bridge.setLive(id, 'rotation', trs.rotation);
    if (s.bridgeMode === 'compat') recordOverride(id, { position: trs.position, rotation: trs.rotation });
  }
  toast(t('선택 오브젝트를 현재 뷰에 맞춤'));
}

export function dropToGround() {
  const s = getState();
  if (!s.bridge || !s.selection.length) return;
  const res = s.bridge.dropToGround(s.selection);
  if (s.bridgeMode === 'edit') {
    commit((d) => {
      for (const r of res) {
        const n = findNode(d, r.key);
        if (n) n.position = r.position;
      }
    }, { kind: 'transform', ids: res.map((r) => r.key) });
  } else
    for (const r of res) {
      s.bridge.setLive(r.key, 'position', r.position);
      if (s.bridgeMode === 'compat') recordOverride(r.key, { position: r.position });
    }
}

export async function screenshot(saveToProject = false) {
  const s = getState();
  if (!s.bridge) return;
  const w = s.gameRes.w || 1280;
  const h = s.gameRes.h || 720;
  const url = s.bridge.screenshot({ width: w, height: h, view: 'game' });
  if (saveToProject) {
    const name = `screenshots/shot_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.png`;
    await api.writeBase64(name, url.split(',')[1]);
    refreshFiles();
    toast(t('저장됨: {name}', { name }));
  } else {
    const a = document.createElement('a');
    a.href = url;
    a.download = `screenshot_${w}x${h}.png`;
    a.click();
  }
}

export function handleDrop(asset: { path: string; kind: string; url?: string }, point: [number, number, number], parentId: string | null = null) {
  const s = getState();
  if (!s.doc || s.playing) return;
  const name = asset.path.split('/').pop()!.replace(/\.(prefab\.json|glb|gltf|png|jpe?g|webp)$/i, '');
  if (asset.kind === 'model') addNode({ id: '', name, type: 'model', position: point, props: { src: asset.url ?? asset.path } }, { parentId });
  else if (asset.kind === 'prefab') addNode({ id: '', name, type: 'prefab', src: asset.path, position: point }, { parentId });
  else if (asset.kind === 'texture') addNode({ id: '', name, type: 'sprite', position: point, props: { texture: asset.url ?? asset.path } }, { parentId });
  else toast(t('이 파일은 씬에 배치할 수 없습니다'));
}

export { isAnyDirty };
