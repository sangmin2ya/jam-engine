import { prop, type PropSchema } from '../props';

/**
 * A post-processing pass. The fragment shader gets these for free:
 *   uniform sampler2D tDiffuse;   // previous pass output (display/sRGB space)
 *   uniform sampler2D tDepth;     // scene depth (if needsDepth)
 *   uniform sampler2D tNormal;    // view-space normals (if needsNormal)
 *   uniform vec2 resolution;      // render target size in pixels
 *   uniform float time;
 *   varying vec2 vUv;
 *   float linearDepth(vec2 uv);   // view-space distance (if needsDepth)
 *   vec3 readNormal(vec2 uv);     // -1..1 (if needsNormal)
 * plus one uniform per param, named after the param key
 * (number->float, boolean->bool, color->vec3, vec2/vec3, enum->int index).
 */
export interface PassDefinition {
  name: string;
  label?: string;
  description?: string;
  params: PropSchema;
  fragment?: string;
  needsDepth?: boolean;
  needsNormal?: boolean;
  /** pass changes the scene render resolution (pixelate). return scale factor (<=1) */
  renderScale?: (params: Record<string, any>) => number;
  /** custom uniform setup (called each frame) */
  setUniforms?: (uniforms: Record<string, { value: any }>, params: Record<string, any>) => void;
  /** extra uniforms not derived from params */
  extraUniforms?: Record<string, { value: any }>;
  /**
   * draw an inverted hull into the scene target right after the scene render (outline mode "hull").
   * width is in target pixels when pixels is true, otherwise in world units.
   */
  sceneHull?: (params: Record<string, any>) => { color: string; width: number; pixels: boolean } | null;
}

const passRegistry = new Map<string, PassDefinition>();
const listeners = new Set<() => void>();

export function definePass(def: PassDefinition): PassDefinition {
  passRegistry.set(def.name, def);
  listeners.forEach((l) => l());
  return def;
}

/** register every exported PassDefinition of a module (used by virtual:jam/project) */
export function registerPassModule(mod: Record<string, unknown>) {
  for (const v of Object.values(mod)) {
    if (v && typeof v === 'object' && 'name' in v && 'params' in v && ('fragment' in v || 'renderScale' in v)) {
      passRegistry.set((v as PassDefinition).name, v as PassDefinition);
    }
  }
  listeners.forEach((l) => l());
}

export function getPass(name: string) {
  return passRegistry.get(name);
}
export function listPasses() {
  return [...passRegistry.values()];
}
export function onPassRegistryChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---------------------------------------------------------------- palettes

export const PALETTES: Record<string, string[]> = {
  'pico-8': ['#000000', '#1d2b53', '#7e2553', '#008751', '#ab5236', '#5f574f', '#c2c3c7', '#fff1e8', '#ff004d', '#ffa300', '#ffec27', '#00e436', '#29adff', '#83769c', '#ff77a8', '#ffccaa'],
  'sweetie-16': ['#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179', '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#333c57'],
  gameboy: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f'],
  '1bit': ['#000000', '#ffffff'],
  grayscale8: ['#000000', '#242424', '#494949', '#6d6d6d', '#929292', '#b6b6b6', '#dbdbdb', '#ffffff'],
};

export const MAX_PALETTE = 64;

export function parsePalette(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/#?([0-9a-fA-F]{6})\b/g)) out.push('#' + m[1].toLowerCase());
  return out.slice(0, MAX_PALETTE);
}

// ---------------------------------------------------------------- built-ins

definePass({
  name: 'pixelate',
  label: 'Pixelate',
  description: 'Renders the scene at low resolution and upscales with nearest filtering. Position in the stack does not matter.',
  params: {
    pixelSize: prop.number(4, { min: 1, max: 16, step: 1, tooltip: 'screen pixels per art pixel' }),
    snapCamera: prop.boolean(true, { tooltip: 'snap orthographic camera to the pixel grid (removes shimmering)' }),
  },
  renderScale: (p) => 1 / Math.max(1, Math.round(p.pixelSize)),
});

const OUTLINE_MODES = ['edges', 'silhouette', 'expand', 'hull'];

definePass({
  name: 'outline',
  label: 'Outline',
  description:
    'edges: depth + normal edges, inner lines too. silhouette: only the outermost contour against the background. ' +
    'expand: a round stroke grown outward from every nearer object. hull: inverted hull, meshes pushed out along their normals and drawn back-face only.',
  needsDepth: true,
  needsNormal: true,
  params: {
    mode: prop.enum(OUTLINE_MODES, 'edges', { tooltip: 'edges · silhouette (outermost only) · expand (grow outward) · hull (extrude along normals)' }),
    outlineColor: prop.color('#14101e'),
    outlineStrength: prop.number(1, { min: 0, max: 1, step: 0.01, when: { mode: ['edges', 'silhouette', 'expand'] } }),
    thickness: prop.number(1, { min: 1, max: 8, step: 1, tooltip: 'pixels (of the pixelated image when Pixelate is on)' }),
    depthThreshold: prop.number(0.05, { min: 0, max: 1, step: 0.005, tooltip: 'relative depth jump to count as an edge', when: { mode: ['edges', 'expand'] } }),
    hullSpace: prop.enum(['pixels', 'world'], 'pixels', { tooltip: 'pixels: constant width on screen · world: width in world units (thinner far away)', when: { mode: ['hull'] } }),
    hullWidth: prop.number(0.03, { min: 0, max: 1, step: 0.005, tooltip: 'world units', when: { mode: ['hull'], hullSpace: ['world'] } }),
    innerStrength: prop.number(0.2, { min: -1, max: 1, step: 0.01, tooltip: '+ brighten / - darken creases' }),
    normalThreshold: prop.number(0.4, { min: 0, max: 2, step: 0.01 }),
  },
  sceneHull: (p) =>
    p.mode === 'hull' ? { color: p.outlineColor, pixels: p.hullSpace !== 'world', width: p.hullSpace === 'world' ? p.hullWidth : p.thickness } : null,
  fragment: /* glsl */ `
    bool isBackground(vec2 uv) { return texture2D(tDepth, uv).x >= 0.99999; }
    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec2 texel = 1.0 / resolution;
      float d = linearDepth(vUv);
      vec3 n = readNormal(vUv);
      bool bg = isBackground(vUv);
      float edge = 0.0;
      if (mode == 0) {
        // nearer pixel of a depth jump draws the line (sits on the object)
        vec2 px = thickness * texel;
        vec2 offs[4];
        offs[0] = vec2(px.x, 0.0); offs[1] = vec2(-px.x, 0.0); offs[2] = vec2(0.0, px.y); offs[3] = vec2(0.0, -px.y);
        for (int i = 0; i < 4; i++) {
          float dn = linearDepth(vUv + offs[i]);
          if ((dn - d) / max(d, 1e-4) > depthThreshold) edge = 1.0;
        }
      } else if (mode == 1 || mode == 2) {
        // round kernel: background (silhouette) or farther pixels (expand) next to an object get the stroke
        float r = thickness + 0.5;
        for (int y = -8; y <= 8; y++) {
          for (int x = -8; x <= 8; x++) {
            vec2 o = vec2(float(x), float(y));
            if (dot(o, o) > r * r || (x == 0 && y == 0)) continue;
            vec2 uv = vUv + o * texel;
            if (isBackground(uv)) continue;
            if (mode == 1) { if (bg) edge = 1.0; }
            else if (bg || (d - linearDepth(uv)) / max(d, 1e-4) > depthThreshold) edge = 1.0;
          }
        }
      }
      // inner creases (all modes)
      float nEdge = 0.0;
      if (!bg && innerStrength != 0.0) {
        // same sampling as before the modes existed, so saved 'edges' pipelines look identical
        vec2 px = (mode == 0 ? thickness : 1.0) * texel;
        float dt = mode == 0 || mode == 2 ? depthThreshold : 0.05;
        vec2 offs[4];
        offs[0] = vec2(px.x, 0.0); offs[1] = vec2(-px.x, 0.0); offs[2] = vec2(0.0, px.y); offs[3] = vec2(0.0, -px.y);
        for (int i = 0; i < 4; i++) {
          vec3 nn = readNormal(vUv + offs[i]);
          float dn = linearDepth(vUv + offs[i]);
          if (distance(n, nn) > normalThreshold && abs(dn - d) / max(d, 1e-4) < dt && dot(nn - n, vec3(1.0)) > 0.0) nEdge = 1.0;
        }
      }
      vec3 col = base.rgb;
      if (edge > 0.0) col = mix(col, outlineColor, outlineStrength);
      else if (nEdge > 0.0) col = innerStrength >= 0.0 ? mix(col, vec3(1.0), innerStrength) : mix(col, vec3(0.0), -innerStrength);
      gl_FragColor = vec4(col, base.a);
    }`,
});

definePass({
  name: 'palette',
  label: 'Palette',
  description: 'Quantizes colors to a fixed palette, with optional ordered dithering.',
  params: {
    palette: prop.enum([...Object.keys(PALETTES), 'custom'], 'sweetie-16'),
    customColors: prop.string('#000000 #ffffff', { tooltip: 'hex colors (palette = custom)' }),
    dither: prop.enum(['none', 'bayer2', 'bayer4', 'bayer8'], 'bayer4'),
    ditherStrength: prop.number(0.3, { min: 0, max: 1, step: 0.01 }),
    perceptual: prop.boolean(true, { tooltip: 'match colors in OKLab instead of RGB' }),
    mixAmount: prop.number(1, { min: 0, max: 1, step: 0.01, tooltip: 'blend with original' }),
  },
  extraUniforms: {
    paletteColors: { value: Array.from({ length: MAX_PALETTE }, () => [0, 0, 0]).flat() },
    paletteCount: { value: 2 },
  },
  setUniforms(u, p) {
    // runs every frame: only rebuild the colour table when the palette selection actually changes
    const key = p.palette === 'custom' ? 'custom:' + (p.customColors ?? '') : p.palette;
    const pc = u.paletteColors as { value: any; userKey?: string };
    if (pc.userKey === key) return;
    pc.userKey = key;
    const list = p.palette === 'custom' ? parsePalette(p.customColors ?? '') : PALETTES[p.palette] ?? PALETTES['sweetie-16'];
    const flat = (u.paletteColors.value instanceof Float32Array ? u.paletteColors.value : new Float32Array(MAX_PALETTE * 3)) as Float32Array;
    flat.fill(0);
    list.forEach((hex, i) => {
      const n = parseInt(hex.slice(1), 16);
      flat[i * 3] = ((n >> 16) & 255) / 255;
      flat[i * 3 + 1] = ((n >> 8) & 255) / 255;
      flat[i * 3 + 2] = (n & 255) / 255;
    });
    u.paletteColors.value = flat;
    u.paletteCount.value = Math.max(1, list.length);
  },
  fragment: /* glsl */ `
    uniform vec3 paletteColors[${MAX_PALETTE}];
    uniform int paletteCount;

    float bayer2(vec2 p) { p = mod(floor(p), 2.0); return (p.x * 2.0 + p.y * 3.0 - 4.0 * p.x * p.y) / 4.0; }
    float bayer4(vec2 p) { return bayer2(p * 0.5) * 0.25 + bayer2(p); }
    float bayer8(vec2 p) { return bayer4(p * 0.5) * 0.25 + bayer2(p); }

    vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
    vec3 oklab(vec3 c) {
      c = toLinear(c);
      float l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
      float m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
      float s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
      l = pow(l, 1.0 / 3.0); m = pow(m, 1.0 / 3.0); s = pow(s, 1.0 / 3.0);
      return vec3(0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
                  1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
                  0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s);
    }

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 c = base.rgb;
      vec2 fc = gl_FragCoord.xy;
      float t = 0.5;
      if (dither == 1) t = bayer2(fc);
      else if (dither == 2) t = bayer4(fc);
      else if (dither == 3) t = bayer8(fc);
      if (dither > 0) c += (t - 0.5) * ditherStrength * 0.5;
      c = clamp(c, 0.0, 1.0);
      vec3 key = perceptual ? oklab(c) : c;
      float best = 1e9;
      vec3 outc = paletteColors[0];
      for (int i = 0; i < ${MAX_PALETTE}; i++) {
        if (i >= paletteCount) break;
        vec3 pc = paletteColors[i];
        vec3 k = perceptual ? oklab(pc) : pc;
        vec3 dv = key - k;
        float dist = dot(dv, dv);
        if (dist < best) { best = dist; outc = pc; }
      }
      gl_FragColor = vec4(mix(base.rgb, outc, mixAmount), base.a);
    }`,
});

definePass({
  name: 'posterize',
  label: 'Posterize',
  params: { levels: prop.number(6, { min: 2, max: 32, step: 1 }) },
  fragment: /* glsl */ `
    void main() {
      vec4 b = texture2D(tDiffuse, vUv);
      gl_FragColor = vec4(floor(b.rgb * levels + 0.5) / levels, b.a);
    }`,
});

definePass({
  name: 'colorAdjust',
  label: 'Color Adjust',
  params: {
    brightness: prop.number(0, { min: -1, max: 1, step: 0.01 }),
    contrast: prop.number(1, { min: 0, max: 3, step: 0.01 }),
    saturation: prop.number(1, { min: 0, max: 3, step: 0.01 }),
    tint: prop.color('#ffffff'),
    tintStrength: prop.number(0, { min: 0, max: 1, step: 0.01 }),
  },
  fragment: /* glsl */ `
    void main() {
      vec4 b = texture2D(tDiffuse, vUv);
      vec3 c = b.rgb + brightness;
      c = (c - 0.5) * contrast + 0.5;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, saturation);
      c = mix(c, c * tint, tintStrength);
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), b.a);
    }`,
});

definePass({
  name: 'bloom',
  label: 'Bloom',
  description: 'Cheap single-pass bloom (best at low/pixelated resolutions).',
  params: {
    threshold: prop.number(0.75, { min: 0, max: 1, step: 0.01 }),
    strength: prop.number(0.6, { min: 0, max: 3, step: 0.01 }),
    radius: prop.number(4, { min: 1, max: 16, step: 0.5, tooltip: 'in pixels' }),
  },
  fragment: /* glsl */ `
    vec3 bright(vec2 uv) {
      vec3 c = texture2D(tDiffuse, uv).rgb;
      float l = max(c.r, max(c.g, c.b));
      return c * smoothstep(threshold, threshold + 0.1, l);
    }
    void main() {
      vec4 b = texture2D(tDiffuse, vUv);
      vec3 acc = vec3(0.0);
      float wsum = 0.0;
      for (int x = -3; x <= 3; x++) {
        for (int y = -3; y <= 3; y++) {
          vec2 o = vec2(float(x), float(y));
          float w = exp(-dot(o, o) / 8.0);
          acc += bright(vUv + o * (radius / 3.0) / resolution) * w;
          wsum += w;
        }
      }
      gl_FragColor = vec4(b.rgb + acc / wsum * strength, b.a);
    }`,
});

definePass({
  name: 'vignette',
  label: 'Vignette',
  params: {
    intensity: prop.number(0.35, { min: 0, max: 1, step: 0.01 }),
    smoothness: prop.number(0.5, { min: 0.01, max: 1, step: 0.01 }),
    color: prop.color('#000000'),
  },
  fragment: /* glsl */ `
    void main() {
      vec4 b = texture2D(tDiffuse, vUv);
      float d = distance(vUv, vec2(0.5)) * 1.414;
      float v = smoothstep(1.0 - smoothness, 1.0, d) * intensity;
      gl_FragColor = vec4(mix(b.rgb, color, v), b.a);
    }`,
});
