/**
 * Line drawing ("trim paths"): a shape's outline is drawn only between
 * `drawStart` and `drawEnd` (0..1 of its length). Keyframing them animates the
 * line being drawn on, erased, or a segment travelling along it.
 *
 * Canvas dashes can't do this reliably (they restart on every sub-path), so the
 * outline is flattened to polylines once (cached) and each sub-path is trimmed
 * to the same fraction: all parts of an icon draw together. Untrimmed outlines
 * are still stroked from the exact path.
 */
import type { Keyframe, KeyframeEasing, ShapeLayer } from '../types/document';
import { traceShape } from './shapes';
import { newKeyframeId, round4 } from './keyframes';

export interface SubPath {
  /** x0, y0, x1, y1, … */
  pts: number[];
  closed: boolean;
  /** Cumulative length at each point (same count as points). */
  cum: number[];
  length: number;
}

/** Records the canvas path calls traceShape makes, as polylines. */
class Flattener {
  subs: { pts: number[]; closed: boolean }[] = [];
  private cur: { pts: number[]; closed: boolean } | null = null;
  private x = 0;
  private y = 0;
  private sx = 0;
  private sy = 0;

  moveTo(x: number, y: number) {
    this.cur = { pts: [x, y], closed: false };
    this.subs.push(this.cur);
    this.x = this.sx = x;
    this.y = this.sy = y;
  }
  lineTo(x: number, y: number) {
    if (!this.cur) return this.moveTo(x, y);
    this.cur.pts.push(x, y);
    this.x = x;
    this.y = y;
  }
  closePath() {
    if (!this.cur) return;
    if (this.x !== this.sx || this.y !== this.sy) this.cur.pts.push(this.sx, this.sy);
    this.cur.closed = true;
    this.x = this.sx;
    this.y = this.sy;
    this.cur = null;
  }
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number) {
    const x0 = this.x;
    const y0 = this.y;
    const est = Math.hypot(c1x - x0, c1y - y0) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(x - c2x, y - c2y);
    const n = Math.max(4, Math.min(64, Math.ceil(est / 3)));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      this.lineTo(u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x, u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y);
    }
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw = false) {
    let sweep = a1 - a0;
    if (!ccw && sweep < 0) sweep += Math.PI * 2;
    if (ccw && sweep > 0) sweep -= Math.PI * 2;
    if (Math.abs(a1 - a0) >= Math.PI * 2) sweep = ccw ? -Math.PI * 2 : Math.PI * 2;
    const n = Math.max(8, Math.min(128, Math.ceil((Math.abs(sweep) * Math.max(rx, ry)) / 3)));
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    for (let i = 0; i <= n; i++) {
      const a = a0 + (sweep * i) / n;
      const px = Math.cos(a) * rx;
      const py = Math.sin(a) * ry;
      const x = cx + px * cos - py * sin;
      const y = cy + px * sin + py * cos;
      if (i === 0 && !this.cur) this.moveTo(x, y);
      else this.lineTo(x, y);
    }
  }
  arcTo(x1: number, y1: number, x2: number, y2: number, r: number) {
    const x0 = this.x;
    const y0 = this.y;
    const ax = x0 - x1;
    const ay = y0 - y1;
    const bx = x2 - x1;
    const by = y2 - y1;
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    const cross = ax * by - ay * bx;
    if (r <= 0 || la === 0 || lb === 0 || Math.abs(cross) < 1e-9) return this.lineTo(x1, y1);
    const angle = Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb))));
    const d = r / Math.tan(angle / 2);
    const t1x = x1 + (ax / la) * d;
    const t1y = y1 + (ay / la) * d;
    const t2x = x1 + (bx / lb) * d;
    const t2y = y1 + (by / lb) * d;
    // Centre: from the corner along the bisector.
    const mx = ax / la + bx / lb;
    const my = ay / la + by / lb;
    const ml = Math.hypot(mx, my);
    const dist = r / Math.sin(angle / 2);
    const cx = x1 + (mx / ml) * dist;
    const cy = y1 + (my / ml) * dist;
    this.lineTo(t1x, t1y);
    const s = Math.atan2(t1y - cy, t1x - cx);
    let e = Math.atan2(t2y - cy, t2x - cx);
    let sweep = e - s;
    while (sweep > Math.PI) sweep -= Math.PI * 2;
    while (sweep < -Math.PI) sweep += Math.PI * 2;
    e = s + sweep;
    const n = Math.max(2, Math.min(32, Math.ceil((Math.abs(sweep) * r) / 3)));
    for (let i = 1; i <= n; i++) {
      const a = s + (sweep * i) / n;
      this.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
  }
  rect(x: number, y: number, w: number, h: number) {
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.closePath();
  }
}

function measure(sub: { pts: number[]; closed: boolean }): SubPath {
  const cum = [0];
  for (let i = 2; i < sub.pts.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(sub.pts[i] - sub.pts[i - 2], sub.pts[i + 1] - sub.pts[i - 1]));
  return { ...sub, cum, length: cum[cum.length - 1] };
}

type Geometry = Pick<ShapeLayer, 'shape' | 'cornerRadius' | 'points' | 'innerRatio' | 'pathData'>;

const cache = new Map<string, SubPath[]>();

/** The outline as measured polylines (cached by geometry). */
export function flattenShape(layer: Geometry, w: number, h: number, inset: number): SubPath[] {
  const key = `${layer.shape}|${w}|${h}|${inset}|${layer.cornerRadius}|${layer.points}|${layer.innerRatio}|${layer.shape === 'path' ? layer.pathData : ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const f = new Flattener();
  traceShape(f, layer, w, h, inset);
  const subs = f.subs.filter((s) => s.pts.length >= 4).map(measure);
  if (cache.size > 300) cache.delete(cache.keys().next().value!);
  cache.set(key, subs);
  return subs;
}

type LineTarget = Pick<CanvasRenderingContext2D, 'moveTo' | 'lineTo'>;

/** Point at distance `d` along a sub-path. */
function pointAt(s: SubPath, d: number): [number, number, number] {
  let i = 1;
  while (i < s.cum.length - 1 && s.cum[i] < d) i++;
  const seg = s.cum[i] - s.cum[i - 1];
  const t = seg > 0 ? (d - s.cum[i - 1]) / seg : 0;
  return [s.pts[(i - 1) * 2] + (s.pts[i * 2] - s.pts[(i - 1) * 2]) * t, s.pts[(i - 1) * 2 + 1] + (s.pts[i * 2 + 1] - s.pts[(i - 1) * 2 + 1]) * t, i];
}

/**
 * Traces the part of every sub-path between `start` and `end` (0..1 of each
 * sub-path's length). `end < start` wraps around closed outlines, which keeps a
 * travelling segment continuous when it passes the start point.
 */
export function traceTrimmed(ctx: LineTarget, subs: SubPath[], start: number, end: number): void {
  const a = Math.min(1, Math.max(0, start));
  const b = Math.min(1, Math.max(0, end));
  if (b <= a) return;
  for (const s of subs) {
    if (s.length <= 0) continue;
    const d0 = a * s.length;
    const d1 = b * s.length;
    const [x0, y0, i0] = pointAt(s, d0);
    const [x1, y1, i1] = pointAt(s, d1);
    ctx.moveTo(x0, y0);
    for (let i = i0; i < i1; i++) ctx.lineTo(s.pts[i * 2], s.pts[i * 2 + 1]);
    ctx.lineTo(x1, y1);
  }
}

/** True when the outline isn't fully drawn. */
export function isTrimmed(layer: Pick<ShapeLayer, 'drawStart' | 'drawEnd'>): boolean {
  return layer.drawStart > 0.0005 || layer.drawEnd < 0.9995;
}

/** How much of the fill shows when "reveal fill" is on: the drawn share of the outline. */
export function fillReveal(layer: Pick<ShapeLayer, 'drawStart' | 'drawEnd' | 'drawFill'>): number {
  if (!layer.drawFill) return 1;
  return Math.min(1, Math.max(0, layer.drawEnd - layer.drawStart));
}

// ---- one-click line animations ---------------------------------------------------------------

export type DrawPreset = 'drawOn' | 'drawOff' | 'drawOnOff' | 'trace' | 'none';

export const DRAW_PRESET_LABELS: Record<DrawPreset, string> = {
  drawOn: 'Draw on',
  drawOff: 'Draw off',
  drawOnOff: 'Draw on & off',
  trace: 'Trace (loop)',
  none: 'Clear',
};

export interface DrawPresetOptions {
  /** Seconds the line takes (trace: one lap). */
  duration: number;
  /** Seconds after the layer start (drawOff: before the layer end). */
  delay?: number;
  easing?: KeyframeEasing;
}

const key = (time: number, value: number, easing: KeyframeEasing): Keyframe => ({ id: newKeyframeId(), time: round4(Math.max(0, time)), value, easing });

/**
 * The patch that applies a line animation to a shape: drawStart / drawEnd
 * keyframes (times relative to the layer start, like every keyframe), and an
 * outline when the shape has none (in its fill colour, with the fill revealed
 * as the line draws).
 */
export function drawPresetPatch(layer: ShapeLayer, preset: DrawPreset, opts: DrawPresetOptions): Partial<ShapeLayer> {
  const keyframes = { ...layer.keyframes };
  delete keyframes.drawStart;
  delete keyframes.drawEnd;
  if (preset === 'none') return { keyframes, drawStart: 0, drawEnd: 1, drawFill: false };
  const life = Math.max(0.1, layer.endTime - layer.startTime);
  const d = Math.max(0.05, Math.min(opts.duration, life));
  const delay = Math.max(0, Math.min(opts.delay ?? 0, life - d));
  const ease = opts.easing ?? 'easeInOut';
  switch (preset) {
    case 'drawOn':
      keyframes.drawEnd = [key(delay, 0, ease), key(delay + d, 1, ease)];
      break;
    case 'drawOff': {
      const t0 = Math.max(0, life - d - delay);
      keyframes.drawStart = [key(t0, 0, ease), key(t0 + d, 1, ease)];
      break;
    }
    case 'drawOnOff': {
      const half = Math.min(d, life / 2);
      keyframes.drawEnd = [key(delay, 0, ease), key(delay + half, 1, ease)];
      const t0 = Math.max(delay + half, life - half);
      keyframes.drawStart = [key(t0, 0, ease), key(t0 + half, 1, ease)];
      break;
    }
    case 'trace': {
      // A quarter-length segment runs around the outline, one lap every `d` seconds.
      const laps = Math.max(1, Math.floor((life - delay) / d));
      const ends: Keyframe[] = [key(delay, 0.25, 'linear')];
      const starts: Keyframe[] = [key(delay, 0, 'linear')];
      for (let i = 0; i < laps; i++) {
        const t = delay + (i + 1) * d;
        // Each lap goes 0 → 0.75 (start) and 0.25 → 1 (end), then jumps back.
        starts.push(key(t - 0.0001, 0.75, 'hold'), key(t, 0, 'linear'));
        ends.push(key(t - 0.0001, 1, 'hold'), key(t, 0.25, 'linear'));
      }
      keyframes.drawStart = starts.filter((k) => k.time <= life + 1e-3);
      keyframes.drawEnd = ends.filter((k) => k.time <= life + 1e-3);
      break;
    }
  }
  // Static values only for the end that isn't keyframed (a static value next to a track would become a key).
  const patch: Partial<ShapeLayer> = { keyframes, ...(keyframes.drawStart ? {} : { drawStart: 0 }), ...(keyframes.drawEnd ? {} : { drawEnd: 1 }) };
  if (!layer.strokeEnabled && layer.shape !== 'line') {
    // Filled art (most solid icons) gets an outline to draw, and its fill appears with the line.
    patch.strokeEnabled = true;
    patch.stroke = layer.fill;
    patch.strokeWidth = Math.max(1, Math.round(Math.min(layer.width, layer.height) / 40));
    patch.drawFill = true;
  }
  return patch;
}
