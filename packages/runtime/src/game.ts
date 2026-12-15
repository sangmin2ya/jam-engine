import {
  AmbientLight,
  AnimationMixer,
  Camera,
  Color,
  Fog,
  Object3D,
  OrthographicCamera,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
  type ToneMapping,
} from 'three';
import { Component, getComponentClass, type ComponentClass } from './component';
import { buildNode, applyTransform, disposeObject, type BuildContext } from './nodes';
import { PhysicsWorld } from './colliders';
import { RenderPipeline } from './pipeline/pipeline';
import { resolveProps } from './props';
import { findScene, getProjectData, onProjectData } from './project';
import { emitHook } from './hook';
import type { NodeData, PipelineData, PrefabData, SceneData, SceneSettings } from './types';

export interface GameOptions {
  /** scene name ("main"), path, or scene data */
  scene?: string | SceneData;
  /** element to append the canvas to (default document.body) */
  container?: HTMLElement;
  canvas?: HTMLCanvasElement;
  /** pipeline data (default: project data/pipeline.json) */
  pipeline?: PipelineData;
  /** run component update loop (false in editor edit mode) */
  play?: boolean;
  pixelRatio?: number;
  antialias?: boolean;
  /** keep the canvas contents after compositing (needed only for async canvas readback; default false) */
  preserveDrawingBuffer?: boolean;
  /** start the RAF loop automatically (default true) */
  autoStart?: boolean;
}

const TONE: Record<string, ToneMapping> = { none: 0, linear: 1, aces: 4, agx: 6, neutral: 7 } as any;

export class Game {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly physics = new PhysicsWorld();
  readonly pipeline: RenderPipeline;
  /** active rendering camera (scene's "main" tagged camera, else first camera) */
  camera: Camera;
  sceneData: SceneData = { version: 1, nodes: [] };
  /** id -> object for scene nodes */
  readonly nodes = new Map<string, Object3D>();
  timeScale = 1;
  paused = false;
  playing: boolean;
  time = 0;
  frame = 0;
  readonly mixers = new Set<AnimationMixer>();

  private components = new Map<Object3D, Component[]>();
  private pendingStart: Component[] = [];
  private lastTime = 0;
  private raf = 0;
  private ambient = new AmbientLight(0xffffff, 0);
  private disposers: (() => void)[] = [];
  /** extra per-frame callbacks (game code that doesn't need a component) */
  private updaters = new Set<(dt: number) => void>();
  /** override the camera used for rendering (editor camera) */
  renderCamera: Camera | null = null;
  /** step one frame while paused */
  private stepOnce = false;

  constructor(opts: GameOptions = {}) {
    this.playing = opts.play !== false;
    // preserveDrawingBuffer costs a copy per frame on tiled/mobile GPUs; editor screenshots render and
    // read back in the same task, so they don't need it
    this.renderer = new WebGLRenderer({ canvas: opts.canvas, antialias: opts.antialias ?? false, preserveDrawingBuffer: opts.preserveDrawingBuffer ?? false });
    // the pipeline renders several passes per frame: count draw calls for the whole frame (reset in tick)
    this.renderer.info.autoReset = false;
    this.renderer.setPixelRatio(opts.pixelRatio ?? Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    if (!opts.canvas) {
      const c = this.renderer.domElement;
      c.style.display = 'block';
      c.style.width = '100%';
      c.style.height = '100%';
      (opts.container ?? document.body).appendChild(c);
    }
    this.camera = new PerspectiveCamera(50, 1, 0.1, 200);
    this.camera.position.set(0, 5, 10);
    this.camera.lookAt(0, 0, 0);
    this.pipeline = new RenderPipeline(this.renderer, this.scene, this.camera);
    this.pipeline.setData(opts.pipeline ?? getProjectData().pipeline);
    this.scene.add(this.ambient);
    this.ambient.userData.jamInternal = true;

    const ro = new ResizeObserver(() => this.resize());
    ro.observe(this.renderer.domElement.parentElement ?? this.renderer.domElement);
    this.disposers.push(() => ro.disconnect());
    if (!opts.pipeline) {
      this.disposers.push(onProjectData((p) => this.pipeline.setData(p.pipeline)) as any);
    }
    this.resize();
    emitHook('game', this);
  }

  // ------------------------------------------------------------ scene

  async loadScene(scene: string | SceneData): Promise<void> {
    const data = typeof scene === 'string' ? findScene(scene) : scene;
    if (!data) throw new Error(`[jam] scene not found: ${scene}`);
    const token = ++this.loadToken;
    this.clearScene();
    this.sceneData = data;
    this.applySettings(data.settings);
    const ctx = this.buildContext();
    for (const n of data.nodes) this.scene.add(buildNode(n, ctx));
    this.pickCamera();
    await Promise.all(ctx.pending);
    // a newer loadScene() started while models were loading: its clearScene() destroyed our objects
    if (token !== this.loadToken) return;
    this.startAnimations();
    this.flushAwake();
    this.invalidate();
    emitHook('scene', this);
  }

  buildContext(): BuildContext {
    return {
      prefabs: getProjectData().prefabs,
      pending: [],
      editMode: !this.playing,
      onNode: (obj, node) => {
        this.nodes.set(node.id, obj);
        (node.components ?? []).forEach((cd, i) => {
          const c = this.addComponentFromData(obj, cd.type, cd.props, cd.enabled !== false, node);
          if (c) c.dataIndex = i;
        });
      },
    };
  }

  clearScene() {
    for (const list of this.components.values()) for (const c of list) c.onDestroy();
    this.components.clear();
    this.pendingStart = [];
    this.pendingAwake = [];
    this.physics.clear();
    this.mixers.clear();
    this.nodes.clear();
    for (const child of [...this.scene.children]) if (child !== this.ambient) { this.scene.remove(child); disposeObject(child); }
  }

  applySettings(s: SceneSettings = {}) {
    this.scene.background = s.background ? new Color(s.background) : null;
    this.scene.fog = s.fog ? new Fog(s.fog.color, s.fog.near, s.fog.far) : null;
    this.ambient.color.set(s.ambient?.color ?? '#ffffff');
    this.ambient.intensity = s.ambient?.intensity ?? 0;
    this.renderer.shadowMap.enabled = s.shadows !== false;
    this.pipeline.toneMapping = TONE[s.toneMapping ?? 'none'] ?? 0;
  }

  pickCamera() {
    let main: Camera | null = null;
    let first: Camera | null = null;
    this.scene.traverse((o: any) => {
      if (!o.isCamera || o.userData.jamHelper) return;
      first ??= o;
      if (!main && o.userData.jamTags?.includes('main')) main = o;
    });
    const cam = main ?? first;
    if (cam) this.setCamera(cam);
  }

  setCamera(cam: Camera) {
    this.camera = cam;
    this.pipeline.camera = cam;
    this.resize();
  }

  /** Spawn a prefab (path or name) at runtime. */
  instantiate(prefab: string | NodeData, opts: { position?: [number, number, number]; rotation?: [number, number, number]; parent?: Object3D } = {}): Object3D {
    let node: NodeData;
    if (typeof prefab === 'string') {
      const prefabs = getProjectData().prefabs;
      const key = prefabs[prefab] ? prefab : Object.keys(prefabs).find((k) => k.endsWith(`/${prefab}.prefab.json`) || k.endsWith(`/${prefab}`));
      if (!key) throw new Error(`[jam] prefab not found: ${prefab}`);
      node = { id: 'rt_' + Math.random().toString(36).slice(2, 8), name: prefab.split('/').pop()!.replace('.prefab.json', ''), type: 'prefab', src: key };
    } else node = structuredClone(prefab);
    if (opts.position) node.position = opts.position;
    if (opts.rotation) node.rotation = opts.rotation;
    const ctx = this.buildContext();
    const obj = buildNode(node, ctx);
    (opts.parent ?? this.scene).add(obj);
    Promise.all(ctx.pending).then(() => this.startAnimations(obj));
    this.flushAwake();
    return obj;
  }

  destroy(obj: Object3D) {
    obj.traverse((o) => {
      for (const c of this.components.get(o) ?? []) c.onDestroy();
      this.components.delete(o);
      if (o.userData.jamId && this.nodes.get(o.userData.jamId) === o) this.nodes.delete(o.userData.jamId);
    });
    obj.removeFromParent();
    disposeObject(obj);
  }

  find(name: string): Object3D | undefined {
    return this.scene.getObjectByName(name);
  }

  findById(id: string): Object3D | undefined {
    return this.nodes.get(id);
  }

  findByTag(tag: string): Object3D[] {
    const out: Object3D[] = [];
    this.scene.traverse((o) => {
      if (o.userData.jamTags?.includes(tag)) out.push(o);
    });
    return out;
  }

  // ------------------------------------------------------------ components

  private pendingAwake: Component[] = [];
  private loadToken = 0;

  addComponentFromData(obj: Object3D, type: string, props: Record<string, unknown> | undefined, enabled = true, node?: NodeData): Component | null {
    const C = getComponentClass(type);
    if (!C) {
      console.warn(`[jam] unknown component "${type}" on ${obj.name}`);
      return null;
    }
    return this.attach(obj, C, props, enabled, node, type);
  }

  addComponent<T extends Component>(obj: Object3D, ctor: new () => T, props?: Record<string, unknown>): T {
    const c = this.attach(obj, ctor as any, props, true, undefined, (ctor as any).name) as T;
    this.flushAwake();
    return c;
  }

  private attach(obj: Object3D, C: ComponentClass, props: Record<string, unknown> | undefined, enabled: boolean, node: NodeData | undefined, type: string): Component {
    const c = new C();
    c.type = type;
    c.object = obj;
    c.game = this;
    c.node = node;
    c.enabled = enabled;
    Object.assign(c, resolveProps(C.props ?? {}, props));
    let list = this.components.get(obj);
    if (!list) this.components.set(obj, (list = []));
    list.push(c);
    this.pendingAwake.push(c);
    return c;
  }

  private flushAwake() {
    const list = this.pendingAwake;
    this.pendingAwake = [];
    for (const c of list) {
      // edit mode: only components marked executeInEditMode run any lifecycle
      const run = this.playing || (c.constructor as ComponentClass).executeInEditMode;
      if (!run) continue;
      try {
        c.awake();
      } catch (e) {
        console.error(`[jam] ${c.type}.awake() failed`, e);
      }
      this.pendingStart.push(c);
    }
  }

  removeComponent(c: Component) {
    const list = this.components.get(c.object);
    if (!list) return;
    const i = list.indexOf(c);
    if (i >= 0) list.splice(i, 1);
    c.onDestroy();
  }

  getComponent<T extends Component>(obj: Object3D, ctor: new () => T): T | undefined {
    return this.components.get(obj)?.find((c) => c instanceof ctor) as T | undefined;
  }

  componentsOf(obj: Object3D): Component[] {
    return this.components.get(obj) ?? [];
  }

  allComponents(): Component[] {
    return [...this.components.values()].flat();
  }

  /** register a per-frame callback */
  onUpdate(fn: (dt: number) => void) {
    this.updaters.add(fn);
    return () => this.updaters.delete(fn);
  }

  // ------------------------------------------------------------ animation

  /** autoplay GLB clips named in model nodes' "animation" prop */
  private startAnimations(root: Object3D = this.scene) {
    root.traverse((o) => {
      if (o.userData.jamType !== 'model' || !o.userData.animations?.length) return;
      const node = this.findNodeData(o.userData.jamId);
      const name = node?.props?.animation;
      if (!name) return;
      this.playAnimation(o, name);
    });
  }

  playAnimation(obj: Object3D, clipName: string, opts: { loop?: boolean; fade?: number } = {}) {
    const clips = obj.userData.animations ?? [];
    const clip = clips.find((c: any) => c.name === clipName) ?? clips[0];
    if (!clip) return null;
    let mixer: AnimationMixer = obj.userData.mixer;
    if (!mixer) {
      mixer = new AnimationMixer(obj);
      obj.userData.mixer = mixer;
      this.mixers.add(mixer);
    }
    const action = mixer.clipAction(clip);
    action.reset().fadeIn(opts.fade ?? 0).play();
    if (opts.loop === false) action.setLoop(2200, 1);
    return action;
  }

  findNodeData(id: string, nodes: NodeData[] = this.sceneData.nodes): NodeData | undefined {
    for (const n of nodes) {
      if (n.id === id) return n;
      const f = n.children && this.findNodeData(id, n.children);
      if (f) return f;
    }
    return undefined;
  }

  // ------------------------------------------------------------ loop

  start() {
    if (this.raf) return;
    this.lastTime = performance.now();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      const now = performance.now();
      if (this.renderOnDemand && !this.playing && !this.needsRender && !this.mixers.size && !this.updaters.size && !this.hasEditUpdates()) {
        this.lastTime = now;
        return; // edit viewport idle: nothing changed, skip the frame
      }
      this.needsRender = false;
      this.tick(Math.min((now - this.lastTime) / 1000, 0.1));
      this.lastTime = now;
    };
    this.raf = requestAnimationFrame(loop);
  }

  /**
   * Edit viewport only: skip frames while nothing changes (no idle CPU/GPU burn).
   * Anything that changes what's on screen must call invalidate().
   */
  renderOnDemand = false;
  private needsRender = true;
  invalidate() {
    this.needsRender = true;
  }
  /** executeInEditMode components that override update() keep the edit viewport animating */
  private hasEditUpdates() {
    for (const list of this.components.values())
      for (const c of list)
        if (c.enabled && (c.constructor as ComponentClass).executeInEditMode && c.update !== Component.prototype.update) return true;
    return false;
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  step() {
    this.stepOnce = true;
  }

  /**
   * Frame profile (ms, smoothed). Always-on segments are a handful of performance.now() calls;
   * per-component-type timing only runs while `profiling` is true (Stats panel open).
   */
  profiling = false;
  readonly prof = {
    cpu: 0, scripts: 0, physics: 0, anim: 0, render: 0,
    calls: 0, triangles: 0,
    byType: new Map<string, { ms: number; count: number }>(),
  };
  private profSmooth(key: 'cpu' | 'scripts' | 'physics' | 'anim' | 'render', v: number) {
    this.prof[key] += (v - this.prof[key]) * 0.1;
  }
  private runUpdate(c: Component, dt: number, late: boolean) {
    if (!this.profiling) {
      try { late ? c.lateUpdate(dt) : c.update(dt); } catch (e) { console.error(`[jam] ${c.type}.${late ? 'lateUpdate' : 'update'}() failed`, e); }
      return;
    }
    const t = performance.now();
    try { late ? c.lateUpdate(dt) : c.update(dt); } catch (e) { console.error(`[jam] ${c.type}.${late ? 'lateUpdate' : 'update'}() failed`, e); }
    const ms = performance.now() - t;
    let e = this.prof.byType.get(c.type);
    if (!e) this.prof.byType.set(c.type, (e = { ms: 0, count: 0 }));
    e.ms += ms; // accumulated per frame (update + lateUpdate), smoothed in tick()
    if (!late) e.count++;
  }

  tick(rawDt: number) {
    const t0 = performance.now();
    this.renderer.info.reset();
    const byType = this.profiling ? this.prof.byType : null;
    const frameType = byType ? new Map<string, number>() : null;
    if (byType) for (const [k, e] of byType) { frameType!.set(k, e.ms); e.ms = 0; e.count = 0; }
    let tScripts = 0, tPhysics = 0, tAnim = 0;
    const advance = !this.paused || this.stepOnce;
    const dt = advance ? (this.stepOnce ? 1 / 60 : rawDt) * this.timeScale : 0;
    this.stepOnce = false;
    if (advance) {
      this.time += dt;
      this.frame++;
      this.flushAwake();
      if (this.pendingStart.length) {
        const list = this.pendingStart;
        this.pendingStart = [];
        for (const c of list) {
          if (c._started) continue;
          c._started = true;
          try { c.start(); } catch (e) { console.error(`[jam] ${c.type}.start() failed`, e); }
        }
      }
      const runEdit = !this.playing;
      let t = performance.now();
      for (const list of this.components.values()) {
        for (const c of list) {
          if (!c.enabled || !c._started) continue;
          if (runEdit && !(c.constructor as ComponentClass).executeInEditMode) continue;
          this.runUpdate(c, dt, false);
        }
      }
      for (const fn of this.updaters) fn(dt);
      tScripts += performance.now() - t;
      t = performance.now();
      for (const m of this.mixers) m.update(dt);
      this.scene.updateMatrixWorld();
      tAnim = performance.now() - t;
      t = performance.now();
      if (this.playing) this.physics.step();
      tPhysics = performance.now() - t;
      t = performance.now();
      if (this.playing) for (const list of this.components.values()) for (const c of list) if (c.enabled && c._started) this.runUpdate(c, dt, true);
      tScripts += performance.now() - t;
    }
    emitHook('beforeRender', this);
    const tr = performance.now();
    this.render(dt);
    this.profSmooth('render', performance.now() - tr);
    this.prof.calls = this.renderer.info.render.calls;
    this.prof.triangles = this.renderer.info.render.triangles;
    emitHook('afterRender', this);
    this.profSmooth('scripts', tScripts);
    this.profSmooth('physics', tPhysics);
    this.profSmooth('anim', tAnim);
    this.profSmooth('cpu', performance.now() - t0);
    if (byType) for (const [k, e] of byType) { const prev = frameType!.get(k) ?? e.ms; e.ms = prev + (e.ms - prev) * 0.1; }
  }

  render(dt = 0) {
    this.pipeline.render(dt, this.renderCamera ?? this.camera);
  }

  resize() {
    const el = this.renderer.domElement;
    const parent = el.parentElement;
    const w = Math.max(1, parent?.clientWidth ?? el.clientWidth ?? innerWidth);
    const h = Math.max(1, parent?.clientHeight ?? el.clientHeight ?? innerHeight);
    this.renderer.setSize(w, h, false);
    updateCameraAspect(this.camera, w / h);
    if (this.renderCamera) updateCameraAspect(this.renderCamera, w / h);
    this.invalidate();
  }

  dispose() {
    this.stop();
    this.clearScene();
    this.disposers.forEach((d) => d());
    this.pipeline.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

export function updateCameraAspect(cam: Camera, aspect: number) {
  if ((cam as any).isPerspectiveCamera) {
    (cam as PerspectiveCamera).aspect = aspect;
    (cam as PerspectiveCamera).updateProjectionMatrix();
  } else if ((cam as any).isOrthographicCamera) {
    const o = cam as OrthographicCamera;
    const size = o.userData.orthoSize ?? (o.top - o.bottom) / 2;
    o.top = size;
    o.bottom = -size;
    o.left = -size * aspect;
    o.right = size * aspect;
    o.updateProjectionMatrix();
  }
}

/**
 * Create and start a game.
 *
 *   const game = await createGame({ scene: 'main' });
 */
export async function createGame(opts: GameOptions = {}): Promise<Game> {
  const game = new Game(opts);
  const sceneOpt = opts.scene ?? Object.keys(getProjectData().scenes)[0];
  if (sceneOpt) await game.loadScene(sceneOpt);
  if (opts.autoStart !== false) game.start();
  return game;
}

export { applyTransform };
