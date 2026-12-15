// The viewport iframe's bridge calls window.__JAM_EDITOR__.connect(bridge, mode) on load.
import type { BridgeAPI } from '@jam/runtime/bridge';
import { handleDrop, onFsEvent, onTransformed, onTransforming, select, setComponentProps, syncLocked } from './actions';
import { findNode, sceneToPrefab } from './doc';
import { setCamera } from './camera';
import { handleKey } from './shortcuts';
import { getState, isDocDirty, isPipelineDirty, log, setState, type LiveNode } from './store';

let liveTimer: any = null;

function onEvent(event: string, raw: any): any {
  // copy into this window's realm
  const data = raw === undefined ? undefined : structuredClone(raw);
  switch (event) {
    case 'select':
      select(data.keys, data.additive);
      return;
    case 'transforming':
      onTransforming(data);
      return;
    case 'transformed':
      onTransformed(data);
      return;
    case 'colliderEdited': {
      const s = getState();
      if (s.bridgeMode === 'edit') setComponentProps(data.key, data.compIndex, data.values, 'none');
      return;
    }
    case 'camera':
      setCamera({ quat: data.quat, speed: data.speed });
      return;
    case 'key':
      return handleKey(data, true);
    case 'log':
      log(data.level, data.text);
      return;
    case 'fs':
      onFsEvent(data);
      return;
    case 'drop':
      handleDrop(data.asset, data.point);
      return;
  }
}

/** last scene-view camera pose, restored when the edit viewport reconnects */
let editCamera: any = null;
export function rememberEditCamera() {
  const s = getState();
  if (s.bridge && s.bridgeMode === 'edit') {
    try { editCamera = structuredClone(s.bridge.getEditorCamera()); } catch {}
  }
}
window.addEventListener('beforeunload', () => rememberEditCamera());

async function connect(bridge: BridgeAPI, mode: 'edit' | 'play' | 'compat') {
  bridge.setListener(onEvent);
  // structuredClone: keeping iframe-realm objects would keep the old iframe alive after Play/Stop
  setState({ bridge, bridgeMode: mode, schemas: structuredClone(bridge.schemas()) as any });
  const s = getState();
  const gameAspect = s.gameRes.w ? s.gameRes.w / s.gameRes.h : 16 / 9;
  bridge.setGameAspect(gameAspect);
  bridge.setTool(s.tool);
  bridge.setSpace(s.space);
  bridge.setPivotMode(s.pivotMode);
  bridge.setSnap(s.snap);
  bridge.setColliderEdit(s.colliderEdit);
  // re-apply unsaved tunable edits
  for (const [g, vals] of Object.entries(s.tunableEdits)) for (const [k, v] of Object.entries(vals)) bridge.setTunable(g, k, v);

  clearInterval(liveTimer);
  if (mode === 'edit') {
    bridge.set2D(s.is2D);
    bridge.setProjection(s.ortho);
    // the edit viewport is re-created on Play/Stop and HMR: keep the scene-view camera where it was
    if (editCamera) bridge.setEditorCamera(editCamera);
    bridge.setViewOptions(s.view);
    bridge.setPipeline(s.pipeline);
    if (s.doc) {
      if (s.docKind === 'prefab' && s.docPath) {
        // prefab mode: nothing extra, the doc *is* the prefab
      }
      await bridge.loadScene(s.doc);
      bridge.setSelection(getState().selection);
      syncLocked();
    }
  } else {
    bridge.setViewOptions({ ...s.view, view: 'game' });
    if (s.projectKind === 'engine') bridge.setPipeline(s.pipeline);
    bridge.setPaused(s.paused);
    bridge.setTimeScale(s.timeScale);
    if (s.detached) bridge.setDetached(true);
    const poll = () => {
      const b = getState().bridge;
      if (!b || b !== bridge) return clearInterval(liveTimer);
      try {
        const tree = b.liveTree() as LiveNode[];
        if (JSON.stringify(tree) !== JSON.stringify(getState().liveTree)) setState({ liveTree: structuredClone(tree) });
      } catch {
        clearInterval(liveTimer);
      }
    };
    poll();
    liveTimer = setInterval(poll, 500);
    if (mode === 'compat' && !s.pipeline.passes.length) {
      const p = bridge.getPipeline();
      if (p) setState({ pipeline: structuredClone(p), savedPipeline: JSON.stringify(p) });
    }
  }
  log('info', `viewport connected (${mode})`);
}

export function installConnection() {
  (window as any).__JAM_EDITOR__ = { connect, unsaved };
}

export { findNode };

/** unsaved documents for a Play session (read by virtual:jam/project inside the game iframe) */
function unsaved() {
  const s = getState();
  if (!s.playing) return null;
  const out: { scenes: Record<string, unknown>; prefabs: Record<string, unknown>; pipeline?: unknown } = { scenes: {}, prefabs: {} };
  if (s.doc && s.docPath && isDocDirty(s)) {
    if (s.docKind === 'prefab') out.prefabs[s.docPath] = sceneToPrefab(s.doc);
    else out.scenes[s.docPath] = s.doc;
  }
  if (isPipelineDirty(s)) out.pipeline = s.pipeline;
  return JSON.parse(JSON.stringify(out));
}
