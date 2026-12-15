import { create } from 'zustand';
import type { PipelineData, PropDef, SceneData } from '@jam/runtime';
import type { BridgeAPI } from '@jam/runtime/bridge';
import type { FileEntry } from './api';
import { t } from './i18n';

export type SchemaList = [string, PropDef][];
export interface Schemas {
  nodes: Record<string, SchemaList>;
  components: Record<string, { schema: SchemaList; icon: string | null; collider: boolean }>;
  passes: { name: string; label: string; description: string; params: SchemaList }[];
}

export interface LiveNode {
  key: string;
  name: string;
  type: string;
  jamId: string | null;
  jamType: string | null;
  visible: boolean;
  comps: string[];
  children: LiveNode[];
}

export interface LogEntry {
  level: 'log' | 'info' | 'warn' | 'error';
  text: string;
  time: number;
  count: number;
}

export interface FloatingWindow {
  id: string;
  nodeId: string;
  compIndex: number;
  x: number;
  y: number;
}

export interface Snapshot {
  doc: SceneData | null;
  pipeline: PipelineData;
  selection: string[];
}

export type Tool = 'select' | 'move' | 'rotate' | 'scale';

export interface GameRes {
  label: string;
  w: number;
  h: number;
}

export const GAME_RESOLUTIONS: GameRes[] = [
  { label: 'Free', w: 0, h: 0 },
  { label: t('모바일 세로 9:16 (1080×1920)'), w: 1080, h: 1920 },
  { label: t('모바일 세로 9:19.5 (1170×2532)'), w: 1170, h: 2532 },
  { label: t('모바일 가로 16:9 (1920×1080)'), w: 1920, h: 1080 },
  { label: t('태블릿 3:4 (1536×2048)'), w: 1536, h: 2048 },
  { label: t('정사각 1:1 (1080×1080)'), w: 1080, h: 1080 },
  { label: t('썸네일 16:9 (1280×720)'), w: 1280, h: 720 },
];

export interface EditorState {
  projectName: string;
  files: FileEntry[];
  /** engine = project has *.scene.json; compat = plain three.js project using attach() */
  projectKind: 'engine' | 'compat' | null;

  bridge: BridgeAPI | null;
  bridgeMode: 'edit' | 'play' | 'compat' | null;
  schemas: Schemas | null;
  viewportNonce: number;

  docKind: 'scene' | 'prefab';
  docPath: string | null;
  doc: SceneData | null;
  savedDoc: string;
  pipeline: PipelineData;
  savedPipeline: string;
  tunableEdits: Record<string, Record<string, unknown>>;
  tunablesDirty: boolean;
  overrides: Record<string, any>;
  overridesDirty: boolean;

  past: Snapshot[];
  future: Snapshot[];

  selection: string[];
  selHistory: string[][];
  selHistIndex: number;

  playing: boolean;
  paused: boolean;
  timeScale: number;
  liveTree: LiveNode[];

  tool: Tool;
  space: 'local' | 'world';
  pivotMode: 'pivot' | 'center';
  snap: { enabled: boolean; translate: number; rotate: number; scale: number };
  view: { grid: boolean; helpers: boolean; colliders: boolean; gameColliders?: boolean; pipelineInScene: boolean; view: 'scene' | 'game'; pip: boolean };
  is2D: boolean;
  ortho: boolean;
  colliderEdit: boolean;
  detached: boolean;
  gameRes: GameRes;
  overlays: { thirds: boolean; safe: boolean };
  compare: { active: boolean; image: string | null; split: number };

  logs: LogEntry[];
  expanded: Record<string, boolean>;
  collapsedSections: Record<string, boolean>;
  floating: FloatingWindow[];
  componentClipboard: { type: string; props: Record<string, unknown>; enabled?: boolean } | null;
  renaming: string | null;
  hierarchyFilter: string;
  nodeBookmarks: string[];
  showSettings: boolean;
  showInfo: boolean;
  toast: string | null;
}

const LS = 'jam-editor:';
export function loadPref<T>(key: string, def: T): T {
  try {
    const v = localStorage.getItem(LS + key);
    return v ? { ...(typeof def === 'object' && !Array.isArray(def) ? def : {}), ...JSON.parse(v) } : def;
  } catch {
    return def;
  }
}
export function savePref(key: string, v: unknown) {
  localStorage.setItem(LS + key, JSON.stringify(v));
}

export const useEditor = create<EditorState>(() => ({
  projectName: '',
  files: [],
  projectKind: null,
  bridge: null,
  bridgeMode: null,
  schemas: null,
  viewportNonce: 0,
  docKind: 'scene',
  docPath: null,
  doc: null,
  savedDoc: '',
  pipeline: { passes: [] },
  savedPipeline: '{"passes":[]}',
  tunableEdits: {},
  tunablesDirty: false,
  overrides: {},
  overridesDirty: false,
  past: [],
  future: [],
  selection: [],
  selHistory: [[]],
  selHistIndex: 0,
  playing: false,
  paused: false,
  timeScale: 1,
  liveTree: [],
  tool: 'move',
  space: 'world',
  pivotMode: 'pivot',
  snap: loadPref('snap', { enabled: false, translate: 0.5, rotate: 15, scale: 0.1 }),
  view: loadPref('view', { grid: true, helpers: true, colliders: true, pipelineInScene: false, view: 'scene' as const, pip: true }),
  is2D: false,
  ortho: false,
  colliderEdit: false,
  detached: false,
  gameRes: loadPref('gameRes', GAME_RESOLUTIONS[1]),
  overlays: loadPref('overlays', { thirds: false, safe: false }),
  compare: { active: false, image: null, split: 0.5 },
  logs: [],
  expanded: {},
  collapsedSections: loadPref('collapsedSections', {}),
  floating: [],
  componentClipboard: null,
  renaming: null,
  hierarchyFilter: '',
  nodeBookmarks: [],
  showSettings: false,
  showInfo: false,
  toast: null,
}));

export const getState = useEditor.getState;
export const setState = useEditor.setState;

/**
 * JSON of a document, memoised by object identity. Docs are replaced (never mutated in place) on
 * every edit, so selectors that run on every store change (logs, live tree, toasts) don't
 * re-serialise an unchanged scene.
 */
const jsonCache = new WeakMap<object, string>();
export function jsonOf(v: object): string {
  let j = jsonCache.get(v);
  if (j === undefined) jsonCache.set(v, (j = JSON.stringify(v)));
  return j;
}
export function isDocDirty(s: EditorState = getState()) {
  return !!s.doc && jsonOf(s.doc) !== s.savedDoc;
}
export function isPipelineDirty(s: EditorState = getState()) {
  return jsonOf(s.pipeline) !== s.savedPipeline;
}
export function isAnyDirty(s: EditorState = getState()) {
  return isDocDirty(s) || isPipelineDirty(s) || s.tunablesDirty || s.overridesDirty;
}

let toastTimer: any;
export function toast(msg: string) {
  setState({ toast: msg });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setState({ toast: null }), 2200);
}

export function log(level: LogEntry['level'], text: string) {
  setState((s) => {
    const last = s.logs[s.logs.length - 1];
    if (last && last.text === text && last.level === level) {
      const logs = s.logs.slice();
      logs[logs.length - 1] = { ...last, count: last.count + 1, time: Date.now() };
      return { logs };
    }
    const logs = [...s.logs, { level, text, time: Date.now(), count: 1 }];
    return { logs: logs.length > 1000 ? logs.slice(-1000) : logs };
  });
}
