import { nanoid } from 'nanoid';
import type { Keyframe, KeyframeEasing, KeyProp, Layer, LayerType } from '../types/document';
import { applyEasing, EASING_LABELS } from './easing';
import { hasMotionPath, motionPosition } from './motionPath';

export interface KeyPropMeta {
  label: string;
  kind: 'number' | 'color';
  /** UI shows value * display (e.g. opacity 0..1 as %). */
  display: number;
  suffix?: string;
  min: number;
  max: number;
  step: number;
  precision: number;
}

export const KEY_PROP_META: Record<KeyProp, KeyPropMeta> = {
  x: { label: 'Position X', kind: 'number', display: 1, suffix: 'px', min: -10000, max: 10000, step: 1, precision: 1 },
  y: { label: 'Position Y', kind: 'number', display: 1, suffix: 'px', min: -10000, max: 10000, step: 1, precision: 1 },
  scale: { label: 'Scale', kind: 'number', display: 100, suffix: '%', min: 0, max: 1000, step: 5, precision: 0 },
  rotation: { label: 'Rotation', kind: 'number', display: 1, suffix: '°', min: -3600, max: 3600, step: 5, precision: 1 },
  opacity: { label: 'Opacity', kind: 'number', display: 100, suffix: '%', min: 0, max: 100, step: 5, precision: 0 },
  fill: { label: 'Fill color', kind: 'color', display: 1, min: 0, max: 0, step: 0, precision: 0 },
  stroke: { label: 'Stroke color', kind: 'color', display: 1, min: 0, max: 0, step: 0, precision: 0 },
  strokeWidth: { label: 'Stroke width', kind: 'number', display: 1, suffix: 'px', min: 0, max: 500, step: 1, precision: 1 },
  color: { label: 'Text color', kind: 'color', display: 1, min: 0, max: 0, step: 0, precision: 0 },
  strokeColor: { label: 'Outline color', kind: 'color', display: 1, min: 0, max: 0, step: 0, precision: 0 },
  gradientAngle: { label: 'Gradient angle', kind: 'number', display: 1, suffix: '°', min: -3600, max: 3600, step: 15, precision: 1 },
  drawStart: { label: 'Draw start', kind: 'number', display: 100, suffix: '%', min: 0, max: 100, step: 5, precision: 0 },
  drawEnd: { label: 'Draw end', kind: 'number', display: 100, suffix: '%', min: 0, max: 100, step: 5, precision: 0 },
};

/** Which properties can be keyframed for each layer type, in display order. */
export const KEY_PROPS_BY_TYPE: Record<LayerType, KeyProp[]> = {
  shape: ['x', 'y', 'scale', 'rotation', 'opacity', 'fill', 'gradientAngle', 'stroke', 'strokeWidth', 'drawStart', 'drawEnd'],
  text: ['x', 'y', 'scale', 'rotation', 'opacity', 'color', 'gradientAngle', 'strokeColor', 'strokeWidth'],
  image: ['x', 'y', 'scale', 'rotation', 'opacity'],
};

export const KEYFRAME_EASING_LABELS: Record<KeyframeEasing, string> = { ...EASING_LABELS, hold: 'Hold (jump)' };

export function isKeyProp(layer: Layer, key: string): key is KeyProp {
  return (KEY_PROPS_BY_TYPE[layer.type] as string[]).includes(key);
}

export function hasTrack(layer: Layer, prop: KeyProp): boolean {
  return (layer.keyframes[prop]?.length ?? 0) > 0;
}

export function staticValue(layer: Layer, prop: KeyProp): number | string {
  return (layer as unknown as Record<string, number | string>)[prop];
}

// ---- colours -----------------------------------------------------------------------

export type RGBA = [number, number, number, number];

export function parseColor(input: string): RGBA {
  const s = input.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length === 6 || h.length === 8) {
      const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
      return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
    }
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return [+m[1], +m[2], +m[3], a];
  }
  if (s === 'transparent') return [0, 0, 0, 0];
  return [0, 0, 0, 1];
}

export function formatColor([r, g, b, a]: RGBA): string {
  const R = Math.round(r);
  const G = Math.round(g);
  const B = Math.round(b);
  if (a >= 0.999) return '#' + [R, G, B].map((n) => Math.min(255, Math.max(0, n)).toString(16).padStart(2, '0')).join('');
  return `rgba(${R},${G},${B},${Math.round(a * 1000) / 1000})`;
}

export function mixColor(a: string, b: string, t: number): string {
  const A = parseColor(a);
  const B = parseColor(b);
  return formatColor([0, 1, 2, 3].map((i) => A[i] + (B[i] - A[i]) * t) as RGBA);
}

// ---- evaluation ---------------------------------------------------------------------

/** Value of a keyframe track at layer-local time `local`. */
export function evaluateTrack(track: Keyframe[], local: number): number | string {
  if (track.length === 1 || local <= track[0].time) return track[0].value;
  const last = track[track.length - 1];
  if (local >= last.time) return last.value;
  let i = 0;
  while (i < track.length - 2 && local >= track[i + 1].time) i++;
  const a = track[i];
  const b = track[i + 1];
  if (a.easing === 'hold') return a.value;
  const span = b.time - a.time;
  const t = span <= 0 ? 1 : applyEasing(a.easing, (local - a.time) / span);
  if (typeof a.value === 'number' && typeof b.value === 'number') return a.value + (b.value - a.value) * t;
  return mixColor(String(a.value), String(b.value), t);
}

/** The layer with every keyframed property replaced by its value at absolute time `t`. */
export function resolveLayer<T extends Layer>(layer: T, t: number): T {
  const tracks = layer.keyframes;
  let out: T | null = null;
  for (const prop in tracks) {
    const track = tracks[prop as KeyProp];
    if (!track || track.length === 0) continue;
    out ??= { ...layer };
    (out as unknown as Record<string, number | string>)[prop] = evaluateTrack(track, t - layer.startTime);
  }
  // A smoothed motion path replaces the per-axis X / Y interpolation.
  if (out && layer.motionSmoothing > 0 && hasMotionPath(layer)) {
    const p = motionPosition(layer, t - layer.startTime);
    out.x = p.x;
    out.y = p.y;
  }
  return out ?? layer;
}

/** Opacity multiplier from the layer's fade-in / fade-out (independent of the preset). */
export function fadeFactor(layer: Pick<Layer, 'startTime' | 'endTime' | 'fadeIn' | 'fadeOut'>, t: number): number {
  let f = 1;
  if (layer.fadeIn > 0) f *= Math.min(1, Math.max(0, (t - layer.startTime) / layer.fadeIn));
  if (layer.fadeOut > 0) f *= Math.min(1, Math.max(0, (layer.endTime - t) / layer.fadeOut));
  return f;
}

// ---- editing helpers (pure) ------------------------------------------------------------

export function newKeyframeId(): string {
  return nanoid(8);
}

export function sortTrack(track: Keyframe[]): Keyframe[] {
  return track.slice().sort((a, b) => a.time - b.time);
}

/** Finds a keyframe within half a frame of `local`. */
export function keyframeAt(track: Keyframe[] | undefined, local: number, fps: number): Keyframe | undefined {
  if (!track) return undefined;
  const tol = 0.5 / fps;
  return track.find((k) => Math.abs(k.time - local) < tol);
}

/** Inserts a keyframe at `local`, or updates the one already on that frame. */
export function upsertKeyframe(track: Keyframe[] | undefined, local: number, value: number | string, fps: number, easing: KeyframeEasing = 'easeInOut'): Keyframe[] {
  const existing = keyframeAt(track, local, fps);
  if (existing) return (track ?? []).map((k) => (k === existing ? { ...k, value } : k));
  return sortTrack([...(track ?? []), { id: newKeyframeId(), time: round4(local), value, easing }]);
}

export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
