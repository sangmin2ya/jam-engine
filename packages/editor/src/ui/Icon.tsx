import { icons, type LucideProps } from 'lucide-react';

const toPascal = (s: string) => s.replace(/(^|-)(\w)/g, (_m, _d, c: string) => c.toUpperCase());

/** lucide icon by kebab-case or PascalCase name */
export function Icon({ name, size = 14, ...rest }: { name: string } & LucideProps) {
  const C = (icons as any)[toPascal(name)] ?? (icons as any)[name] ?? icons.Circle;
  return <C size={size} strokeWidth={1.8} {...rest} />;
}

export const NODE_ICONS: Record<string, { icon: string; color: string }> = {
  empty: { icon: 'move-3d', color: '#c0c6d4' },
  model: { icon: 'box', color: '#8fd3ff' },
  primitive: { icon: 'shapes', color: '#a5e07a' },
  light: { icon: 'lightbulb', color: '#ffd866' },
  camera: { icon: 'video', color: '#c79bff' },
  sprite: { icon: 'image', color: '#ff9fd0' },
  marker: { icon: 'map-pin', color: '#ff7a8a' },
  prefab: { icon: 'package', color: '#5cc8ff' },
};

export const LIVE_ICONS: Record<string, { icon: string; color: string }> = {
  Mesh: { icon: 'box', color: '#8fd3ff' },
  SkinnedMesh: { icon: 'person-standing', color: '#8fd3ff' },
  Group: { icon: 'folder', color: '#c0c6d4' },
  Object3D: { icon: 'move-3d', color: '#c0c6d4' },
  Bone: { icon: 'bone', color: '#888' },
  PerspectiveCamera: { icon: 'video', color: '#c79bff' },
  OrthographicCamera: { icon: 'video', color: '#c79bff' },
  DirectionalLight: { icon: 'sun', color: '#ffd866' },
  PointLight: { icon: 'lightbulb', color: '#ffd866' },
  SpotLight: { icon: 'flashlight', color: '#ffd866' },
  HemisphereLight: { icon: 'cloud-sun', color: '#ffd866' },
  AmbientLight: { icon: 'sun-dim', color: '#ffd866' },
  Sprite: { icon: 'image', color: '#ff9fd0' },
  Points: { icon: 'sparkles', color: '#ff9fd0' },
  Line: { icon: 'spline', color: '#aaa' },
  LineSegments: { icon: 'spline', color: '#aaa' },
};

export const FILE_ICONS: Record<string, { icon: string; color: string }> = {
  dir: { icon: 'folder', color: '#e3b55a' },
  scene: { icon: 'clapperboard', color: '#7fb4ff' },
  prefab: { icon: 'package', color: '#5cc8ff' },
  model: { icon: 'box', color: '#8fd3ff' },
  texture: { icon: 'image', color: '#ff9fd0' },
  palette: { icon: 'palette', color: '#ffb547' },
  audio: { icon: 'music', color: '#a5e07a' },
  json: { icon: 'braces', color: '#c0c6d4' },
  script: { icon: 'file-code', color: '#e8e06a' },
  shader: { icon: 'sparkles', color: '#c79bff' },
  other: { icon: 'file', color: '#888' },
};
