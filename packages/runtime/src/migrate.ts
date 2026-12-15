// Scene/prefab file format migrations.
//   v1 → v2: node rotations were stored as XYZ-order Euler degrees; v2 stores YXZ (Unity-style
//   yaw → pitch → roll). The same orientation is re-expressed, so existing scenes look unchanged.
// dependency-free (no three.js) so the editor bundle can import it via '@jam/runtime/migrate'
import type { NodeData, PrefabData, SceneData } from './types';

export const FORMAT_VERSION = 2;
const D2R = Math.PI / 180;

/** XYZ-order Euler degrees → the same orientation as YXZ-order degrees (via the rotation matrix) */
export function xyzToYxz(r: [number, number, number]): [number, number, number] {
  if (!r[0] && !r[1] && !r[2]) return r;
  if ((r[0] ? 1 : 0) + (r[1] ? 1 : 0) + (r[2] ? 1 : 0) === 1) return r; // single-axis: identical in both orders
  const a = Math.cos(r[0] * D2R), b = Math.sin(r[0] * D2R);
  const c = Math.cos(r[1] * D2R), d = Math.sin(r[1] * D2R);
  const e = Math.cos(r[2] * D2R), f = Math.sin(r[2] * D2R);
  // rotation matrix of Euler XYZ (same as three's makeRotationFromEuler)
  const m11 = c * e, m12 = -c * f, m13 = d;
  const m21 = a * f + b * e * d, m22 = a * e - b * f * d, m23 = -b * c;
  const m31 = b * f - a * e * d, m33 = a * c;
  // decompose as YXZ (same as three's Euler.setFromRotationMatrix 'YXZ')
  const x = Math.asin(-Math.min(1, Math.max(-1, m23)));
  let y: number, z: number;
  if (Math.abs(m23) < 0.9999999) { y = Math.atan2(m13, m33); z = Math.atan2(m21, m22); }
  else { y = Math.atan2(-m31, m11); z = 0; }
  const deg = (v: number) => Math.round((v / D2R) * 10000) / 10000 + 0;
  return [deg(x), deg(y), deg(z)];
}

function migrateNodes(nodes: NodeData[] | undefined) {
  for (const n of nodes ?? []) {
    if (n.rotation) n.rotation = xyzToYxz(n.rotation);
    if (n.overrides) for (const k of Object.keys(n.overrides)) if (k.endsWith('.rotation') && Array.isArray(n.overrides[k])) n.overrides[k] = xyzToYxz(n.overrides[k] as any);
    migrateNodes(n.children);
  }
}

/** upgrade a scene in place; returns true if it changed */
export function migrateScene(s: SceneData): boolean {
  if ((s.version ?? 1) >= FORMAT_VERSION) return false;
  migrateNodes(s.nodes);
  s.version = FORMAT_VERSION;
  return true;
}

export function migratePrefab(p: PrefabData): boolean {
  if ((p.version ?? 1) >= FORMAT_VERSION) return false;
  if (p.root) migrateNodes([p.root]);
  p.version = FORMAT_VERSION;
  return true;
}
