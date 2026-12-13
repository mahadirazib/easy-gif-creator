/**
 * Pen tool: a freehand stroke (pointer samples in document pixels) becomes a
 * smooth 'path' shape layer with only an outline, so it can be moved, scaled,
 * recoloured and animated with "Line drawing" like any other shape.
 *
 * The samples are thinned with Ramer–Douglas–Peucker (tolerance grows with
 * `smoothing`), then joined with a Catmull-Rom spline written as cubic Béziers.
 */
import type { GifDocument, ShapeLayer } from '../types/document';
import { createShapeLayer } from './factory';
import { rdp } from './motionPath';
import { getParsedPath, serializePath, type Seg } from './pathData';

export interface Pt {
  x: number;
  y: number;
}

export interface PenSettings {
  color: string;
  width: number;
  /** 0 = follow the hand exactly, 1 = very smooth. */
  smoothing: number;
}

export const DEFAULT_PEN: PenSettings = { color: '#111827', width: 6, smoothing: 0.5 };

/** Drops samples closer than `min` px to the previous kept one (pointer jitter). */
export function dedupe(points: Pt[], min = 0.75): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= min) out.push(p);
  }
  return out;
}

/** Keeps the points that matter for the shape; tolerance 0.3 px … 4 px. */
export function simplifyStroke(points: Pt[], smoothing: number): Pt[] {
  const pts = dedupe(points);
  if (pts.length <= 2) return pts;
  const tol = 0.3 + Math.min(1, Math.max(0, smoothing)) * 3.7;
  return rdp(
    pts.map((p) => ({ time: 0, ...p })),
    tol,
  ).map((i) => pts[i]);
}

/** Path segments through the points: straight lines when smoothing is 0, otherwise a Catmull-Rom curve. */
export function strokeSegments(points: Pt[], smoothing: number): Seg[] {
  if (points.length === 0) return [];
  const segs: Seg[] = [['M', points[0].x, points[0].y]];
  if (points.length === 1) return [...segs, ['L', points[0].x + 0.01, points[0].y]];
  if (smoothing <= 0 || points.length === 2) return [...segs, ...points.slice(1).map((p): Seg => ['L', p.x, p.y])];
  const k = 1 / 6; // uniform Catmull-Rom → Bézier
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    segs.push(['C', p1.x + (p2.x - p0.x) * k, p1.y + (p2.y - p0.y) * k, p2.x - (p3.x - p1.x) * k, p2.y - (p3.y - p1.y) * k, p2.x, p2.y]);
  }
  return segs;
}

/** A shape layer for one pen stroke, or null when the stroke is just a click. */
export function freehandLayer(doc: GifDocument, samples: Pt[], pen: PenSettings, name = 'Drawing'): ShapeLayer | null {
  const pts = simplifyStroke(samples, pen.smoothing);
  if (pts.length < 2) return null;
  const segs = strokeSegments(pts, pen.smoothing);
  const pathData = serializePath(segs);
  const parsed = getParsedPath(pathData);
  if (!parsed) return null;
  const b = parsed.bounds;
  if (b.width < 1 && b.height < 1) return null;
  // The path is scaled to fill (box − half the stroke) on each side, so pad the box by that much.
  const sw = Math.max(0.5, pen.width);
  const layer = createShapeLayer(doc, 'path', {
    name,
    pathData,
    x: Math.round((b.x - sw / 2) * 100) / 100,
    y: Math.round((b.y - sw / 2) * 100) / 100,
    width: Math.max(1, Math.round((b.width + sw) * 100) / 100),
    height: Math.max(1, Math.round((b.height + sw) * 100) / 100),
    fillEnabled: false,
    strokeEnabled: true,
    stroke: pen.color,
    strokeWidth: sw,
  });
  return layer;
}
