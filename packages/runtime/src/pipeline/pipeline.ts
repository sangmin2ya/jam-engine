import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Camera,
  Color,
  DepthTexture,
  FloatType,
  HalfFloatType,
  Mesh,
  MeshNormalMaterial,
  NearestFilter,
  NoToneMapping,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderChunk,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
  type ToneMapping,
} from 'three';
import { getPass, type PassDefinition } from './passes';
import { resolveProps } from '../props';
import type { PassData, PipelineData } from '../types';

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** inverted hull: meshes pushed out along their normals, back faces only, in the outline colour */
const HULL_VERT = /* glsl */ `
  #include <common>
  #include <morphtarget_pars_vertex>
  #include <skinning_pars_vertex>
  attribute vec3 hullNormal;
  uniform float hullWidth;
  uniform bool hullPixels;
  uniform vec2 hullRes;
  void main() {
    #include <beginnormal_vertex>
    // smoothed normals: with flat-shaded (low-poly) meshes the hull would otherwise split at every hard edge
    objectNormal = hullNormal;
    #include <morphnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <morphtarget_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
    vec3 n = normalize(transformedNormal);
    if (hullPixels) {
      // constant width on screen: push the clip-space position along the projected normal
      vec2 dir = (projectionMatrix * vec4(n, 0.0)).xy;
      float len = length(dir);
      if (len > 1e-5) gl_Position.xy += dir / len * hullWidth * 2.0 / hullRes * gl_Position.w;
    } else {
      mvPosition.xyz += n * hullWidth;
      gl_Position = projectionMatrix * mvPosition;
    }
  }`;

const COMMON = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D tDepth;
  uniform sampler2D tNormal;
  uniform vec2 resolution;
  uniform float time;
  uniform float cameraNear;
  uniform float cameraFar;
  uniform bool isOrtho;
  varying vec2 vUv;
  float linearDepth(vec2 uv) {
    float z = texture2D(tDepth, uv).x;
    if (isOrtho) return cameraNear + z * (cameraFar - cameraNear);
    float ndc = z * 2.0 - 1.0;
    return (2.0 * cameraNear * cameraFar) / (cameraFar + cameraNear - ndc * (cameraFar - cameraNear));
  }
  vec3 readNormal(vec2 uv) { return texture2D(tNormal, uv).xyz * 2.0 - 1.0; }
`;

function glslType(kind: string) {
  switch (kind) {
    case 'number': return 'float';
    case 'boolean': return 'bool';
    case 'color': return 'vec3';
    case 'vec2': return 'vec2';
    case 'vec3': return 'vec3';
    case 'enum': return 'int';
    default: return null;
  }
}

interface PassInstance {
  def: PassDefinition;
  data: PassData;
  material: ShaderMaterial | null;
  params: Record<string, any>;
}

/**
 * Render pipeline: scene -> (low-res) target -> tone map + sRGB -> pass stack -> screen.
 * Passes operate in display (sRGB) space so palette colors match exactly.
 */
export class RenderPipeline {
  readonly renderer: WebGLRenderer;
  scene: Scene;
  camera: Camera;
  private data: PipelineData = { passes: [] };
  private passes: PassInstance[] = [];
  private rtScene: WebGLRenderTarget;
  private rtNormal: WebGLRenderTarget;
  private ping: WebGLRenderTarget;
  private pong: WebGLRenderTarget;
  private quad: Mesh;
  private quadScene = new Scene();
  private quadCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private decodeMat: ShaderMaterial;
  private blitMat: ShaderMaterial;
  private normalMat = new MeshNormalMaterial();
  private hullMat = new ShaderMaterial({
    vertexShader: HULL_VERT,
    fragmentShader: `uniform vec3 hullColor; void main() { gl_FragColor = vec4(hullColor, 1.0); }`,
    uniforms: { hullWidth: { value: 1 }, hullPixels: { value: true }, hullRes: { value: new Vector2(1, 1) }, hullColor: { value: new Color() } },
    side: BackSide,
    toneMapped: false,
  });
  private size = new Vector2();
  private time = 0;
  /** tone mapping applied by the pipeline (replaces renderer.toneMapping when passes are active) */
  toneMapping: ToneMapping = NoToneMapping;
  exposure = 1;
  /** disable all passes (editor before/after compare) */
  bypass = false;

  constructor(renderer: WebGLRenderer, scene: Scene, camera: Camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    const mk = (type: any, depth = false) => {
      const rt = new WebGLRenderTarget(1, 1, { type, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter });
      if (depth) {
        rt.depthTexture = new DepthTexture(1, 1);
        rt.depthTexture.type = FloatType;
      }
      return rt;
    };
    this.rtScene = mk(HalfFloatType, true);
    this.rtNormal = mk(UnsignedByteType, true);
    this.ping = mk(UnsignedByteType);
    this.pong = mk(UnsignedByteType);
    this.quad = new Mesh(new PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);

    this.decodeMat = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform int toneMode;
        varying vec2 vUv;
        ${ShaderChunk.tonemapping_pars_fragment}
        vec3 toSRGB(vec3 c) { return mix(c * 12.92, pow(c, vec3(1.0 / 2.4)) * 1.055 - 0.055, step(0.0031308, c)); }
        void main() {
          vec4 c = texture2D(tDiffuse, vUv);
          vec3 col = c.rgb;
          if (toneMode == 1) col = LinearToneMapping(col);
          else if (toneMode == 2) col = ReinhardToneMapping(col);
          else if (toneMode == 3) col = CineonToneMapping(col);
          else if (toneMode == 4) col = ACESFilmicToneMapping(col);
          else if (toneMode == 6) col = AgXToneMapping(col);
          else if (toneMode == 7) col = NeutralToneMapping(col);
          gl_FragColor = vec4(toSRGB(clamp(col, 0.0, 1.0)), 1.0);
        }`,
      uniforms: { tDiffuse: { value: null }, toneMode: { value: 0 }, toneMappingExposure: { value: 1 } },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.blitMat = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tDiffuse, vUv); }`,
      uniforms: { tDiffuse: { value: null } },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
  }

  setData(data: PipelineData | undefined) {
    this.data = structuredClone(data ?? { passes: [] });
    this.rebuild();
  }

  getData(): PipelineData {
    return structuredClone(this.data);
  }

  /** rebuild shader materials (call after registering new pass types) */
  rebuild() {
    for (const p of this.passes) p.material?.dispose();
    this.passes = [];
    for (const pd of this.data.passes) {
      const def = getPass(pd.type);
      if (!def) {
        console.warn(`[jam] unknown render pass: ${pd.type}`);
        continue;
      }
      this.passes.push({ def, data: pd, material: def.fragment ? this.compile(def) : null, params: resolveProps(def.params, pd.params) });
    }
  }

  /** update a pass param without recompiling */
  setParam(index: number, key: string, value: unknown) {
    const p = this.passes[index];
    if (!p) return;
    (p.data.params ??= {})[key] = value;
    p.params[key] = value;
  }

  private compile(def: PassDefinition): ShaderMaterial {
    const uniforms: Record<string, { value: any }> = {
      tDiffuse: { value: null },
      tDepth: { value: null },
      tNormal: { value: null },
      resolution: { value: new Vector2() },
      time: { value: 0 },
      cameraNear: { value: 0.1 },
      cameraFar: { value: 100 },
      isOrtho: { value: false },
      ...structuredCloneUniforms(def.extraUniforms),
    };
    let decl = '';
    for (const [key, pd] of Object.entries(def.params)) {
      const t = glslType(pd.kind);
      if (!t) continue;
      decl += `uniform ${t} ${key};\n`;
      uniforms[key] = { value: pd.kind === 'color' ? new Color() : pd.kind === 'vec2' ? new Vector2() : pd.kind === 'vec3' ? new Vector3() : 0 };
    }
    return new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: COMMON + decl + def.fragment,
      uniforms,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
  }

  private applyParams(p: PassInstance) {
    const u = p.material!.uniforms;
    for (const [key, pd] of Object.entries(p.def.params)) {
      const v = p.params[key];
      if (!u[key]) continue;
      switch (pd.kind) {
        case 'color': (u[key].value as Color).set(v as string); break;
        case 'vec2': (u[key].value as Vector2).fromArray(v as number[]); break;
        case 'vec3': (u[key].value as Vector3).fromArray(v as number[]); break;
        case 'enum': u[key].value = Math.max(0, pd.options!.indexOf(v as string)); break;
        case 'boolean': u[key].value = !!v; break;
        default: u[key].value = v;
      }
    }
    p.def.setUniforms?.(u, p.params);
  }

  get activePasses() {
    return this.bypass ? [] : this.passes.filter((p) => p.data.enabled !== false);
  }

  /** current scene render scale (pixelate) */
  get renderScale() {
    let s = 1;
    for (const p of this.activePasses) if (p.def.renderScale) s = Math.min(s, p.def.renderScale(p.params));
    return s;
  }

  get pixelated() {
    return this.activePasses.some((p) => p.def.renderScale && p.def.renderScale(p.params) < 1);
  }

  /** CPU time (ms, smoothed) spent submitting each stage; GPU time is not measured */
  readonly prof = { scene: 0, normal: 0, post: 0 };
  private smooth(k: 'scene' | 'normal' | 'post', v: number) {
    this.prof[k] += (v - this.prof[k]) * 0.1;
  }

  render(dt = 0, camera: Camera = this.camera) {
    this.time += dt;
    const r = this.renderer;
    const active = this.activePasses;
    if (active.length === 0) {
      r.toneMapping = this.toneMapping;
      r.toneMappingExposure = this.exposure;
      r.setRenderTarget(null);
      const t = performance.now();
      r.render(this.scene, camera);
      this.smooth('scene', performance.now() - t);
      this.smooth('normal', 0);
      this.smooth('post', 0);
      return;
    }

    // resolution
    const pixel = this.pixelated;
    r.getSize(this.size);
    const scale = this.renderScale;
    const base = pixel ? this.size : this.size.clone().multiplyScalar(r.getPixelRatio());
    const w = Math.max(1, Math.floor(base.x * scale));
    const h = Math.max(1, Math.floor(base.y * scale));
    for (const rt of [this.rtScene, this.rtNormal, this.ping, this.pong]) if (rt.width !== w || rt.height !== h) rt.setSize(w, h);

    const prevTone = r.toneMapping;
    r.toneMapping = NoToneMapping;

    // optional camera snapping to the texel grid (ortho)
    const snap = active.find((p) => p.def.name === 'pixelate')?.params.snapCamera && (camera as any).isOrthographicCamera;
    const restore = snap ? snapCamera(camera as OrthographicCamera, h) : null;

    let t = performance.now();
    r.setRenderTarget(this.rtScene);
    r.clear();
    r.render(this.scene, camera);
    for (const p of active) {
      const hull = p.def.sceneHull?.(p.params);
      if (hull && hull.width > 0) this.renderHull(hull, camera, w, h);
    }
    this.smooth('scene', performance.now() - t);
    t = performance.now();

    if (active.some((p) => p.def.needsNormal)) {
      const bg = this.scene.background;
      const fog = this.scene.fog;
      this.scene.background = null;
      this.scene.fog = null;
      this.scene.overrideMaterial = this.normalMat;
      // shadow maps were already rendered by the colour pass this frame; three would redo them
      const shadowAuto = r.shadowMap.autoUpdate;
      const matrixAuto = this.scene.matrixWorldAutoUpdate;
      r.shadowMap.autoUpdate = false;
      this.scene.matrixWorldAutoUpdate = false;
      r.setRenderTarget(this.rtNormal);
      r.setClearColor(0x8080ff, 1);
      r.clear();
      r.render(this.scene, camera);
      r.setClearColor(0x000000, 0);
      r.shadowMap.autoUpdate = shadowAuto;
      this.scene.matrixWorldAutoUpdate = matrixAuto;
      this.scene.overrideMaterial = null;
      this.scene.background = bg;
      this.scene.fog = fog;
    }
    restore?.();
    this.smooth('normal', performance.now() - t);
    t = performance.now();

    // decode HDR -> display
    this.decodeMat.uniforms.tDiffuse.value = this.rtScene.texture;
    this.decodeMat.uniforms.toneMode.value = this.toneMapping;
    this.decodeMat.uniforms.toneMappingExposure.value = this.exposure;
    this.draw(this.decodeMat, this.ping);

    let src = this.ping;
    let dst = this.pong;
    const cam: any = camera;
    for (const p of active) {
      if (!p.material) continue;
      this.applyParams(p);
      const u = p.material.uniforms;
      u.tDiffuse.value = src.texture;
      u.tDepth.value = this.rtScene.depthTexture;
      u.tNormal.value = this.rtNormal.texture;
      u.resolution.value.set(w, h);
      u.time.value = this.time;
      u.cameraNear.value = cam.near ?? 0.1;
      u.cameraFar.value = cam.far ?? 100;
      u.isOrtho.value = !!cam.isOrthographicCamera;
      this.draw(p.material, dst);
      [src, dst] = [dst, src];
    }

    this.blitMat.uniforms.tDiffuse.value = src.texture;
    this.draw(this.blitMat, null);
    r.toneMapping = prevTone;
    this.smooth('post', performance.now() - t);
  }

  private renderHull(hull: { color: string; width: number; pixels: boolean }, camera: Camera, w: number, h: number) {
    const r = this.renderer;
    const u = this.hullMat.uniforms;
    u.hullWidth.value = hull.width;
    u.hullPixels.value = hull.pixels;
    u.hullRes.value.set(w, h);
    // the scene target is linear: Color.set converts the sRGB hex into the working colour space
    (u.hullColor.value as Color).set(hull.color);
    // an override material would also draw what is normally invisible (hidden materials, lines, sprites, helpers)
    const hidden: any[] = [];
    this.scene.traverseVisible((o: any) => {
      if (o === this.scene || o.children.length && !o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const drawn = o.isMesh && mats.some((m: any) => m && m.visible !== false && !(m.transparent && m.opacity === 0));
      if (drawn) ensureHullNormals(o.geometry);
      else if (o.isMesh || o.isLine || o.isPoints || o.isSprite) hidden.push(o);
    });
    for (const o of hidden) o.visible = false;
    const bg = this.scene.background;
    const autoClear = r.autoClear;
    const shadowAuto = r.shadowMap.autoUpdate;
    const matrixAuto = this.scene.matrixWorldAutoUpdate;
    this.scene.background = null;
    this.scene.overrideMaterial = this.hullMat;
    r.autoClear = false;
    r.shadowMap.autoUpdate = false;
    this.scene.matrixWorldAutoUpdate = false;
    r.setRenderTarget(this.rtScene);
    r.render(this.scene, camera); // depth-tested against the colour pass, so the hull only shows around objects
    for (const o of hidden) o.visible = true;
    this.scene.matrixWorldAutoUpdate = matrixAuto;
    r.shadowMap.autoUpdate = shadowAuto;
    r.autoClear = autoClear;
    this.scene.overrideMaterial = null;
    this.scene.background = bg;
  }

  /** read the final low-res frame size (for screenshots / UI) */
  get targetSize() {
    return new Vector2(this.ping.width, this.ping.height);
  }

  private draw(mat: ShaderMaterial, target: WebGLRenderTarget | null) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  dispose() {
    for (const p of this.passes) p.material?.dispose();
    for (const rt of [this.rtScene, this.rtNormal, this.ping, this.pong]) rt.dispose();
    this.decodeMat.dispose();
    this.blitMat.dispose();
    this.normalMat.dispose();
    this.hullMat.dispose();
  }
}

const hullReady = new WeakSet<BufferGeometry>();

/** per-vertex normals averaged over every vertex at the same position (computed once per geometry) */
function ensureHullNormals(g: BufferGeometry) {
  if (hullReady.has(g)) return;
  hullReady.add(g);
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  if (!pos) return;
  const out = new Float32Array(pos.count * 3);
  if (!nor) {
    g.setAttribute('hullNormal', new BufferAttribute(out, 3));
    return;
  }
  const sum = new Map<string, Vector3>();
  const key = (i: number) => `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
  const keys: string[] = [];
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    const k = key(i);
    keys.push(k);
    let acc = sum.get(k);
    if (!acc) sum.set(k, (acc = new Vector3()));
    acc.add(v.fromBufferAttribute(nor as any, i));
  }
  for (let i = 0; i < pos.count; i++) {
    const n = sum.get(keys[i])!;
    v.copy(n).normalize();
    if (v.lengthSq() === 0) v.fromBufferAttribute(nor as any, i);
    out[i * 3] = v.x;
    out[i * 3 + 1] = v.y;
    out[i * 3 + 2] = v.z;
  }
  g.setAttribute('hullNormal', new BufferAttribute(out, 3));
}

function structuredCloneUniforms(u?: Record<string, { value: any }>) {
  const out: Record<string, { value: any }> = {};
  for (const [k, v] of Object.entries(u ?? {})) out[k] = { value: Array.isArray(v.value) ? v.value.slice() : v.value };
  return out;
}

const _right = new Vector3();
const _up = new Vector3();

/** move an ortho camera onto the texel grid; returns a restore fn */
function snapCamera(cam: OrthographicCamera, targetHeight: number) {
  const worldPerTexel = (cam.top - cam.bottom) / cam.zoom / targetHeight;
  if (!isFinite(worldPerTexel) || worldPerTexel <= 0) return null;
  const orig = cam.position.clone();
  cam.updateMatrixWorld();
  _right.setFromMatrixColumn(cam.matrixWorld, 0);
  _up.setFromMatrixColumn(cam.matrixWorld, 1);
  const x = orig.dot(_right);
  const y = orig.dot(_up);
  const sx = Math.round(x / worldPerTexel) * worldPerTexel;
  const sy = Math.round(y / worldPerTexel) * worldPerTexel;
  cam.position.addScaledVector(_right, sx - x).addScaledVector(_up, sy - y);
  cam.updateMatrixWorld();
  return () => {
    cam.position.copy(orig);
    cam.updateMatrixWorld();
  };
}
