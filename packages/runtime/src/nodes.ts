import {
  Euler,
  AmbientLight,
  AnimationClip,
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  SphereGeometry,
  SpotLight,
  Sprite,
  SpriteMaterial,
} from 'three';
import { prop, resolveProps, type PropSchema } from './props';
import { instantiateModel, loadTexture } from './assets';
import type { NodeData, NodeType, PrefabData } from './types';

/** Inspector schema for each built-in node type (single source for runtime + editor). */
export const NODE_SCHEMAS: Record<NodeType, PropSchema> = {
  empty: {},
  marker: {
    color: prop.color('#ffcc33'),
    shape: prop.enum(['diamond', 'flag', 'sphere', 'arrow'], 'diamond'),
    size: prop.number(0.5, { min: 0.05, step: 0.05 }),
  },
  model: {
    src: prop.asset('model'),
    castShadow: prop.boolean(true),
    receiveShadow: prop.boolean(true),
    animation: prop.string('', { tooltip: 'autoplay clip name (empty = none)' }),
    m_override: prop.group('Material Override'),
    overrideColor: prop.boolean(false),
    color: prop.color('#ffffff'),
    flatShading: prop.boolean(false),
    emissive: prop.color('#000000'),
    emissiveIntensity: prop.number(1, { min: 0, step: 0.1 }),
  },
  primitive: {
    shape: prop.enum(['box', 'sphere', 'plane', 'cylinder', 'capsule', 'cone'], 'box'),
    color: prop.color('#c8c8c8'),
    roughness: prop.number(0.8, { min: 0, max: 1, step: 0.01 }),
    metalness: prop.number(0, { min: 0, max: 1, step: 0.01 }),
    emissive: prop.color('#000000'),
    flatShading: prop.boolean(false),
    unlit: prop.boolean(false),
    castShadow: prop.boolean(true),
    receiveShadow: prop.boolean(true),
  },
  light: {
    kind: prop.enum(['directional', 'point', 'spot', 'hemisphere', 'ambient'], 'directional'),
    color: prop.color('#ffffff'),
    intensity: prop.number(2, { min: 0, step: 0.1 }),
    groundColor: prop.color('#444444', { tooltip: 'hemisphere only' }),
    distance: prop.number(0, { min: 0, tooltip: 'point/spot, 0 = infinite' }),
    angle: prop.number(30, { min: 1, max: 89, tooltip: 'spot cone angle (deg)' }),
    penumbra: prop.number(0.2, { min: 0, max: 1, step: 0.01 }),
    castShadow: prop.boolean(true),
    shadowSize: prop.number(15, { min: 1, tooltip: 'directional shadow area' }),
  },
  camera: {
    projection: prop.enum(['perspective', 'orthographic'], 'perspective'),
    fov: prop.number(50, { min: 5, max: 150 }),
    size: prop.number(6, { min: 0.1, step: 0.1, tooltip: 'orthographic half height' }),
    near: prop.number(0.1, { min: 0.001, step: 0.01 }),
    far: prop.number(200, { min: 1 }),
  },
  sprite: {
    texture: prop.asset('texture'),
    color: prop.color('#ffffff'),
    billboard: prop.boolean(true),
    pixelArt: prop.boolean(true),
    ppu: prop.number(32, { min: 1, tooltip: 'pixels per unit' }),
  },
  prefab: {},
};

export interface BuildContext {
  prefabs?: Record<string, PrefabData>;
  pending: Promise<unknown>[];
  /** called for every node object created (game binds components here) */
  onNode?: (obj: Object3D, node: NodeData) => void;
  editMode?: boolean;
}

const geomCache = new Map<string, BufferGeometry>();
function geometry(shape: string): BufferGeometry {
  let g = geomCache.get(shape);
  if (!g) {
    switch (shape) {
      case 'sphere': g = new SphereGeometry(0.5, 32, 16); break;
      case 'plane': g = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2); break;
      case 'cylinder': g = new CylinderGeometry(0.5, 0.5, 1, 24); break;
      case 'capsule': g = new CapsuleGeometry(0.5, 1, 6, 16); break;
      case 'cone': g = new ConeGeometry(0.5, 1, 24); break;
      default: g = new BoxGeometry(1, 1, 1);
    }
    geomCache.set(shape, g);
  }
  return g;
}

export function applyTransform(obj: Object3D, node: Pick<NodeData, 'position' | 'rotation' | 'scale'>) {
  const p = node.position ?? [0, 0, 0];
  const r = node.rotation ?? [0, 0, 0];
  const s = node.scale ?? [1, 1, 1];
  obj.position.set(p[0], p[1], p[2]);
  obj.rotation.set(r[0] * MathUtils.DEG2RAD, r[1] * MathUtils.DEG2RAD, r[2] * MathUtils.DEG2RAD, EULER_ORDER);
  obj.scale.set(s[0], s[1], s[2]);
}

/**
 * Rotation order used for stored degrees. 'YXZ' (yaw → pitch → roll) is Unity's convention, so a
 * camera aimed by yaw/pitch shows Z = 0 instead of a confusing roll value.
 */
export const EULER_ORDER = 'YXZ' as const;
const _e = new Euler();

export function readTransform(obj: Object3D) {
  const round = (v: number) => Math.round(v * 10000) / 10000;
  const e = _e.setFromQuaternion(obj.quaternion, EULER_ORDER);
  return {
    position: [round(obj.position.x), round(obj.position.y), round(obj.position.z)] as [number, number, number],
    rotation: [round(e.x * MathUtils.RAD2DEG), round(e.y * MathUtils.RAD2DEG), round(e.z * MathUtils.RAD2DEG)] as [number, number, number],
    scale: [round(obj.scale.x), round(obj.scale.y), round(obj.scale.z)] as [number, number, number],
  };
}

/** mark a GPU resource as owned by one node, so disposeObject() may free it (shared/cached ones are left alone) */
function own<T extends { userData: Record<string, any> }>(r: T): T {
  r.userData.jamOwned = true;
  return r;
}

/**
 * Free GPU resources owned by an object subtree: light shadow maps, per-node materials and
 * geometries. Cached primitive geometry and GLTF-shared resources are not touched.
 */
export function disposeObject(root: Object3D) {
  root.traverse((o: any) => {
    if (o.isLight) o.dispose?.();
    if (o.geometry?.userData?.jamOwned) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) if (m.userData?.jamOwned) m.dispose();
  });
}

/** Create the Object3D for a single node (without children). */
function createObject(node: NodeData, ctx: BuildContext): Object3D {
  const p: any = resolveProps(NODE_SCHEMAS[node.type] ?? {}, node.props);
  switch (node.type) {
    case 'primitive': {
      const mat = p.unlit
        ? new MeshBasicMaterial({ color: p.color })
        : new MeshStandardMaterial({
            color: p.color,
            roughness: p.roughness,
            metalness: p.metalness,
            emissive: new Color(p.emissive),
            flatShading: p.flatShading,
          });
      if (p.shape === 'plane') mat.side = DoubleSide;
      own(mat);
      const m = new Mesh(geometry(p.shape), mat);
      m.castShadow = p.castShadow;
      m.receiveShadow = p.receiveShadow;
      return m;
    }
    case 'model': {
      const root = new Object3D();
      if (p.src) {
        ctx.pending.push(
          instantiateModel(p.src)
            .then(({ object, animations }) => {
              object.name = '__model';
              object.userData.jamInternal = true;
              object.traverse((o: any) => {
                if (o.isMesh) {
                  o.castShadow = p.castShadow;
                  o.receiveShadow = p.receiveShadow;
                  if (p.overrideColor || p.flatShading || p.emissive !== '#000000') {
                    const src = Array.isArray(o.material) ? o.material : [o.material];
                    const mats = src.map((mm: any) => {
                      const c = mm.clone();
                      if (p.overrideColor && c.color) c.color.set(p.color);
                      if (p.flatShading) c.flatShading = true;
                      if (c.emissive && p.emissive !== '#000000') {
                        c.emissive.set(p.emissive);
                        c.emissiveIntensity = p.emissiveIntensity;
                      }
                      c.needsUpdate = true;
                      return own(c);
                    });
                    o.material = Array.isArray(o.material) ? mats : mats[0];
                  }
                }
              });
              root.add(object);
              root.userData.animations = animations as AnimationClip[];
              root.dispatchEvent({ type: 'model-loaded' } as any);
            })
            .catch((e) => console.warn(`[jam] model load failed: ${p.src}`, e)),
        );
      }
      return root;
    }
    case 'light': {
      let l: Object3D;
      switch (p.kind) {
        case 'point': {
          const pl = new PointLight(p.color, p.intensity, p.distance);
          pl.castShadow = p.castShadow;
          l = pl;
          break;
        }
        case 'spot': {
          const sl = new SpotLight(p.color, p.intensity, p.distance, p.angle * MathUtils.DEG2RAD, p.penumbra);
          sl.castShadow = p.castShadow;
          // spot points down its local -Z: target follows the light
          sl.target.position.set(0, 0, -1);
          sl.add(sl.target);
          l = sl;
          break;
        }
        case 'hemisphere':
          l = new HemisphereLight(p.color, p.groundColor, p.intensity);
          break;
        case 'ambient':
          l = new AmbientLight(p.color, p.intensity);
          break;
        default: {
          const dl = new DirectionalLight(p.color, p.intensity);
          dl.castShadow = p.castShadow;
          const s = p.shadowSize;
          Object.assign(dl.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 0.1, far: s * 6 });
          dl.shadow.mapSize.set(2048, 2048);
          dl.shadow.bias = -0.0005;
          dl.shadow.normalBias = 0.02;
          // directional shines along local -Z (rotate the node to aim it)
          dl.target.position.set(0, 0, -1);
          dl.add(dl.target);
          l = dl;
        }
      }
      return l;
    }
    case 'camera': {
      const cam =
        p.projection === 'orthographic'
          ? new OrthographicCamera(-p.size, p.size, p.size, -p.size, p.near, p.far)
          : new PerspectiveCamera(p.fov, 1, p.near, p.far);
      cam.userData.orthoSize = p.size;
      return cam;
    }
    case 'sprite': {
      const color = new Color(p.color);
      if (p.billboard) {
        const s = new Sprite(own(new SpriteMaterial({ color, transparent: true })));
        if (p.texture)
          ctx.pending.push(
            loadTexture(p.texture, p.pixelArt).then((t) => {
              s.material.map = t;
              s.material.needsUpdate = true;
              const img: any = t.image;
              s.scale.set(img.width / p.ppu, img.height / p.ppu, 1);
            }).catch((e) => console.warn(`[jam] texture load failed: ${p.texture}`, e)),
          );
        const wrap = new Object3D();
        s.userData.jamInternal = true;
        wrap.add(s);
        return wrap;
      }
      const m = new Mesh(own(new PlaneGeometry(1, 1)), own(new MeshBasicMaterial({ color, transparent: true, side: DoubleSide, alphaTest: 0.01 })));
      if (p.texture)
        ctx.pending.push(
          loadTexture(p.texture, p.pixelArt).then((t) => {
            (m.material as MeshBasicMaterial).map = t;
            (m.material as MeshBasicMaterial).needsUpdate = true;
            const img: any = t.image;
            m.geometry.dispose();
            m.geometry = own(new PlaneGeometry(img.width / p.ppu, img.height / p.ppu));
          }).catch((e) => console.warn(`[jam] texture load failed: ${p.texture}`, e)),
        );
      return m;
    }
    case 'prefab':
    case 'marker':
    case 'empty':
    default:
      return new Object3D();
  }
}

/** Expand a prefab instance node into a concrete node tree (overrides applied). */
export function expandPrefab(node: NodeData, prefabs: Record<string, PrefabData> | undefined): NodeData | null {
  const pf = node.src ? prefabs?.[node.src] : undefined;
  if (!pf) return null;
  const root: NodeData = structuredClone(pf.root);
  const byId = new Map<string, NodeData>();
  const walk = (n: NodeData) => {
    byId.set(n.id, n);
    n.children?.forEach(walk);
  };
  walk(root);
  for (const [key, value] of Object.entries(node.overrides ?? {})) {
    const dot = key.indexOf('.');
    const target = byId.get(key.slice(0, dot));
    if (!target) continue;
    setPath(target, key.slice(dot + 1), value);
  }
  return root;
}

export function setPath(obj: any, path: string, value: unknown) {
  const parts = path.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    o[parts[i]] ??= {};
    o = o[parts[i]];
  }
  o[parts[parts.length - 1]] = value;
}

export function getPath(obj: any, path: string): unknown {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

/** Build a node subtree. */
export function buildNode(node: NodeData, ctx: BuildContext): Object3D {
  const obj = createObject(node, ctx);
  obj.name = node.name;
  obj.userData.jamId = node.id;
  obj.userData.jamType = node.type;
  obj.userData.jamTags = node.tags ?? [];
  obj.visible = node.active !== false;
  applyTransform(obj, node);

  if (node.type === 'prefab') {
    const expanded = expandPrefab(node, ctx.prefabs);
    if (expanded) {
      // the instance node carries the placement; the prefab root keeps its own transform as a local offset
      const inner = buildNode(expanded, ctx);
      inner.userData.jamPrefabInner = true;
      obj.add(inner);
    } else if (node.src) {
      console.warn(`[jam] prefab not found: ${node.src}`);
    }
  }

  ctx.onNode?.(obj, node);
  for (const child of node.children ?? []) obj.add(buildNode(child, ctx));
  return obj;
}
