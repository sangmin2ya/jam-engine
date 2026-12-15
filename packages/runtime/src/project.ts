import { migratePrefab, migrateScene } from './migrate';
import type { PipelineData, PrefabData, SceneData } from './types';
import { loadTunables } from './tunables';

/**
 * Project data collected by @jam/vite-plugin (virtual:jam/project) and pushed here
 * before the game's main module runs.
 */
export interface ProjectData {
  /** "src/scenes/main.scene.json" -> data */
  scenes: Record<string, SceneData>;
  /** "src/prefabs/enemy.prefab.json" -> data */
  prefabs: Record<string, PrefabData>;
  pipeline?: PipelineData;
  tunables?: Record<string, Record<string, unknown>>;
  /** compat mode: object path -> override */
  overrides?: Record<string, any>;
}

const project: ProjectData = { scenes: {}, prefabs: {} };
const listeners = new Set<(p: ProjectData) => void>();

export function setProjectData(data: Partial<ProjectData>) {
  // upgrade older scene/prefab files on load (the data objects come straight from JSON imports)
  for (const s of Object.values(data.scenes ?? {})) migrateScene(s);
  for (const p of Object.values(data.prefabs ?? {})) migratePrefab(p);
  Object.assign(project, data);
  if (data.tunables) loadTunables(data.tunables);
  listeners.forEach((l) => l(project));
}

export function getProjectData(): ProjectData {
  return project;
}

export function onProjectData(fn: (p: ProjectData) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** find a scene by name ("main"), file name ("main.scene.json") or full path */
export function findScene(name: string): SceneData | undefined {
  if (project.scenes[name]) return project.scenes[name];
  for (const [path, data] of Object.entries(project.scenes)) {
    const file = path.split('/').pop()!;
    if (file === name || file === `${name}.scene.json`) return data;
  }
  return undefined;
}
