// Scene file format (*.scene.json / *.prefab.json). Plain JSON, diff-friendly.

export type Vec3 = [number, number, number];

export type NodeType =
  | 'empty'
  | 'model'
  | 'primitive'
  | 'light'
  | 'camera'
  | 'sprite'
  | 'marker'
  | 'prefab';

export interface ComponentData {
  type: string;
  enabled?: boolean;
  props?: Record<string, unknown>;
}

export interface NodeEditorMeta {
  /** hierarchy row colour (editor only, no effect on build) */
  color?: string;
  /** hierarchy icon name (editor only) */
  icon?: string;
  /** locked in viewport (cannot be picked) */
  locked?: boolean;
}

export interface NodeData {
  id: string;
  name: string;
  type: NodeType;
  active?: boolean;
  tags?: string[];
  position?: Vec3;
  /** Euler angles in DEGREES, YXZ order (yaw → pitch → roll, as in Unity) */
  rotation?: Vec3;
  scale?: Vec3;
  props?: Record<string, any>;
  components?: ComponentData[];
  children?: NodeData[];
  /** prefab instance: path to *.prefab.json */
  src?: string;
  /** prefab instance overrides: "<prefabNodeId>.<field>" -> value */
  overrides?: Record<string, unknown>;
  editor?: NodeEditorMeta;
}

export interface SceneSettings {
  background?: string | null;
  fog?: { color: string; near: number; far: number } | null;
  ambient?: { color: string; intensity: number };
  shadows?: boolean;
  toneMapping?: 'none' | 'aces' | 'agx' | 'neutral';
}

export interface CameraBookmark {
  name: string;
  position: Vec3;
  rotation: Vec3;
  props?: Record<string, any>;
}

export interface SceneData {
  /** file format version (see migrate.ts) */
  version: number;
  settings?: SceneSettings;
  nodes: NodeData[];
  /** editor-only data (camera bookmarks, etc). ignored by the runtime */
  editor?: { bookmarks?: CameraBookmark[]; [k: string]: unknown };
}

export interface PrefabData {
  version: number;
  root: NodeData;
}

export interface PassData {
  type: string;
  enabled?: boolean;
  params?: Record<string, unknown>;
}

export interface PipelineData {
  /** internal render scale (1 = full res). Pixelate pass sets its own. */
  passes: PassData[];
}

export function newId(): string {
  return 'n_' + Math.random().toString(36).slice(2, 8);
}
