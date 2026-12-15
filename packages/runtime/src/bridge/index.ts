// Editor bridge. Runs INSIDE the viewport iframe (edit mode page or the real game page)
// and exposes an API the editor window calls directly (same origin).
import {
  Box3,
  Camera,
  Matrix4,
  Object3D,
  Plane,
  Quaternion,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { Game, updateCameraAspect } from '../game';
import { EditorCamera } from './editorCamera';
import {
  ColliderGizmos,
  ColliderHandles,
  SelectionBoxes,
  createGrid,
  createIcon,
  createMarkerMesh,
  disposeHelper,
  cameraHelperFor,
  worldBounds,
  localMeshBounds,
  HELPER_LAYER_FLAG,
} from './helpers';
import { NODE_SCHEMAS, buildNode, applyTransform, readTransform } from '../nodes';
import { listComponents, type Component } from '../component';
import { Collider } from '../colliders';
import { listPasses } from '../pipeline/passes';
import { serializeSchema, resolveProps } from '../props';
import { getProjectData, setProjectData } from '../project';
import { exportTunables, listTunables, setTunable } from '../tunables';
import { hookState, onHook } from '../hook';
import { objectPath } from '../compat';
import type { RenderPipeline } from '../pipeline/pipeline';
import type { NodeData, PipelineData, PrefabData, SceneData, SceneSettings } from '../types';

type Listener = (event: string, data?: any) => any;
type Mode = 'edit' | 'play';
type Trs = ReturnType<typeof readTransform>;

export interface ViewOptions {
  grid: boolean;
  helpers: boolean;
  colliders: boolean;
  /** collider wireframes in the Game view / play mode (off by default, like Unity's gizmos toggle) */
  gameColliders?: boolean;
  pipelineInScene: boolean;
  view: 'scene' | 'game';
  pip: boolean;
}

const plain = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

class Bridge {
  readonly mode: Mode;
  readonly renderer: WebGLRenderer;
  readonly scene: Scene;
  game: Game | null;
  pipeline: RenderPipeline | null;
  private gameCameraGetter: () => Camera;
  private listener: Listener | null = null;
  readonly helperScene = new Scene();
  readonly editorCam: EditorCamera;
  private controls: TransformControls;
  private proxy = new Object3D();
  private grid = createGrid();
  private selBoxes = new SelectionBoxes();
  private colGizmos = new ColliderGizmos();
  private colHandles = new ColliderHandles();
  private icons = new Map<Object3D, Object3D>();
  private camHelper: ReturnType<typeof cameraHelperFor> | null = null;
  private selection: Object3D[] = [];
  private locked = new Set<string>();
  private view: ViewOptions = { grid: true, helpers: true, colliders: true, pipelineInScene: false, view: 'scene', pip: true };
  private tool: 'select' | 'move' | 'rotate' | 'scale' = 'move';
  private pivotMode: 'pivot' | 'center' = 'pivot';
  private snap = { enabled: false, translate: 0.5, rotate: 15, scale: 0.1 };
  private ctrlHeld = false;
  private detached = false;
  private colliderEdit = false;
  private gameAspect = 9 / 16;
  private helpersQueued = false;
  private inHelperDraw = false;
  private fps = 0;
  private frames = 0;
  private fpsTime = performance.now();
  private dragStart: { proxy: Matrix4; items: { obj: Object3D; world: Matrix4; before: Trs }[] } | null = null;
  private rectEl: HTMLDivElement | null = null;

  constructor(mode: Mode, opts: { renderer: WebGLRenderer; scene: Scene; camera: () => Camera; game?: Game | null; pipeline?: RenderPipeline | null }) {
    this.mode = mode;
    this.renderer = opts.renderer;
    this.scene = opts.scene;
    this.game = opts.game ?? null;
    this.pipeline = opts.pipeline ?? this.game?.pipeline ?? null;
    this.gameCameraGetter = opts.camera;
    const canvas = this.renderer.domElement;

    this.editorCam = new EditorCamera(canvas);
    this.editorCam.enabled = mode === 'edit';
    this.editorCam.onChange = () => {
      if (this.controls) this.controls.camera = this.editorCam.camera;
      this.emitCameraThrottled();
      this.onFrameNeeded?.();
    };

    this.controls = new TransformControls(this.editorCam.camera, canvas);
    this.controls.size = 1.35;
    this.controls.addEventListener('change', () => this.onFrameNeeded?.());
    this.controls.setSize(0.9);
    this.controls.addEventListener('dragging-changed', (e: any) => (this.editorCam.enabled = !e.value && this.inputActive));
    this.controls.addEventListener('mouseDown', () => this.beginDrag());
    this.controls.addEventListener('objectChange', () => this.duringDrag());
    this.controls.addEventListener('mouseUp', () => this.endDrag());
    this.helperScene.add(this.grid, this.selBoxes.group, this.colGizmos.group, this.colHandles.group, this.controls.getHelper(), this.proxy);
    this.applyTool();

    this.patchRenderer();
    this.installInput(canvas);
    this.installConsole();
    this.installDrop(canvas);
    this.loop();
  }

  // ------------------------------------------------------------ connection

  setListener(fn: Listener | null) {
    this.listener = fn;
  }

  private emit(event: string, data?: any): any {
    try {
      return this.listener?.(event, plain(data));
    } catch (e) {
      // editor window closed / reloaded
      return undefined;
    }
  }

  /** schemas for the inspector */
  schemas() {
    return plain({
      nodes: Object.fromEntries(Object.entries(NODE_SCHEMAS).map(([k, s]) => [k, serializeSchema(s)])),
      components: Object.fromEntries(listComponents().map(([name, C]) => [name, { schema: serializeSchema(C.props ?? {}), icon: C.icon ?? null, collider: C.prototype instanceof Collider }])),
      passes: listPasses().map((p) => ({ name: p.name, label: p.label ?? p.name, description: p.description ?? '', params: serializeSchema(p.params) })),
    });
  }

  // ------------------------------------------------------------ edit-mode scene sync

  private sceneData: SceneData | null = null;

  async loadScene(data: SceneData) {
    if (!this.game) return;
    const gen = ++this.loadGen;
    this.sceneData = structuredClone(data);
    await this.game.loadScene(this.sceneData);
    if (gen !== this.loadGen) return; // a newer load superseded this one
    this.rebuildIcons();
    this.setSelection(this.wantSel);
  }

  /** transform-only update (no rebuild) */
  patchTransform(id: string, trs: Partial<Trs>) {
    const obj = this.game?.nodes.get(id);
    if (!obj) return;
    const cur = readTransform(obj);
    applyTransform(obj, { ...cur, ...trs });
    this.refreshGizmo();
  }

  patchActive(id: string, active: boolean) {
    const obj = this.game?.nodes.get(id);
    if (obj) obj.visible = active;
  }

  /** rebuild one node subtree in place (props / components changed) */
  async rebuildNode(node: NodeData) {
    const game = this.game;
    if (!game) return;
    const old = game.nodes.get(node.id);
    if (!old || !old.parent) return this.sceneData && this.loadScene(this.sceneData);
    const parent = old.parent;
    const index = parent.children.indexOf(old);
    game.destroy(old);
    const ctx = game.buildContext();
    const obj = buildNode(structuredClone(node), ctx);
    parent.add(obj);
    // keep sibling order
    parent.children.splice(parent.children.indexOf(obj), 1);
    parent.children.splice(index, 0, obj);
    (game as any).flushAwake?.();
    await Promise.all(ctx.pending);
    this.rebuildIcons();
    this.setSelection(this.wantSel);
  }

  applySettings(s: SceneSettings) {
    this.game?.applySettings(s);
  }

  /** merge unsaved/just-saved prefab data into the project's prefab table */
  setPrefabs(prefabs: Record<string, PrefabData>) {
    setProjectData({ prefabs: { ...getProjectData().prefabs, ...structuredClone(prefabs) } });
  }

  setLocked(ids: string[]) {
    this.locked = new Set(ids);
  }

  // ------------------------------------------------------------ pipeline

  setPipeline(data: PipelineData) {
    this.pipeline?.setData(structuredClone(data));
  }
  setPassParam(index: number, key: string, value: unknown) {
    this.pipeline?.setParam(index, key, structuredClone(value));
  }
  /** temporary bypass (before/after compare) */
  private userBypass = false;
  setPipelineBypass(b: boolean) {
    this.userBypass = b;
    this.applyBypass();
  }
  /** scene view shows the raw scene unless "pipeline in scene view" is on */
  private applyBypass() {
    if (!this.pipeline) return;
    const sceneView = this.mode === 'edit' ? this.view.view === 'scene' : this.detached;
    this.pipeline.bypass = this.userBypass || (sceneView && !this.view.pipelineInScene);
  }
  getPipeline(): PipelineData | null {
    return this.pipeline ? plain(this.pipeline.getData()) : null;
  }

  // ------------------------------------------------------------ selection & tools

  private keyOf(o: Object3D): string {
    return this.mode === 'edit' ? o.userData.jamId : o.uuid;
  }

  private objOf(key: string): Object3D | undefined {
    if (this.mode === 'edit') return this.game?.nodes.get(key);
    return this.scene.getObjectByProperty('uuid', key);
  }

  selectionKeys() {
    return this.selection.map((o) => this.keyOf(o)).filter(Boolean);
  }

  /** last selection the editor asked for: re-resolved after rebuilds (new nodes may not exist yet) */
  private wantSel: string[] = [];
  private loadGen = 0;

  setSelection(keys: string[]) {
    this.wantSel = [...keys];
    this.selection = keys.map((k) => this.objOf(k)).filter((o): o is Object3D => !!o);
    this.selBoxes.set(this.selection);
    if (this.camHelper) {
      this.helperScene.remove(this.camHelper);
      this.camHelper.dispose();
      this.camHelper = null;
    }
    const cam = this.selection.find((o: any) => o.isCamera) as Camera | undefined;
    if (cam && cam !== this.gameCameraGetter()) {
      this.camHelper = cameraHelperFor(cam);
      this.helperScene.add(this.camHelper);
    } else if (cam) {
      this.camHelper = cameraHelperFor(cam);
      this.helperScene.add(this.camHelper);
    }
    this.updateColliderHandles();
    this.refreshGizmo();
  }

  setTool(tool: 'select' | 'move' | 'rotate' | 'scale') {
    this.tool = tool;
    this.applyTool();
  }

  setSpace(space: 'local' | 'world') {
    this.controls.setSpace(space);
  }

  setPivotMode(m: 'pivot' | 'center') {
    this.pivotMode = m;
    this.refreshGizmo();
  }

  setSnap(s: Partial<typeof this.snap>) {
    Object.assign(this.snap, s);
    this.applySnap();
  }

  private applySnap() {
    const on = this.snap.enabled !== this.ctrlHeld;
    this.controls.setTranslationSnap(on ? this.snap.translate : null);
    this.controls.setRotationSnap(on ? (this.snap.rotate * Math.PI) / 180 : null);
    this.controls.setScaleSnap(on ? this.snap.scale : null);
  }

  private applyTool() {
    const t = this.tool;
    const show = t !== 'select' && this.selection.length > 0 && this.inputActive && !this.colliderEdit;
    if (t !== 'select') this.controls.setMode(t === 'move' ? 'translate' : t);
    this.controls.enabled = show;
    this.controls.getHelper().visible = show;
    if (this.editorCam.mode2D) {
      this.controls.showZ = t === 'rotate';
      this.controls.showX = t !== 'rotate';
      this.controls.showY = t !== 'rotate';
    } else {
      this.controls.showX = this.controls.showY = this.controls.showZ = true;
    }
  }

  private get inputActive() {
    return this.mode === 'edit' ? this.view.view === 'scene' : this.detached;
  }

  private refreshGizmo() {
    if (this.dragStart) return;
    const sel = this.selection.filter((o) => o.parent);
    if (sel.length === 0) {
      this.controls.detach();
    } else {
      const first = sel[0];
      first.updateWorldMatrix(true, false);
      if (this.pivotMode === 'center' || sel.length > 1) this.proxy.position.copy(worldBounds(sel).getCenter(new Vector3()));
      else this.proxy.position.setFromMatrixPosition(first.matrixWorld);
      this.proxy.quaternion.copy(first.getWorldQuaternion(new Quaternion()));
      this.proxy.scale.set(1, 1, 1);
      this.proxy.updateMatrixWorld();
      if (this.controls.object !== this.proxy) this.controls.attach(this.proxy);
    }
    this.applyTool();
  }

  private beginDrag() {
    this.proxy.updateMatrixWorld();
    this.dragStart = {
      proxy: this.proxy.matrixWorld.clone(),
      items: this.selection.map((obj) => {
        obj.updateWorldMatrix(true, false);
        return { obj, world: obj.matrixWorld.clone(), before: readTransform(obj) };
      }),
    };
  }

  private duringDrag() {
    if (!this.dragStart) return;
    this.proxy.updateMatrixWorld();
    const delta = new Matrix4().multiplyMatrices(this.proxy.matrixWorld, this.dragStart.proxy.clone().invert());
    const out: { key: string; jamId?: string; trs: Trs }[] = [];
    for (const it of this.dragStart.items) {
      const world = new Matrix4().multiplyMatrices(delta, it.world);
      const parentInv = it.obj.parent ? it.obj.parent.matrixWorld.clone().invert() : new Matrix4();
      new Matrix4().multiplyMatrices(parentInv, world).decompose(it.obj.position, it.obj.quaternion, it.obj.scale);
      if (this.editorCam.mode2D) it.obj.position.z = it.before.position[2];
      it.obj.updateMatrixWorld(true);
      out.push({ key: this.keyOf(it.obj), jamId: it.obj.userData.jamId, trs: readTransform(it.obj) });
    }
    this.emit('transforming', out);
  }

  private endDrag() {
    if (!this.dragStart) return;
    const items = this.dragStart.items.map((it) => ({ key: this.keyOf(it.obj), jamId: it.obj.userData.jamId, before: it.before, after: readTransform(it.obj) }));
    this.dragStart = null;
    this.refreshGizmo();
    // always emitted (even if the object ended where it started) so the editor can close the drag
    this.emit('transformed', items);
  }

  // ------------------------------------------------------------ view

  setViewOptions(v: Partial<ViewOptions>) {
    Object.assign(this.view, v);
    this.grid.visible = this.view.grid;
    if (this.game) this.game.renderCamera = this.mode === 'edit' && this.view.view === 'scene' ? this.editorCam.camera : this.detached ? this.editorCam.camera : null;
    this.editorCam.enabled = this.inputActive;
    this.applyBypass();
    this.refreshGizmo();
  }

  setGameAspect(a: number) {
    this.gameAspect = a;
  }

  set2D(on: boolean) {
    this.editorCam.set2D(on);
    (this.grid.material as any).uniforms.uPlane.value = on ? 1 : 0;
    this.setViewOptions({});
  }

  setProjection(ortho: boolean) {
    this.editorCam.orthographic = ortho;
    this.editorCam.update();
    this.setViewOptions({});
  }

  setView(axis: string) {
    this.editorCam.setView(axis);
  }

  getEditorCamera() {
    return plain(this.editorCam.getState());
  }

  setEditorCamera(s: any) {
    this.editorCam.setState(structuredClone(s));
    this.setViewOptions({});
  }

  focus(keys?: string[]) {
    const objs = keys ? keys.map((k) => this.objOf(k)).filter((o): o is Object3D => !!o) : this.selection;
    if (objs.length) this.editorCam.focus(worldBounds(objs));
  }

  /** play mode: fly the editor camera around the running game */
  setDetached(on: boolean) {
    if (this.mode !== 'play') return;
    this.detached = on;
    if (on) {
      const cam = this.gameCameraGetter();
      cam.updateMatrixWorld();
      this.editorCam.matchPose(new Vector3().setFromMatrixPosition(cam.matrixWorld), cam.getWorldQuaternion(new Quaternion()));
    }
    this.setViewOptions({});
  }

  /** coalesce camera changes to one event per animation frame (the axis gizmo follows smoothly, and the final pose is never dropped) */
  private camEmitQueued = false;
  /** set by the edit viewport (render on demand) */
  onFrameNeeded?: () => void;
  private emitCameraThrottled() {
    if (this.camEmitQueued) return;
    this.camEmitQueued = true;
    requestAnimationFrame(() => {
      this.camEmitQueued = false;
      this.emitCamera();
    });
  }
  private emitCamera() {
    const q = this.editorCam.camera.quaternion;
    this.emit('camera', { quat: [q.x, q.y, q.z, q.w], ortho: this.editorCam.orthographic, mode2D: this.editorCam.mode2D, speed: this.editorCam.flySpeed });
  }

  // ------------------------------------------------------------ tools that compute values

  /** local TRS that puts the node exactly at the scene-view camera pose */
  alignNodeToView(key: string): Trs | null {
    const obj = this.objOf(key);
    if (!obj) return null;
    const cam = this.editorCam.camera;
    cam.updateMatrixWorld();
    const parentInv = obj.parent ? obj.parent.matrixWorld.clone().invert() : new Matrix4();
    const tmp = new Object3D();
    new Matrix4().multiplyMatrices(parentInv, cam.matrixWorld).decompose(tmp.position, tmp.quaternion, tmp.scale);
    tmp.scale.copy(obj.scale);
    tmp.rotation.setFromQuaternion(tmp.quaternion);
    return readTransform(tmp);
  }

  alignViewToNode(key: string) {
    const obj = this.objOf(key);
    if (!obj) return;
    obj.updateMatrixWorld(true);
    this.editorCam.matchPose(new Vector3().setFromMatrixPosition(obj.matrixWorld), obj.getWorldQuaternion(new Quaternion()));
  }

  /** drop the objects onto whatever is below them (or y = 0) */
  dropToGround(keys: string[]): { key: string; position: [number, number, number] }[] {
    const out: { key: string; position: [number, number, number] }[] = [];
    const ray = new Raycaster();
    for (const key of keys) {
      const obj = this.objOf(key);
      if (!obj) continue;
      const b = worldBounds([obj]);
      const c = b.getCenter(new Vector3());
      const own = new Set<Object3D>();
      obj.traverse((o) => own.add(o));
      ray.set(new Vector3(c.x, b.min.y + 0.001, c.z), new Vector3(0, -1, 0));
      const hit = ray.intersectObjects(this.pickables(), true).find((h) => !own.has(h.object));
      const groundY = hit ? hit.point.y : 0;
      const dy = groundY - b.min.y;
      const world = new Vector3().setFromMatrixPosition(obj.matrixWorld);
      world.y += dy;
      const local = obj.parent ? obj.parent.worldToLocal(world.clone()) : world;
      const r = (v: number) => Math.round(v * 10000) / 10000;
      out.push({ key, position: [r(local.x), r(local.y), r(local.z)] });
    }
    return out;
  }

  /** collider sizes that wrap the node's meshes */
  computeColliderFit(key: string) {
    const obj = this.objOf(key);
    if (!obj) return null;
    const b = localMeshBounds(obj);
    if (b.isEmpty()) b.setFromCenterAndSize(new Vector3(), new Vector3(1, 1, 1));
    const c = b.getCenter(new Vector3());
    const s = b.getSize(new Vector3());
    const r = (v: number) => Math.round(v * 1000) / 1000;
    const center: [number, number, number] = [r(c.x), r(c.y), r(c.z)];
    const ax = s.x >= s.y && s.x >= s.z ? 'x' : s.z > s.y ? 'z' : 'y';
    const others = ax === 'x' ? [s.y, s.z] : ax === 'y' ? [s.x, s.z] : [s.x, s.y];
    const capR = r(Math.max(...others) / 2);
    const shape = obj.userData.jamType === 'primitive' ? this.game?.findNodeData(obj.userData.jamId)?.props?.shape : null;
    const elongated = s[ax] > Math.max(...others) * 1.6;
    const suggested = shape === 'sphere' ? 'SphereCollider' : shape === 'capsule' || shape === 'cylinder' || elongated ? 'CapsuleCollider' : 'BoxCollider';
    return {
      suggested,
      BoxCollider: { center, size: [r(s.x), r(s.y), r(s.z)] },
      SphereCollider: { center, radius: r(Math.max(s.x, s.y, s.z) / 2) },
      CapsuleCollider: { center, radius: capR, height: r(Math.max(s[ax], capR * 2)), axis: ax },
    };
  }

  /** run an inspector button (prop.button) on a component instance; returns updated prop values */
  invokeAction(key: string, compIndex: number, action: string): Record<string, unknown> | null {
    const obj = this.objOf(key);
    const comp = obj && this.game?.componentsOf(obj).find((c) => c.dataIndex === compIndex);
    if (!comp) return null;
    const fn = (comp as any)[action];
    if (typeof fn !== 'function') return null;
    fn.call(comp);
    return this.componentValues(comp);
  }

  private componentValues(comp: Component) {
    const schema = (comp.constructor as any).props ?? {};
    const vals: Record<string, unknown> = {};
    for (const [k, d] of Object.entries<any>(schema)) if (d.kind !== 'button' && d.kind !== 'group') vals[k] = (comp as any)[k];
    return plain(vals);
  }

  setColliderEdit(on: boolean) {
    this.colliderEdit = on;
    this.updateColliderHandles();
    this.applyTool();
  }

  private updateColliderHandles() {
    if (!this.colliderEdit || !this.game || this.selection.length !== 1) return this.colHandles.setTarget(null);
    const c = this.game.componentsOf(this.selection[0]).find((x) => x instanceof Collider) as Collider | undefined;
    this.colHandles.setTarget(c ?? null);
  }

  // ------------------------------------------------------------ play mode: live scene

  liveTree() {
    const visit = (o: Object3D, depth: number): any => {
      const kids = depth > 24 ? [] : o.children.filter((c) => !c.userData[HELPER_LAYER_FLAG]).slice(0, 400);
      const comps = this.game ? this.game.componentsOf(o).map((c) => c.type) : [];
      return {
        key: o.uuid,
        name: o.name || `(${o.type})`,
        type: o.type,
        jamId: o.userData.jamId ?? null,
        jamType: o.userData.jamType ?? null,
        visible: o.visible,
        comps,
        children: kids.map((c) => visit(c, depth + 1)),
      };
    };
    return plain(this.scene.children.filter((c) => !c.userData[HELPER_LAYER_FLAG] && !c.userData.jamInternal).map((c) => visit(c, 0)));
  }

  inspect(key: string) {
    const o: any = this.objOf(key);
    if (!o) return null;
    const out: any = {
      key,
      name: o.name,
      type: o.type,
      jamId: o.userData.jamId ?? null,
      path: objectPath(o, this.scene),
      visible: o.visible,
      transform: readTransform(o),
      components: this.game
        ? this.game.componentsOf(o).map((c) => ({ type: c.type, enabled: c.enabled, dataIndex: c.dataIndex, values: this.componentValues(c) }))
        : [],
    };
    if (o.isCamera) {
      out.camera = o.isPerspectiveCamera
        ? { projection: 'perspective', fov: o.fov, near: o.near, far: o.far, zoom: o.zoom }
        : { projection: 'orthographic', orthoSize: o.userData.orthoSize ?? (o.top - o.bottom) / 2, near: o.near, far: o.far, zoom: o.zoom };
    }
    if (o.isLight) out.light = { color: '#' + o.color.getHexString(), intensity: o.intensity };
    return plain(out);
  }

  setLive(key: string, field: string, value: any) {
    const o: any = this.objOf(key);
    if (!o) return;
    value = structuredClone(value);
    if (field === 'position' || field === 'rotation' || field === 'scale') {
      applyTransform(o, { ...readTransform(o), [field]: value });
      this.refreshGizmo();
    } else if (field === 'visible') o.visible = !!value;
    else if (field === 'name') o.name = value;
    else if (field.startsWith('comp.')) {
      const [, idx, prop] = field.split('.');
      const comp = this.game?.componentsOf(o)[Number(idx)];
      if (!comp) return;
      if (prop === 'enabled') comp.setEnabled(!!value);
      else {
        (comp as any)[prop] = value;
        comp.onValidate();
      }
    } else if (field.startsWith('camera.')) {
      const p = field.slice(7);
      if (p === 'orthoSize') o.userData.orthoSize = value;
      else o[p] = value;
      const s = this.renderer.getSize(new Vector2());
      updateCameraAspect(o, s.x / s.y);
    } else if (field.startsWith('light.')) {
      const p = field.slice(6);
      if (p === 'color') o.color.set(value);
      else o[p] = value;
    }
  }

  // tunables
  getTunables() {
    return plain(listTunables().map((g) => ({ name: g.name, schema: serializeSchema(g.schema), values: g.values })));
  }
  setTunable(group: string, key: string, value: unknown) {
    setTunable(group, key, structuredClone(value));
  }
  exportTunables(all = false) {
    return plain(exportTunables(all));
  }

  // time control
  setPaused(p: boolean) {
    if (this.game) this.game.paused = p;
  }
  step() {
    this.game?.step();
  }
  setTimeScale(s: number) {
    if (this.game) this.game.timeScale = s;
  }

  // ------------------------------------------------------------ capture & stats

  /** Stats panel open: per-component-type timing on */
  setProfiling(on: boolean) {
    if (this.game) this.game.profiling = on;
  }

  getStats() {
    const i = this.renderer.info;
    const g = this.game;
    let objects = 0, meshes = 0, lights = 0, shadowLights = 0;
    this.scene.traverse((o: any) => {
      if (o.userData[HELPER_LAYER_FLAG]) return;
      objects++;
      if (o.isMesh || o.isSkinnedMesh) meshes++;
      if (o.isLight) { lights++; if (o.castShadow) shadowLights++; }
    });
    let components = 0;
    if (g) for (const list of (g as any).components.values()) components += list.length;
    const p = this.pipeline?.prof;
    return {
      fps: this.fps,
      frameMs: this.frameMs,
      history: [...this.frameHist],
      cpu: g ? {
        total: g.prof.cpu,
        scripts: g.prof.scripts,
        physics: g.prof.physics,
        anim: g.prof.anim,
        render: g.prof.render,
        helpers: this.helperMs,
      } : null,
      render: p ? { scene: p.scene, normal: p.normal, post: p.post } : null,
      calls: g ? g.prof.calls : i.render.calls,
      triangles: g ? g.prof.triangles : i.render.triangles,
      geometries: i.memory.geometries,
      textures: i.memory.textures,
      programs: i.programs?.length ?? 0,
      counts: { objects, meshes, lights, shadowLights, components, colliders: g?.physics.colliders.size ?? 0, pairs: g?.physics.pairCount ?? 0 },
      byType: g && g.profiling ? [...g.prof.byType].map(([type, e]) => ({ type, ms: e.ms, count: e.count })).sort((a, b) => b.ms - a.ms).slice(0, 8) : [],
      heapMB: (performance as any).memory ? Math.round((performance as any).memory.usedJSHeapSize / 1048576) : null,
    };
  }

  /** render the game camera at a given size and return a PNG data URL */
  screenshot(opts: { width: number; height: number; view?: 'game' | 'scene' }): string {
    const r = this.renderer;
    const prevSize = r.getSize(new Vector2());
    const prevPR = r.getPixelRatio();
    const cam = opts.view === 'scene' ? this.editorCam.camera : this.gameCameraGetter();
    const prevOverride = this.game?.renderCamera ?? null;
    if (this.game) this.game.renderCamera = cam;
    this.inHelperDraw = true;
    r.setPixelRatio(1);
    r.setSize(opts.width, opts.height, false);
    updateCameraAspect(cam, opts.width / opts.height);
    if (this.pipeline) {
      const prevBypass = this.pipeline.bypass;
      this.pipeline.bypass = this.userBypass || (opts.view === 'scene' && !this.view.pipelineInScene);
      this.pipeline.render(0, cam);
      this.pipeline.bypass = prevBypass;
    } else r.render(this.scene, cam);
    const url = r.domElement.toDataURL('image/png');
    r.setPixelRatio(prevPR);
    r.setSize(prevSize.x, prevSize.y, false);
    updateCameraAspect(cam, prevSize.x / prevSize.y);
    if (this.game) this.game.renderCamera = prevOverride;
    this.inHelperDraw = false;
    return url;
  }

  // ------------------------------------------------------------ internals

  private pickables(): Object3D[] {
    return this.scene.children.filter((c) => !c.userData[HELPER_LAYER_FLAG]);
  }

  private rebuildIcons() {
    for (const icon of this.icons.values()) {
      this.helperScene.remove(icon);
      disposeHelper(icon);
    }
    this.icons.clear();
    this.scene.traverse((o: any) => {
      if (o.userData[HELPER_LAYER_FLAG]) return;
      let icon: Object3D | null = null;
      const jt = o.userData.jamType;
      if (jt === 'marker') {
        const p = resolveProps(NODE_SCHEMAS.marker, this.game?.findNodeData(o.userData.jamId)?.props) as any;
        icon = createMarkerMesh(p.shape, p.color, p.size);
      } else if (o.isLight && (jt || this.mode === 'play')) icon = createIcon('light');
      else if (o.isCamera && (jt || this.mode === 'play')) icon = createIcon('camera', '#8fd3ff');
      else if (jt === 'empty' || jt === 'prefab' && !o.children.length) icon = createIcon('empty', '#c0c6d4');
      if (icon) {
        icon.userData.pickTarget = o;
        this.icons.set(o, icon);
        this.helperScene.add(icon);
      }
    });
  }

  private loop() {
    let last = performance.now();
    const tick = () => {
      requestAnimationFrame(tick);
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      this.frames++;
      const ft = now - this.lastFrame;
      this.lastFrame = now;
      this.frameMs += (ft - this.frameMs) * 0.1;
      this.frameHist.push(Math.round(ft * 10) / 10);
      if (this.frameHist.length > 120) this.frameHist.shift();
      if (now - this.fpsTime > 500) {
        this.fps = Math.round((this.frames * 1000) / (now - this.fpsTime));
        this.frames = 0;
        this.fpsTime = now;
      }
      const canvas = this.renderer.domElement;
      const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
      if (Math.abs(aspect - (this.editorCam.persp.aspect || 0)) > 1e-4) this.editorCam.setAspect(aspect);
      this.editorCam.tick(dt);
      // follow selected objects that move on their own (play mode / animations)
      if (!this.dragStart && this.selection.length) this.refreshGizmoPosition();
      if (!this.game && this.mode === 'play') {
        // compat: no game loop hook, make sure helpers are drawn
      }
    };
    requestAnimationFrame(tick);
  }

  private refreshGizmoPosition() {
    const sel = this.selection;
    const first = sel[0];
    if (!first.parent) return;
    first.updateWorldMatrix(true, false);
    if (this.pivotMode === 'center' || sel.length > 1) this.proxy.position.copy(worldBounds(sel).getCenter(new Vector3()));
    else this.proxy.position.setFromMatrixPosition(first.matrixWorld);
    this.proxy.quaternion.copy(first.getWorldQuaternion(new Quaternion()));
    this.proxy.updateMatrixWorld();
  }

  /** draw helpers after the frame, and substitute the camera when detached (compat) */
  private patchRenderer() {
    const r = this.renderer as any;
    const orig = r.render.bind(r);
    r.render = (scene: Object3D, camera: Camera) => {
      if (!this.inHelperDraw && this.detached && !this.game && scene === this.scene) camera = this.editorCam.camera;
      orig(scene, camera);
      if (!this.inHelperDraw && r.getRenderTarget() === null && !this.helpersQueued) {
        this.helpersQueued = true;
        queueMicrotask(() => {
          this.helpersQueued = false;
          this.drawHelpers(orig);
        });
      }
    };
  }

  private frameHist: number[] = [];
  private frameMs = 16.7;
  private lastFrame = performance.now();
  private helperMs = 0;

  private drawHelpers(render: (s: Object3D, c: Camera) => void) {
    const t = performance.now();
    this.drawHelpersInner(render);
    this.helperMs += (performance.now() - t - this.helperMs) * 0.1;
  }

  private drawHelpersInner(render: (s: Object3D, c: Camera) => void) {
    const sceneViewNow = this.mode === 'edit' ? this.view.view === 'scene' : this.detached;
    const showHelpers = sceneViewNow || !!this.view.gameColliders;
    if (!showHelpers && !(this.mode === 'edit' && this.view.pip)) return;
    const r = this.renderer;
    const cam = this.mode === 'edit' ? (this.view.view === 'scene' ? this.editorCam.camera : this.gameCameraGetter()) : this.detached ? this.editorCam.camera : this.gameCameraGetter();
    this.inHelperDraw = true;
    const autoClear = r.autoClear;
    const size = r.getSize(new Vector2());
    r.autoClear = false;
    r.setRenderTarget(null);
    r.setViewport(0, 0, size.x, size.y);
    r.setScissorTest(false);

    const sceneView = this.mode === 'edit' ? this.view.view === 'scene' : this.detached;
    // update helper state
    this.selBoxes.update();
    for (const [o, icon] of this.icons) {
      o.updateWorldMatrix(true, false);
      icon.position.setFromMatrixPosition(o.matrixWorld);
      if (!(icon as any).isSprite) icon.quaternion.copy(o.getWorldQuaternion(new Quaternion()));
      icon.visible = sceneView && this.view.helpers;
    }
    if (this.game) this.colGizmos.sync(this.game, sceneView ? this.view.colliders : !!this.view.gameColliders);
    this.colHandles.update(cam);
    this.camHelper?.update();
    this.grid.visible = sceneView && this.view.grid;
    // fade radius grows with the camera's height above the grid plane so zooming out keeps a grid
    const gu = (this.grid.material as any).uniforms;
    const h = Math.abs(gu.uPlane.value === 0 ? cam.position.y : cam.position.z);
    gu.uFade.value = Math.max(60, h * 4);
    this.selBoxes.group.visible = sceneView;
    this.controls.getHelper().visible = sceneView && this.controls.enabled;
    if (this.camHelper) this.camHelper.visible = sceneView;

    if (showHelpers) render(this.helperScene, cam);

    // camera preview (PiP) for a selected camera node in scene view
    const selCam = this.selection.find((o: any) => o.isCamera) as Camera | undefined;
    if (selCam && this.mode === 'edit' && this.view.view === 'scene' && this.view.pip) {
      const w = Math.round(size.x * 0.28);
      const h = Math.round(w / this.gameAspect);
      const x = size.x - w - 10;
      const y = 10;
      r.setScissorTest(true);
      r.setScissor(x - 2, y - 2, w + 4, h + 4);
      r.setViewport(x - 2, y - 2, w + 4, h + 4);
      r.setClearColor(0xffb547, 1);
      r.clear();
      r.setScissor(x, y, w, h);
      r.setViewport(x, y, w, h);
      r.setClearColor(0x000000, 1);
      r.clear();
      const prevAspect = (selCam as any).aspect;
      updateCameraAspect(selCam, this.gameAspect);
      const bg = this.scene.background;
      render(this.scene, selCam);
      (this.scene as any).background = bg;
      if (prevAspect) updateCameraAspect(selCam, size.x / size.y);
      r.setScissorTest(false);
      r.setViewport(0, 0, size.x, size.y);
      r.setClearColor(0x000000, 0);
    }
    r.autoClear = autoClear;
    this.inHelperDraw = false;
  }

  private installInput(canvas: HTMLCanvasElement) {
    let down: { x: number; y: number; button: number; shift: boolean; ctrl: boolean } | null = null;
    let handleDrag: { handle: any; axis: Vector3; origin: Vector3; startVal: any; startT: number } | null = null;
    const ray = new Raycaster();
    const ndc = (e: PointerEvent | MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      return new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    };

    // Ctrl (snap invert) is read from pointer events too: the iframe often has no keyboard focus
    // when the user holds Ctrl and starts dragging the gizmo.
    const syncCtrl = (e: PointerEvent) => {
      const held = e.ctrlKey || e.metaKey;
      if (held !== this.ctrlHeld) {
        this.ctrlHeld = held;
        this.applySnap();
      }
    };
    canvas.addEventListener('pointerdown', syncCtrl, true);
    canvas.addEventListener('pointermove', syncCtrl, true);
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.inputActive) return;
      if (e.button === 0 && !e.altKey) {
        // collider handle?
        if (this.colliderEdit && this.colHandles.target) {
          ray.setFromCamera(ndc(e), this.editorCam.camera);
          const hit = ray.intersectObjects(this.colHandles.meshes, false)[0];
          if (hit) {
            const c = this.colHandles.target;
            const { id, dir } = hit.object.userData.handle;
            const m = c.object.matrixWorld;
            const origin = this.colHandles.handleLocal(id, dir).applyMatrix4(m);
            const axis = new Vector3(...(dir as [number, number, number])).transformDirection(m);
            handleDrag = { handle: hit.object.userData.handle, axis, origin, startVal: structuredClone({ center: c.center, size: (c as any).size, radius: (c as any).radius, height: (c as any).height }), startT: 0 };
            handleDrag.startT = this.axisParam(ray, origin, axis);
            this.editorCam.enabled = false;
            canvas.setPointerCapture(e.pointerId);
            return;
          }
        }
        if ((this.controls as any).axis) return; // hovering the gizmo
        down = { x: e.clientX, y: e.clientY, button: 0, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (handleDrag && this.colHandles.target) {
        const c = this.colHandles.target as any;
        ray.setFromCamera(ndc(e), this.editorCam.camera);
        const scaleAlong = handleDrag.axis.length() || 1;
        const t = this.axisParam(ray, handleDrag.origin, handleDrag.axis.clone().normalize());
        // world delta -> local delta along the axis
        const sx = new Vector3().setFromMatrixScale(c.object.matrixWorld);
        const { id, dir } = handleDrag.handle;
        const axisIdx = dir[0] ? 0 : dir[1] ? 1 : 2;
        const localDelta = (t - handleDrag.startT) / ([sx.x, sx.y, sx.z][axisIdx] || 1);
        void scaleAlong;
        const sv = handleDrag.startVal;
        const r = (v: number) => Math.round(v * 1000) / 1000;
        if (c.shape === 'box') {
          const sign = dir[axisIdx];
          const size = sv.size.slice();
          const center = sv.center.slice();
          size[axisIdx] = Math.max(0.01, sv.size[axisIdx] + localDelta);
          center[axisIdx] = sv.center[axisIdx] + ((size[axisIdx] - sv.size[axisIdx]) / 2) * sign;
          c.size = size.map(r);
          c.center = center.map(r);
        } else if (id === 'r') {
          c.radius = r(Math.max(0.01, sv.radius + localDelta));
        } else {
          c.height = r(Math.max(c.radius * 2, sv.height + localDelta * 2));
        }
        this.emit('colliderEditing', { key: this.keyOf(c.object), compIndex: c.dataIndex });
        return;
      }
      if (down && this.editorCam.mode2D && down.button === 0) {
        const dx = e.clientX - down.x, dy = e.clientY - down.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) this.drawRect(down.x, down.y, e.clientX, e.clientY);
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (handleDrag && this.colHandles.target) {
        const c = this.colHandles.target as any;
        handleDrag = null;
        this.editorCam.enabled = this.inputActive;
        this.emit('colliderEdited', { key: this.keyOf(c.object), compIndex: c.dataIndex, values: this.componentValues(c) });
        return;
      }
      if (!down) return;
      const moved = Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y);
      const additive = down.shift || down.ctrl;
      if (this.rectEl) {
        const keys = this.rectSelect(down.x, down.y, e.clientX, e.clientY);
        this.rectEl.remove();
        this.rectEl = null;
        this.emit('select', { keys, additive });
      } else if (moved < 5) {
        const key = this.pick(ndc(e));
        this.emit('select', { keys: key ? [key] : [], additive });
      }
      down = null;
    });

    canvas.addEventListener('dblclick', () => {
      if (this.inputActive && this.selection.length) this.focus();
    });

    const keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Meta') {
        const held = e.type === 'keydown';
        if (held !== this.ctrlHeld) {
          this.ctrlHeld = held;
          this.applySnap();
        }
      }
      if (e.type !== 'keydown') return;
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (this.editorCam.flying && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE'].includes(e.code)) return;
      if (this.mode === 'play' && !this.detached && !(e.ctrlKey || e.metaKey) && !/^F\d+$/.test(e.key)) return;
      const handled = this.emit('key', { key: e.key, code: e.code, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey });
      if (handled) e.preventDefault();
    };
    window.addEventListener('keydown', keyHandler, true);
    window.addEventListener('keyup', keyHandler, true);
    window.addEventListener('blur', () => {
      this.ctrlHeld = false;
      this.applySnap();
    });
  }

  /** parameter t of the closest point on line (origin + t*axis) to the ray */
  private axisParam(ray: Raycaster, origin: Vector3, axis: Vector3) {
    const a = axis.clone().normalize();
    const d = ray.ray.direction;
    const w0 = new Vector3().subVectors(origin, ray.ray.origin);
    const b = a.dot(d), dd = a.dot(w0), e = d.dot(w0);
    const denom = 1 - b * b;
    if (Math.abs(denom) < 1e-6) return 0;
    return (b * e - dd) / denom;
  }

  private pick(p: Vector2): string | null {
    const ray = new Raycaster();
    ray.setFromCamera(p, this.editorCam.camera);
    (ray as any).camera = this.editorCam.camera;
    const iconHits = ray.intersectObjects([...this.icons.values()], true);
    const sceneHits = ray.intersectObjects(this.pickables(), true).filter((h) => {
      for (let o: Object3D | null = h.object; o; o = o.parent) if (!o.visible) return false;
      return true;
    });
    const hits = [...iconHits, ...sceneHits].sort((a, b) => a.distance - b.distance);
    for (const h of hits) {
      let target: Object3D | null = (h.object.userData.pickTarget as Object3D) ?? null;
      if (!target) for (let o: Object3D | null = h.object; o && !target; o = o.parent) if (o.userData.pickTarget) target = o.userData.pickTarget;
      const obj = target ?? h.object;
      const key = this.resolvePickKey(obj);
      if (key && !this.locked.has(key)) return key;
    }
    return null;
  }

  private resolvePickKey(hit: Object3D): string | null {
    if (this.mode === 'edit') {
      let nearest: Object3D | null = null;
      let prefabRoot: Object3D | null = null;
      for (let o: Object3D | null = hit; o && o !== this.scene; o = o.parent) {
        if (!nearest && o.userData.jamId && !o.userData.jamPrefabInner) nearest = o;
        if (o.userData.jamType === 'prefab' && !o.userData.jamPrefabInner) prefabRoot = o;
      }
      const t = prefabRoot ?? nearest;
      return t ? t.userData.jamId : null;
    }
    // play/compat: nearest scene node, else top-level object; clicking the selected object again drills down
    let nearest: Object3D | null = null;
    let top: Object3D = hit;
    for (let o: Object3D | null = hit; o && o !== this.scene; o = o.parent) {
      if (!nearest && o.userData.jamId) nearest = o;
      top = o;
    }
    const candidate = nearest ?? top;
    if (this.selection.length === 1 && this.selection[0] === candidate && hit !== candidate) return hit.uuid;
    return candidate.uuid;
  }

  private drawRect(x0: number, y0: number, x1: number, y1: number) {
    if (!this.rectEl) {
      this.rectEl = document.createElement('div');
      Object.assign(this.rectEl.style, { position: 'fixed', border: '1px solid #699ce8', background: 'rgba(105,156,232,0.15)', pointerEvents: 'none', zIndex: '10' });
      document.body.appendChild(this.rectEl);
    }
    Object.assign(this.rectEl.style, { left: Math.min(x0, x1) + 'px', top: Math.min(y0, y1) + 'px', width: Math.abs(x1 - x0) + 'px', height: Math.abs(y1 - y0) + 'px' });
  }

  private rectSelect(x0: number, y0: number, x1: number, y1: number): string[] {
    const r = this.renderer.domElement.getBoundingClientRect();
    const minX = Math.min(x0, x1), maxX = Math.max(x0, x1), minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
    const keys: string[] = [];
    const cam = this.editorCam.camera;
    const check = (o: Object3D) => {
      const p = new Vector3().setFromMatrixPosition(o.matrixWorld).project(cam);
      const sx = r.left + ((p.x + 1) / 2) * r.width;
      const sy = r.top + ((1 - p.y) / 2) * r.height;
      return sx >= minX && sx <= maxX && sy >= minY && sy <= maxY;
    };
    if (this.mode === 'edit') {
      for (const [id, o] of this.game?.nodes ?? []) if (!o.userData.jamPrefabInner && !this.locked.has(id) && check(o)) keys.push(id);
    } else {
      for (const o of this.pickables()) if (check(o)) keys.push(o.uuid);
    }
    return keys;
  }

  private installConsole() {
    const fmt = (a: unknown) => {
      if (a instanceof Error) return `${a.name}: ${a.message}${a.stack ? '\n' + a.stack.split('\n').slice(1, 4).join('\n') : ''}`;
      if (typeof a === 'object' && a !== null) {
        try {
          return JSON.stringify(a, (_k, v) => (v && typeof v === 'object' && (v.isObject3D || v.isMaterial || v.isTexture) ? `[${v.type ?? 'three'}]` : v)).slice(0, 2000);
        } catch {
          return String(a);
        }
      }
      return String(a);
    };
    for (const level of ['log', 'info', 'warn', 'error'] as const) {
      const orig = console[level].bind(console);
      console[level] = (...args: unknown[]) => {
        orig(...args);
        this.emit('log', { level, text: args.map(fmt).join(' ') });
      };
    }
    window.addEventListener('error', (e) => this.emit('log', { level: 'error', text: `${e.message} (${e.filename?.split('/').pop()}:${e.lineno})` }));
    window.addEventListener('unhandledrejection', (e) => this.emit('log', { level: 'error', text: 'Unhandled rejection: ' + fmt(e.reason) }));
  }

  private installDrop(canvas: HTMLCanvasElement) {
    canvas.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes('application/x-jam-asset')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    });
    canvas.addEventListener('drop', (e) => {
      const raw = e.dataTransfer?.getData('application/x-jam-asset');
      if (!raw) return;
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      const p = new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      const ray = new Raycaster();
      ray.setFromCamera(p, this.editorCam.camera);
      const hit = ray.intersectObjects(this.pickables(), true)[0];
      let point = hit?.point;
      if (!point) {
        const plane = this.editorCam.mode2D ? new Plane(new Vector3(0, 0, 1), 0) : new Plane(new Vector3(0, 1, 0), 0);
        point = ray.ray.intersectPlane(plane, new Vector3()) ?? this.editorCam.pivot.clone();
      }
      const rr = (v: number) => Math.round(v * 100) / 100;
      this.emit('drop', { asset: JSON.parse(raw), point: [rr(point.x), rr(point.y), rr(point.z)] });
    });
  }
}

// ---------------------------------------------------------------- connect to editor

function editorHost(): any {
  try {
    if (window.parent !== window) return (window.parent as any).__JAM_EDITOR__ ?? null;
  } catch {}
  return null;
}

function forwardHmr(bridge: Bridge) {
  const hot = (import.meta as any).hot;
  hot?.on('jam:fs', (d: any) => (bridge as any).emit('fs', d));
}

let current: Bridge | null = null;

/** edit-mode viewport page (/__jam/viewport) */
export async function startViewport(root: HTMLElement) {
  const game = new Game({ container: root, play: false, pipeline: getProjectData().pipeline });
  game.renderOnDemand = true;
  game.start();
  const bridge = new Bridge('edit', { renderer: game.renderer, scene: game.scene, camera: () => game.camera, game });
  invalidateOnChange(bridge, game);
  bridge.setViewOptions({ view: 'scene' });
  current = bridge;
  (window as any).__JAM_BRIDGE__ = bridge;
  forwardHmr(bridge);
  editorHost()?.connect(bridge, 'edit');
  return bridge;
}

/**
 * The edit viewport renders on demand. Every bridge API call (the editor's only way to change
 * things), every input event on the canvas and every editor-camera / gizmo change requests a frame;
 * async API calls request another one when they settle (models finish loading, etc.).
 */
function invalidateOnChange(bridge: Bridge, game: Game) {
  const inv = () => game.invalidate();
  const b = bridge as any;
  for (const k of Object.getOwnPropertyNames(Object.getPrototypeOf(bridge))) {
    if (k === 'constructor' || typeof b[k] !== 'function') continue;
    const f = b[k].bind(bridge);
    b[k] = (...args: unknown[]) => {
      const r = f(...args);
      inv();
      if (r && typeof r.then === 'function') r.then(inv, inv);
      return r;
    };
  }
  const canvas = game.renderer.domElement;
  for (const ev of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown', 'keyup', 'dragover', 'drop']) canvas.addEventListener(ev, inv, { passive: true });
  window.addEventListener('keydown', inv);
  window.addEventListener('keyup', inv);
  window.addEventListener('resize', inv);
  b.onFrameNeeded = inv;
}

/** auto: inside the real game page opened by the editor (play / compat mode) */
function autoPlayBridge() {
  if (location.pathname.startsWith('/__jam/')) return;
  const host = editorHost();
  if (!host) return;
  const h = hookState();
  const connect = (opts: { renderer: WebGLRenderer; scene: Scene; camera: () => Camera; game?: Game; pipeline?: RenderPipeline | null }) => {
    if (current) return;
    const bridge = new Bridge('play', opts);
    current = bridge;
    (window as any).__JAM_BRIDGE__ = bridge;
    forwardHmr(bridge);
    host.connect(bridge, opts.game ? 'play' : 'compat');
  };
  const fromGame = (g: Game) => connect({ renderer: g.renderer, scene: g.scene, camera: () => g.camera, game: g });
  const fromAttach = (a: any) => connect({ renderer: a.renderer, scene: a.scene, camera: () => a.camera, pipeline: a.pipeline ?? (h as any).pipelines?.[0] ?? null });
  if (h.games[0]) fromGame(h.games[0]);
  else if (h.attached[0]) fromAttach(h.attached[0]);
  else {
    onHook('game', fromGame);
    onHook('attach', fromAttach);
  }
}

autoPlayBridge();

export type { Bridge };
export type BridgeAPI = Bridge;
void Box3;
