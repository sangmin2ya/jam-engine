import { Box3, Matrix4, Ray, Vector3 } from 'three';
import { Component, registerComponent } from './component';
import { prop } from './props';

/**
 * Lightweight colliders (no rigid-body simulation): overlap detection, trigger /
 * collision callbacks and queries. Boxes are tested as their world-space AABB
 * (rotated boxes are approximated), spheres and capsules are exact.
 */
let colliderUid = 0;
type Pair = [Collider, Collider, boolean];

export abstract class Collider extends Component {
  static icon = 'box-select';
  /** registered in edit mode too, so the editor can draw and edit them */
  static executeInEditMode = true;
  declare center: [number, number, number];
  declare isTrigger: boolean;
  declare layer: string;
  /** world-space bounds, updated each physics step */
  readonly bounds = new Box3();
  /** small integer id for allocation-free pair keys */
  readonly uid = ++colliderUid;
  abstract readonly shape: 'box' | 'sphere' | 'capsule';
  abstract updateWorld(): void;

  awake() {
    this.game.physics.add(this);
  }
  onDestroy() {
    this.game.physics.remove(this);
  }
}

const _v = new Vector3();
const _m = new Matrix4();

export class BoxCollider extends Collider {
  static props = {
    center: prop.vec3([0, 0, 0], { step: 0.05 }),
    size: prop.vec3([1, 1, 1], { step: 0.05 }),
    isTrigger: prop.boolean(false),
    layer: prop.string('default'),
    fit: prop.button('fitToMesh', 'Fit To Mesh'),
  };
  declare size: [number, number, number];
  readonly shape = 'box';

  updateWorld() {
    const [cx, cy, cz] = this.center;
    const [sx, sy, sz] = this.size;
    this.bounds.makeEmpty();
    _m.copy(this.object.matrixWorld);
    for (let i = 0; i < 8; i++) {
      _v.set(cx + ((i & 1 ? 1 : -1) * sx) / 2, cy + ((i & 2 ? 1 : -1) * sy) / 2, cz + ((i & 4 ? 1 : -1) * sz) / 2).applyMatrix4(_m);
      this.bounds.expandByPoint(_v);
    }
  }

  fitToMesh() {
    const b = localMeshBounds(this.object);
    if (b.isEmpty()) return;
    const c = b.getCenter(new Vector3());
    const s = b.getSize(new Vector3());
    this.center = [round(c.x), round(c.y), round(c.z)];
    this.size = [round(s.x), round(s.y), round(s.z)];
  }
}

export class SphereCollider extends Collider {
  static props = {
    center: prop.vec3([0, 0, 0], { step: 0.05 }),
    radius: prop.number(0.5, { min: 0, step: 0.05 }),
    isTrigger: prop.boolean(false),
    layer: prop.string('default'),
    fit: prop.button('fitToMesh', 'Fit To Mesh'),
  };
  declare radius: number;
  readonly shape = 'sphere';
  readonly worldCenter = new Vector3();
  worldRadius = 0;

  updateWorld() {
    this.worldCenter.set(...this.center).applyMatrix4(this.object.matrixWorld);
    this.worldRadius = this.radius * maxScale(this.object.matrixWorld);
    this.bounds.min.copy(this.worldCenter).addScalar(-this.worldRadius);
    this.bounds.max.copy(this.worldCenter).addScalar(this.worldRadius);
  }

  fitToMesh() {
    const b = localMeshBounds(this.object);
    if (b.isEmpty()) return;
    const c = b.getCenter(new Vector3());
    const s = b.getSize(new Vector3());
    this.center = [round(c.x), round(c.y), round(c.z)];
    this.radius = round(Math.max(s.x, s.y, s.z) / 2);
  }
}

export class CapsuleCollider extends Collider {
  static props = {
    center: prop.vec3([0, 0, 0], { step: 0.05 }),
    radius: prop.number(0.5, { min: 0, step: 0.05 }),
    height: prop.number(2, { min: 0, step: 0.05, tooltip: 'total height incl. caps' }),
    axis: prop.enum(['y', 'x', 'z'], 'y'),
    isTrigger: prop.boolean(false),
    layer: prop.string('default'),
    fit: prop.button('fitToMesh', 'Fit To Mesh'),
  };
  declare radius: number;
  declare height: number;
  declare axis: 'x' | 'y' | 'z';
  readonly shape = 'capsule';
  readonly a = new Vector3();
  readonly b = new Vector3();
  worldRadius = 0;

  updateWorld() {
    const half = Math.max(0, this.height / 2 - this.radius);
    const [cx, cy, cz] = this.center;
    const d = this.axis === 'x' ? [half, 0, 0] : this.axis === 'z' ? [0, 0, half] : [0, half, 0];
    const m = this.object.matrixWorld;
    this.a.set(cx - d[0], cy - d[1], cz - d[2]).applyMatrix4(m);
    this.b.set(cx + d[0], cy + d[1], cz + d[2]).applyMatrix4(m);
    this.worldRadius = this.radius * maxScale(m);
    this.bounds.makeEmpty().expandByPoint(this.a).expandByPoint(this.b);
    this.bounds.min.addScalar(-this.worldRadius);
    this.bounds.max.addScalar(this.worldRadius);
  }

  fitToMesh() {
    const b = localMeshBounds(this.object);
    if (b.isEmpty()) return;
    const c = b.getCenter(new Vector3());
    const s = b.getSize(new Vector3());
    this.center = [round(c.x), round(c.y), round(c.z)];
    const ax = s.x >= s.y && s.x >= s.z ? 'x' : s.z > s.y ? 'z' : 'y';
    this.axis = ax;
    const len = s[ax];
    const others = ax === 'x' ? [s.y, s.z] : ax === 'y' ? [s.x, s.z] : [s.x, s.y];
    this.radius = round(Math.max(...others) / 2);
    this.height = round(Math.max(len, this.radius * 2));
  }
}

registerComponent('BoxCollider', BoxCollider as any);
registerComponent('SphereCollider', SphereCollider as any);
registerComponent('CapsuleCollider', CapsuleCollider as any);

function round(v: number) {
  return Math.round(v * 1000) / 1000;
}

function maxScale(m: Matrix4) {
  const e = m.elements;
  return Math.sqrt(Math.max(e[0] * e[0] + e[1] * e[1] + e[2] * e[2], e[4] * e[4] + e[5] * e[5] + e[6] * e[6], e[8] * e[8] + e[9] * e[9] + e[10] * e[10]));
}

/** Mesh bounds in the object's local space (children included). */
export function localMeshBounds(object: { updateWorldMatrix(a: boolean, b: boolean): void; matrixWorld: Matrix4; traverse(cb: (o: any) => void): void }): Box3 {
  object.updateWorldMatrix(true, true);
  const inv = new Matrix4().copy(object.matrixWorld).invert();
  const box = new Box3();
  const tmp = new Box3();
  object.traverse((o: any) => {
    if (!o.isMesh || !o.geometry || o.userData.jamHelper) return;
    o.geometry.computeBoundingBox?.();
    if (!o.geometry.boundingBox) return;
    tmp.copy(o.geometry.boundingBox).applyMatrix4(new Matrix4().multiplyMatrices(inv, o.matrixWorld));
    box.union(tmp);
  });
  return box;
}

// ---------------------------------------------------------------- narrow phase

const _p = new Vector3();
const _q = new Vector3();

function closestOnSegment(a: Vector3, b: Vector3, p: Vector3, out: Vector3) {
  const ab = _q.subVectors(b, a);
  const len2 = ab.lengthSq();
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, _p.subVectors(p, a).dot(ab) / len2));
  return out.copy(a).addScaledVector(ab, t);
}

/** squared distance between segments p1q1 and p2q2 (Ericson, RTCD 5.1.9) */
function segSegDist2(p1: Vector3, q1: Vector3, p2: Vector3, q2: Vector3) {
  const d1 = new Vector3().subVectors(q1, p1);
  const d2 = new Vector3().subVectors(q2, p2);
  const r = new Vector3().subVectors(p1, p2);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r);
  let s = 0, t = 0;
  const EPS = 1e-9;
  if (a <= EPS && e <= EPS) return r.lengthSq();
  if (a <= EPS) {
    t = Math.min(1, Math.max(0, f / e));
  } else {
    const c = d1.dot(r);
    if (e <= EPS) {
      s = Math.min(1, Math.max(0, -c / a));
    } else {
      const b = d1.dot(d2);
      const denom = a * e - b * b;
      s = denom !== 0 ? Math.min(1, Math.max(0, (b * f - c * e) / denom)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
      else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  const c1 = p1.clone().addScaledVector(d1, s);
  const c2 = p2.clone().addScaledVector(d2, t);
  return c1.distanceToSquared(c2);
}

function boxPointDist2(box: Box3, p: Vector3) {
  return box.clampPoint(p, _v).distanceToSquared(p);
}

/** approx: closest distance from AABB to segment (iterative refinement) */
function boxSegDist2(box: Box3, a: Vector3, b: Vector3) {
  const c = box.getCenter(new Vector3());
  const onSeg = new Vector3();
  const onBox = new Vector3();
  closestOnSegment(a, b, c, onSeg);
  for (let i = 0; i < 4; i++) {
    box.clampPoint(onSeg, onBox);
    closestOnSegment(a, b, onBox, onSeg);
  }
  box.clampPoint(onSeg, onBox);
  return onBox.distanceToSquared(onSeg);
}

export function overlaps(x: Collider, y: Collider): boolean {
  if (!x.bounds.intersectsBox(y.bounds)) return false;
  if (x.shape === 'box' && y.shape === 'box') return true;
  if (x.shape === 'box') return overlapBoxWith(x as BoxCollider, y);
  if (y.shape === 'box') return overlapBoxWith(y as BoxCollider, x);
  if (x.shape === 'sphere' && y.shape === 'sphere') {
    const a = x as SphereCollider, b = y as SphereCollider;
    const r = a.worldRadius + b.worldRadius;
    return a.worldCenter.distanceToSquared(b.worldCenter) <= r * r;
  }
  if (x.shape === 'capsule' && y.shape === 'capsule') {
    const a = x as CapsuleCollider, b = y as CapsuleCollider;
    const r = a.worldRadius + b.worldRadius;
    return segSegDist2(a.a, a.b, b.a, b.b) <= r * r;
  }
  const s = (x.shape === 'sphere' ? x : y) as SphereCollider;
  const c = (x.shape === 'capsule' ? x : y) as CapsuleCollider;
  const r = s.worldRadius + c.worldRadius;
  return closestOnSegment(c.a, c.b, s.worldCenter, new Vector3()).distanceToSquared(s.worldCenter) <= r * r;
}

function overlapBoxWith(box: BoxCollider, o: Collider) {
  if (o.shape === 'sphere') {
    const s = o as SphereCollider;
    return boxPointDist2(box.bounds, s.worldCenter) <= s.worldRadius * s.worldRadius;
  }
  const c = o as CapsuleCollider;
  return boxSegDist2(box.bounds, c.a, c.b) <= c.worldRadius * c.worldRadius;
}

export interface RaycastHit {
  collider: Collider;
  distance: number;
  point: Vector3;
}

function raycastCollider(ray: Ray, c: Collider): number | null {
  if (c.shape === 'box') {
    const hit = ray.intersectBox(c.bounds, new Vector3());
    return hit ? hit.distanceTo(ray.origin) : null;
  }
  if (c.shape === 'sphere') {
    const s = c as SphereCollider;
    const hit = ray.intersectSphere({ center: s.worldCenter, radius: s.worldRadius } as any, new Vector3());
    return hit ? hit.distanceTo(ray.origin) : null;
  }
  const cap = c as CapsuleCollider;
  const onRay = new Vector3();
  const onSeg = new Vector3();
  ray.distanceSqToSegment(cap.a, cap.b, onRay, onSeg);
  const d2 = onRay.distanceToSquared(onSeg);
  const r2 = cap.worldRadius * cap.worldRadius;
  if (d2 > r2) return null;
  const t = onRay.distanceTo(ray.origin) - Math.sqrt(r2 - d2);
  return Math.max(0, t);
}

// ---------------------------------------------------------------- world

export class PhysicsWorld {
  readonly colliders = new Set<Collider>();
  // double-buffered pair maps keyed by lo*2^21+hi of collider uids (no per-frame string/Map garbage)
  private pairs = new Map<number, Pair>();
  /** overlapping pairs found by the last step (stats) */
  get pairCount() { return this.pairs.size; }
  private spare = new Map<number, Pair>();
  private ignored = new Map<string, Set<string>>();
  private list: Collider[] = [];

  add(c: Collider) { this.colliders.add(c); }
  remove(c: Collider) {
    this.colliders.delete(c);
    for (const [k, [a, b, trig]] of this.pairs) {
      if (a === c || b === c) {
        this.pairs.delete(k);
        dispatch(a, b, trig ? 'onTriggerExit' : 'onCollisionExit');
      }
    }
  }

  /** layers that never interact */
  ignore(layerA: string, layerB: string, ignore = true) {
    for (const [x, y] of [[layerA, layerB], [layerB, layerA]]) {
      let set = this.ignored.get(x);
      if (!set) this.ignored.set(x, (set = new Set()));
      ignore ? set.add(y) : set.delete(y);
    }
  }

  canCollide(a: Collider, b: Collider) {
    return !this.ignored.get(a.layer)?.has(b.layer);
  }

  /** enabled + visible colliders with fresh world bounds (reuses one array) */
  private active(): Collider[] {
    const out = this.list;
    out.length = 0;
    for (const c of this.colliders) if (c.enabled && isVisible(c.object)) { c.updateWorld(); out.push(c); }
    return out;
  }

  /** detect overlaps and dispatch callbacks (sweep-and-prune on X) */
  step() {
    const list = this.active().sort(byMinX);
    const now = this.spare;
    now.clear();
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.bounds.min.x > a.bounds.max.x) break;
        if (a.object === b.object || !this.canCollide(a, b)) continue;
        if (!overlaps(a, b)) continue;
        const key = a.uid < b.uid ? a.uid * 2097152 + b.uid : b.uid * 2097152 + a.uid;
        const trig = a.isTrigger || b.isTrigger;
        const prev = this.pairs.get(key);
        if (prev) { prev[2] = trig; now.set(key, prev); }
        else now.set(key, [a, b, trig]);
      }
    }
    const old = this.pairs;
    this.pairs = now;
    this.spare = old;
    for (const [k, p] of now) {
      if (!old.has(k)) dispatch(p[0], p[1], p[2] ? 'onTriggerEnter' : 'onCollisionEnter');
      else if (p[2]) dispatch(p[0], p[1], 'onTriggerStay');
    }
    for (const [k, p] of old) {
      if (!now.has(k)) dispatch(p[0], p[1], p[2] ? 'onTriggerExit' : 'onCollisionExit');
    }
  }

  raycast(origin: Vector3, direction: Vector3, maxDistance = Infinity, opts: { layers?: string[]; triggers?: boolean } = {}): RaycastHit | null {
    const all = this.raycastAll(origin, direction, maxDistance, opts);
    return all[0] ?? null;
  }

  raycastAll(origin: Vector3, direction: Vector3, maxDistance = Infinity, opts: { layers?: string[]; triggers?: boolean } = {}): RaycastHit[] {
    const ray = new Ray(origin.clone(), direction.clone().normalize());
    const hits: RaycastHit[] = [];
    for (const c of this.active().slice()) {
      if (opts.layers && !opts.layers.includes(c.layer)) continue;
      if (c.isTrigger && opts.triggers === false) continue;
      const d = raycastCollider(ray, c);
      if (d !== null && d <= maxDistance) hits.push({ collider: c, distance: d, point: ray.at(d, new Vector3()) });
    }
    return hits.sort((a, b) => a.distance - b.distance);
  }

  overlapSphere(center: Vector3, radius: number, opts: { layers?: string[] } = {}): Collider[] {
    const box = new Box3(center.clone().addScalar(-radius), center.clone().addScalar(radius));
    return this.active().filter((c) => {
      if (opts.layers && !opts.layers.includes(c.layer)) return false;
      if (!c.bounds.intersectsBox(box)) return false;
      if (c.shape === 'box') return boxPointDist2(c.bounds, center) <= radius * radius;
      if (c.shape === 'sphere') {
        const s = c as SphereCollider;
        const r = s.worldRadius + radius;
        return s.worldCenter.distanceToSquared(center) <= r * r;
      }
      const cap = c as CapsuleCollider;
      const r = cap.worldRadius + radius;
      return closestOnSegment(cap.a, cap.b, center, new Vector3()).distanceToSquared(center) <= r * r;
    });
  }

  overlapBox(center: Vector3, halfExtents: Vector3, opts: { layers?: string[] } = {}): Collider[] {
    const box = new Box3(center.clone().sub(halfExtents), center.clone().add(halfExtents));
    return this.active().filter((c) => {
      if (opts.layers && !opts.layers.includes(c.layer)) return false;
      if (!c.bounds.intersectsBox(box)) return false;
      if (c.shape === 'box') return true;
      if (c.shape === 'sphere') {
        const s = c as SphereCollider;
        return boxPointDist2(box, s.worldCenter) <= s.worldRadius * s.worldRadius;
      }
      const cap = c as CapsuleCollider;
      return boxSegDist2(box, cap.a, cap.b) <= cap.worldRadius * cap.worldRadius;
    });
  }

  clear() {
    this.colliders.clear();
    this.pairs.clear();
    this.spare.clear();
    this.list.length = 0;
  }
}

const byMinX = (a: Collider, b: Collider) => a.bounds.min.x - b.bounds.min.x;

function isVisible(o: { visible: boolean; parent: any }) {
  for (let p: any = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

type Cb = 'onTriggerEnter' | 'onTriggerStay' | 'onTriggerExit' | 'onCollisionEnter' | 'onCollisionExit';

function dispatch(a: Collider, b: Collider, cb: Cb) {
  for (const comp of a.game.componentsOf(a.object)) if (comp.enabled) (comp as any)[cb]?.(b);
  for (const comp of b.game.componentsOf(b.object)) if (comp.enabled) (comp as any)[cb]?.(a);
}
