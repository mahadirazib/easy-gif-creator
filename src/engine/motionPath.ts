/**
 * Motion paths: when a layer animates both X and Y, its keyframed positions form
 * a path. By default ("raw") each axis interpolates on its own, which gives
 * straight segments with corners at every keyframe. `motionSmoothing` (0..1)
 * blends towards a Catmull-Rom spline through the same keyframe positions,
 * keeping each keyframe's timing and easing. `simplifyMotionPath` removes
 * redundant position keyframes (Ramer–Douglas–Peucker) so dense paths, e.g.
 * generated ones, become smooth and easy to edit.
 */
import type { Keyframe, KeyframeEasing, Layer } from '../types/document';
import { applyEasing } from './easing';
import { evaluateTrack, newKeyframeId, round4 } from './keyframes';

export interface PathPoint {
  /** Layer-local time (seconds from startTime). */
  time: number;
  x: number;
  y: number;
}

type PosLayer = Pick<Layer, 'x' | 'y' | 'keyframes' | 'motionSmoothing'>;

/** A motion path exists when both X and Y are keyframed and there are at least two distinct key times. */
export function hasMotionPath(layer: PosLayer): boolean {
  const { x, y } = layer.keyframes;
  return !!x?.length && !!y?.length && pathKeyTimes(layer).length >= 2;
}

/** Sorted, de-duplicated key times of the X and Y tracks. */
export function pathKeyTimes(layer: PosLayer): number[] {
  const times = [...(layer.keyframes.x ?? []), ...(layer.keyframes.y ?? [])].map((k) => k.time).sort((a, b) => a - b);
  const out: number[] = [];
  for (const t of times) if (out.length === 0 || t - out[out.length - 1] > 1e-6) out.push(t);
  return out;
}

/** Per-axis ("raw") position at layer-local time. */
export function rawPosition(layer: PosLayer, local: number): { x: number; y: number } {
  const { x, y } = layer.keyframes;
  return {
    x: x?.length ? Number(evaluateTrack(x, local)) : layer.x,
    y: y?.length ? Number(evaluateTrack(y, local)) : layer.y,
  };
}

/** The keyframe positions (one per distinct key time) the path passes through. */
export function pathPoints(layer: PosLayer): PathPoint[] {
  return pathKeyTimes(layer).map((time) => ({ time, ...rawPosition(layer, time) }));
}

function easingAt(layer: PosLayer, time: number): KeyframeEasing {
  const find = (track?: Keyframe[]) => track?.find((k) => Math.abs(k.time - time) < 1e-6)?.easing;
  return find(layer.keyframes.x) ?? find(layer.keyframes.y) ?? 'linear';
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, u: number): number {
  const u2 = u * u;
  const u3 = u2 * u;
  return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3);
}

/** Position on the fully smoothed spline at layer-local time. */
export function splinePosition(layer: PosLayer, local: number, points = pathPoints(layer)): { x: number; y: number } {
  const n = points.length;
  if (n === 0) return { x: layer.x, y: layer.y };
  if (n === 1 || local <= points[0].time) return { x: points[0].x, y: points[0].y };
  if (local >= points[n - 1].time) return { x: points[n - 1].x, y: points[n - 1].y };
  let i = 0;
  while (i < n - 2 && local >= points[i + 1].time) i++;
  const a = points[i];
  const b = points[i + 1];
  const easing = easingAt(layer, a.time);
  if (easing === 'hold') return { x: a.x, y: a.y };
  const span = b.time - a.time;
  const u = span <= 0 ? 1 : applyEasing(easing, (local - a.time) / span);
  // End points are mirrored so the curve starts / ends heading straight at its neighbour.
  const p0 = points[i - 1] ?? { x: 2 * a.x - b.x, y: 2 * a.y - b.y };
  const p3 = points[i + 2] ?? { x: 2 * b.x - a.x, y: 2 * b.y - a.y };
  return { x: catmullRom(p0.x, a.x, b.x, p3.x, u), y: catmullRom(p0.y, a.y, b.y, p3.y, u) };
}

/** Position used for rendering: raw, smoothed, or a blend of both. */
export function motionPosition(layer: PosLayer, local: number): { x: number; y: number } {
  const raw = rawPosition(layer, local);
  const s = Math.min(1, Math.max(0, layer.motionSmoothing ?? 0));
  if (s <= 0 || !hasMotionPath(layer)) return raw;
  const smooth = splinePosition(layer, local);
  return { x: raw.x + (smooth.x - raw.x) * s, y: raw.y + (smooth.y - raw.y) * s };
}

/** Samples the path for drawing (layer-local times from 0 to `duration`). */
export function samplePath(layer: PosLayer, duration: number, steps = 120): PathPoint[] {
  const out: PathPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const time = (duration * i) / steps;
    out.push({ time, ...motionPosition(layer, time) });
  }
  return out;
}

// ---- simplification -----------------------------------------------------------------------

function distToSegment(p: PathPoint, a: PathPoint, b: PathPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Ramer–Douglas–Peucker: indices of the points to keep (first and last always kept). */
export function rdp(points: PathPoint[], tolerance: number): number[] {
  if (points.length <= 2) return points.map((_, i) => i);
  const keep = new Set([0, points.length - 1]);
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let worst = -1;
    let worstD = tolerance;
    for (let i = s + 1; i < e; i++) {
      const d = distToSegment(points[i], points[s], points[e]);
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep.add(worst);
      stack.push([s, worst], [worst, e]);
    }
  }
  return [...keep].sort((a, b) => a - b);
}

/**
 * Removes position keyframes that lie (within `tolerance` px) on the line between
 * their neighbours. X and Y end up keyed at the same times. Returns new x / y
 * tracks, or null when nothing would change.
 */
export function simplifyMotionPath(layer: PosLayer, tolerance: number): { x: Keyframe[]; y: Keyframe[] } | null {
  if (!hasMotionPath(layer)) return null;
  const points = pathPoints(layer);
  const kept = rdp(points, tolerance).map((i) => points[i]);
  const aligned = (layer.keyframes.x?.length ?? 0) === points.length && (layer.keyframes.y?.length ?? 0) === points.length;
  if (kept.length === points.length && aligned) return null;
  const track = (axis: 'x' | 'y'): Keyframe[] =>
    kept.map((p) => {
      const orig = layer.keyframes[axis]?.find((k) => Math.abs(k.time - p.time) < 1e-6);
      return { id: orig?.id ?? newKeyframeId(), time: round4(p.time), value: Math.round(p[axis] * 100) / 100, easing: orig?.easing ?? easingAt(layer, p.time) };
    });
  return { x: track('x'), y: track('y') };
}
