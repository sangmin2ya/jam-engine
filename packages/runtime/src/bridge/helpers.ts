import {
  Box3,
  Box3Helper,
  BufferAttribute,
  BufferGeometry,
  CameraHelper,
  Color,
  DoubleSide,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  OctahedronGeometry,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  CanvasTexture,
  Vector3,
  ConeGeometry,
  type Camera,
} from 'three';
import type { Game } from '../game';
import type { Collider, BoxCollider, SphereCollider, CapsuleCollider } from '../colliders';
import { localMeshBounds } from '../colliders';

export const HELPER_LAYER_FLAG = 'jamHelper';

/** free a helper's GPU resources (cached icon textures are kept: material.dispose() leaves maps alone) */
export function disposeHelper(o: Object3D, opts: { keepGeometry?: boolean } = {}) {
  o.traverse((c: any) => {
    if (!opts.keepGeometry) c.geometry?.dispose();
    const mats = Array.isArray(c.material) ? c.material : c.material ? [c.material] : [];
    for (const m of mats) m.dispose();
  });
}

function mark<T extends Object3D>(o: T): T {
  o.traverse((c) => (c.userData[HELPER_LAYER_FLAG] = true));
  return o;
}

// ---------------------------------------------------------------- grid

export function createGrid(): Mesh {
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    // The grid lies exactly on y=0 (or z=0), where ground planes usually are too. Without an offset the
    // two surfaces z-fight and the grid flickers in and out as the camera moves.
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
    uniforms: { uPlane: { value: 0 }, uColor: { value: new Color('#8a93a6') }, uFade: { value: 60 } },
    vertexShader: /* glsl */ `
      uniform int uPlane;
      uniform float uFade;
      varying vec3 vWorld;
      void main() {
        // a camera-centred quad just larger than the fade radius: small triangles keep depth
        // interpolation precise (a 4000-unit quad z-fought with ground planes)
        vec3 p = position * uFade * 2.5;
        vec3 w = uPlane == 0 ? vec3(p.x + cameraPosition.x, 0.0, p.y + cameraPosition.z) : vec3(p.x + cameraPosition.x, p.y + cameraPosition.y, 0.0);
        vWorld = w;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform int uPlane;
      uniform vec3 uColor;
      uniform float uFade;
      varying vec3 vWorld;
      float gridLine(vec2 c, float size) {
        vec2 g = abs(fract(c / size - 0.5) - 0.5) / fwidth(c / size);
        return 1.0 - min(min(g.x, g.y), 1.0);
      }
      void main() {
        vec2 c = uPlane == 0 ? vWorld.xz : vWorld.xy;
        float camDist = length(cameraPosition - vWorld);
        float minor = gridLine(c, 1.0) * 0.35;
        float major = gridLine(c, 10.0) * 0.7;
        float a = max(minor, major);
        vec3 col = uColor;
        // axis lines
        vec2 fw = fwidth(c);
        if (abs(c.y) < fw.y * 1.2) { col = uPlane == 0 ? vec3(0.95, 0.3, 0.35) : vec3(0.95, 0.3, 0.35); a = 0.9; }
        if (abs(c.x) < fw.x * 1.2) { col = uPlane == 0 ? vec3(0.3, 0.5, 1.0) : vec3(0.45, 0.85, 0.3); a = 0.9; }
        float fade = 1.0 - smoothstep(uFade * 0.4, uFade, camDist);
        gl_FragColor = vec4(col, a * fade);
        if (gl_FragColor.a < 0.01) discard;
      }`,
  });
  const m = new Mesh(new PlaneGeometry(1, 1, 16, 16), mat);
  m.frustumCulled = false;
  m.renderOrder = -1;
  return mark(m);
}

// ---------------------------------------------------------------- icons

const iconCache = new Map<string, CanvasTexture>();
function iconTexture(kind: string, color: string) {
  const key = kind + color;
  let t = iconCache.get(key);
  if (t) return t;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(20,22,28,0.75)';
  g.beginPath();
  g.arc(32, 32, 28, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = 4;
  g.lineCap = 'round';
  if (kind === 'light') {
    g.beginPath(); g.arc(32, 32, 9, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      g.beginPath(); g.moveTo(32 + Math.cos(a) * 15, 32 + Math.sin(a) * 15); g.lineTo(32 + Math.cos(a) * 21, 32 + Math.sin(a) * 21); g.stroke();
    }
  } else if (kind === 'camera') {
    g.fillRect(14, 22, 26, 20);
    g.beginPath(); g.moveTo(40, 32); g.lineTo(52, 22); g.lineTo(52, 42); g.closePath(); g.fill();
  } else {
    g.beginPath(); g.moveTo(32, 16); g.lineTo(32, 48); g.moveTo(16, 32); g.lineTo(48, 32); g.stroke();
  }
  t = new CanvasTexture(c);
  iconCache.set(key, t);
  return t;
}

/** clickable billboard icon for nodes without geometry */
export function createIcon(kind: 'light' | 'camera' | 'empty', color = '#ffd866'): Sprite {
  const s = new Sprite(new SpriteMaterial({ map: iconTexture(kind, color), depthTest: false, transparent: true, sizeAttenuation: false }));
  s.scale.setScalar(0.045);
  s.renderOrder = 10;
  return mark(s);
}

export function createMarkerMesh(shape: string, color: string, size: number): Object3D {
  const mat = new MeshBasicMaterial({ color, wireframe: false, transparent: true, opacity: 0.85, depthTest: true });
  let m: Object3D;
  switch (shape) {
    case 'sphere': m = new Mesh(new SphereGeometry(size * 0.5, 16, 8), mat); break;
    case 'arrow': {
      m = new Mesh(new ConeGeometry(size * 0.35, size, 12).rotateX(-Math.PI / 2).translate(0, 0, -size / 2), mat);
      break;
    }
    case 'flag': {
      const g = new Group();
      const pole = new Mesh(new PlaneGeometry(size * 0.06, size * 1.6).translate(0, size * 0.8, 0), mat);
      const flag = new Mesh(new PlaneGeometry(size * 0.6, size * 0.4).translate(size * 0.3, size * 1.4, 0), mat);
      (pole.material as MeshBasicMaterial).side = DoubleSide;
      g.add(pole, flag);
      m = g;
      break;
    }
    default: m = new Mesh(new OctahedronGeometry(size * 0.5), mat);
  }
  return mark(m);
}

// ---------------------------------------------------------------- selection

export class SelectionBoxes {
  readonly group = mark(new Group());
  private boxes: { obj: Object3D; helper: Box3Helper; box: Box3 }[] = [];

  set(objects: Object3D[]) {
    for (const b of this.boxes) {
      this.group.remove(b.helper);
      disposeHelper(b.helper);
    }
    this.boxes = objects.map((obj) => {
      const box = new Box3();
      const helper = new Box3Helper(box, new Color('#ffb547'));
      (helper.material as LineBasicMaterial).depthTest = false;
      (helper.material as LineBasicMaterial).transparent = true;
      (helper.material as LineBasicMaterial).opacity = 0.9;
      helper.renderOrder = 5;
      mark(helper);
      this.group.add(helper);
      return { obj, helper, box };
    });
  }

  update() {
    for (const b of this.boxes) {
      b.box.makeEmpty();
      b.obj.updateWorldMatrix(true, true);
      b.obj.traverse((o: any) => {
        if (o.userData[HELPER_LAYER_FLAG] || !o.visible) return;
        if (o.isMesh || o.isSprite || o.isLine || o.isPoints) b.box.expandByObject(o, false);
      });
      if (b.box.isEmpty()) {
        const p = new Vector3().setFromMatrixPosition(b.obj.matrixWorld);
        b.box.setFromCenterAndSize(p, new Vector3(0.3, 0.3, 0.3));
      }
    }
  }
}

export function worldBounds(objects: Object3D[]): Box3 {
  const box = new Box3();
  for (const obj of objects) {
    obj.updateWorldMatrix(true, true);
    obj.traverse((o: any) => {
      if (o.userData[HELPER_LAYER_FLAG]) return;
      if (o.isMesh || o.isSprite) box.expandByObject(o, false);
    });
    if (box.isEmpty()) box.expandByPoint(new Vector3().setFromMatrixPosition(obj.matrixWorld));
  }
  return box;
}

// ---------------------------------------------------------------- colliders

const COL_SOLID = new Color('#5cff7a');
const COL_TRIGGER = new Color('#ffa04d');

function wireBox(): BufferGeometry {
  const p = [-1, -1, -1, 1, -1, -1, 1, -1, -1, 1, 1, -1, 1, 1, -1, -1, 1, -1, -1, 1, -1, -1, -1, -1,
    -1, -1, 1, 1, -1, 1, 1, -1, 1, 1, 1, 1, 1, 1, 1, -1, 1, 1, -1, 1, 1, -1, -1, 1,
    -1, -1, -1, -1, -1, 1, 1, -1, -1, 1, -1, 1, 1, 1, -1, 1, 1, 1, -1, 1, -1, -1, 1, 1].map((v) => v * 0.5);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  return g;
}

function circle(axis: 'x' | 'y' | 'z', r: number, cy = 0, seg = 48, arc = Math.PI * 2, start = 0): number[] {
  const out: number[] = [];
  for (let i = 0; i < seg; i++) {
    const a0 = start + (i / seg) * arc, a1 = start + ((i + 1) / seg) * arc;
    for (const a of [a0, a1]) {
      const c = Math.cos(a) * r, s = Math.sin(a) * r;
      if (axis === 'y') out.push(c, cy, s);
      else if (axis === 'x') out.push(cy, c, s);
      else out.push(c, s, cy);
    }
  }
  return out;
}

function capsuleLines(r: number, h: number): number[] {
  const half = Math.max(0, h / 2 - r);
  const p: number[] = [...circle('y', r, half), ...circle('y', r, -half)];
  // vertical lines
  for (const [x, z] of [[r, 0], [-r, 0], [0, r], [0, -r]]) p.push(x, -half, z, x, half, z);
  // caps (arcs in XY and ZY planes)
  const arc = (plane: 'xy' | 'zy', cy: number, start: number) => {
    const seg = 16;
    for (let i = 0; i < seg; i++) {
      const a0 = start + (i / seg) * Math.PI, a1 = start + ((i + 1) / seg) * Math.PI;
      for (const a of [a0, a1]) {
        const c = Math.cos(a) * r, s = Math.sin(a) * r + cy;
        plane === 'xy' ? p.push(c, s, 0) : p.push(0, s, c);
      }
    }
  };
  arc('xy', half, 0); arc('zy', half, 0); arc('xy', -half, Math.PI); arc('zy', -half, Math.PI);
  return p;
}

export class ColliderGizmos {
  readonly group = mark(new Group());
  private lines = new Map<Collider, LineSegments>();
  private boxGeom = wireBox();

  sync(game: Game, visible: boolean, onlyFor?: Set<Object3D>) {
    const seen = new Set<Collider>();
    if (visible) {
      for (const c of game.physics.colliders) {
        if (onlyFor && !onlyFor.has(c.object)) continue;
        seen.add(c);
        let l = this.lines.get(c);
        if (!l) {
          l = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ depthTest: false, transparent: true, opacity: 0.9 }));
          l.renderOrder = 6;
          mark(l);
          this.lines.set(c, l);
          this.group.add(l);
        }
        this.updateLine(c, l);
      }
    }
    for (const [c, l] of this.lines) {
      if (!seen.has(c)) {
        this.group.remove(l);
        disposeHelper(l);
        this.lines.delete(c);
      }
    }
  }

  private updateLine(c: Collider, l: LineSegments) {
    (l.material as LineBasicMaterial).color.copy(c.isTrigger ? COL_TRIGGER : COL_SOLID);
    (l.material as LineBasicMaterial).opacity = c.enabled ? 0.9 : 0.3;
    const cc = c as any;
    const key = `${c.shape}|${c.center}|${cc.size}|${cc.radius}|${cc.height}|${cc.axis}`;
    if (l.userData.key !== key) {
      l.userData.key = key;
      l.geometry.dispose();
      if (c.shape === 'box') {
        l.geometry = this.boxGeom.clone();
        const s = (c as BoxCollider).size;
        l.geometry.scale(s[0], s[1], s[2]);
      } else if (c.shape === 'sphere') {
        const r = (c as SphereCollider).radius;
        l.geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array([...circle('x', r), ...circle('y', r), ...circle('z', r)]), 3));
      } else {
        const cap = c as CapsuleCollider;
        const g = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(capsuleLines(cap.radius, cap.height)), 3));
        if (cap.axis === 'x') g.rotateZ(-Math.PI / 2);
        if (cap.axis === 'z') g.rotateX(Math.PI / 2);
        l.geometry = g;
      }
      l.geometry.translate(c.center[0], c.center[1], c.center[2]);
    }
    c.object.updateWorldMatrix(true, false);
    l.matrixAutoUpdate = false;
    l.matrix.copy(c.object.matrixWorld);
    l.matrixWorldNeedsUpdate = true;
  }
}

/** drag handles to resize a collider (collider edit mode) */
export class ColliderHandles {
  readonly group = mark(new Group());
  private handles: Mesh[] = [];
  target: Collider | null = null;
  private geom = new SphereGeometry(1, 12, 8);

  setTarget(c: Collider | null) {
    this.target = c;
    for (const h of this.handles) {
      this.group.remove(h);
      disposeHelper(h, { keepGeometry: true }); // the sphere geometry is shared by all handles
    }
    this.handles = [];
    if (!c) return;
    const defs: { id: string; dir: [number, number, number] }[] = [];
    if (c.shape === 'box') {
      for (const [i, ax] of (['x', 'y', 'z'] as const).entries())
        for (const s of [1, -1]) {
          const d: [number, number, number] = [0, 0, 0];
          d[i] = s;
          defs.push({ id: `${ax}${s > 0 ? '+' : '-'}`, dir: d });
        }
    } else if (c.shape === 'sphere') {
      defs.push({ id: 'r', dir: [1, 0, 0] }, { id: 'r', dir: [0, 1, 0] }, { id: 'r', dir: [0, 0, 1] });
    } else {
      const ax = (c as CapsuleCollider).axis;
      const along: [number, number, number] = ax === 'x' ? [1, 0, 0] : ax === 'z' ? [0, 0, 1] : [0, 1, 0];
      const side: [number, number, number] = ax === 'x' ? [0, 1, 0] : [1, 0, 0];
      defs.push({ id: 'h+', dir: along }, { id: 'h-', dir: along.map((v) => -v) as any }, { id: 'r', dir: side }, { id: 'r', dir: side.map((v) => -v) as any });
    }
    for (const d of defs) {
      const m = new Mesh(this.geom, new MeshBasicMaterial({ color: '#5cff7a', depthTest: false }));
      m.renderOrder = 7;
      m.userData.handle = d;
      mark(m);
      this.handles.push(m);
      this.group.add(m);
    }
  }

  /** local-space handle position */
  handleLocal(id: string, dir: [number, number, number]): Vector3 {
    const c = this.target!;
    const ctr = new Vector3(...c.center);
    if (c.shape === 'box') {
      const s = (c as BoxCollider).size;
      return ctr.add(new Vector3(dir[0] * s[0] / 2, dir[1] * s[1] / 2, dir[2] * s[2] / 2));
    }
    if (c.shape === 'sphere') return ctr.addScaledVector(new Vector3(...dir), (c as SphereCollider).radius);
    const cap = c as CapsuleCollider;
    const amount = id.startsWith('h') ? cap.height / 2 : cap.radius;
    return ctr.addScaledVector(new Vector3(...dir), amount);
  }

  update(camera: Camera) {
    const c = this.target;
    if (!c) return;
    c.object.updateWorldMatrix(true, false);
    for (const h of this.handles) {
      const { id, dir } = h.userData.handle;
      h.position.copy(this.handleLocal(id, dir)).applyMatrix4(c.object.matrixWorld);
      const dist = h.position.distanceTo((camera as any).position);
      h.scale.setScalar((camera as any).isOrthographicCamera ? ((camera as any).top - (camera as any).bottom) * 0.008 : dist * 0.012);
    }
  }

  get meshes() {
    return this.handles;
  }
}

export function cameraHelperFor(cam: Camera) {
  const h = new CameraHelper(cam);
  return mark(h);
}

export { localMeshBounds, mark, Scene };
