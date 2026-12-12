export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Box extends Rect {
  rotation: number;
}

export const DEG = Math.PI / 180;

export function boxCenter(b: Rect): Point {
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

export function rotatePoint(p: Point, center: Point, deg: number): Point {
  const r = deg * DEG;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  return { x: center.x + dx * cos - dy * sin, y: center.y + dx * sin + dy * cos };
}

/** A box scaled uniformly about its centre (what a layer with `scale` occupies on screen). */
export function scaledBox<T extends Box>(b: T, scale: number): T {
  if (scale === 1) return b;
  const c = boxCenter(b);
  const width = b.width * scale;
  const height = b.height * scale;
  return { ...b, x: c.x - width / 2, y: c.y - height / 2, width, height };
}

/** The four corners of a rotated box, clockwise from top-left. */
export function boxCorners(b: Box): Point[] {
  const c = boxCenter(b);
  return [
    { x: b.x, y: b.y },
    { x: b.x + b.width, y: b.y },
    { x: b.x + b.width, y: b.y + b.height },
    { x: b.x, y: b.y + b.height },
  ].map((p) => rotatePoint(p, c, b.rotation));
}

/** Axis-aligned bounds of a (possibly rotated) box. */
export function layerAABB(b: Box): Rect {
  if (!b.rotation) return { x: b.x, y: b.y, width: b.width, height: b.height };
  const pts = boxCorners(b);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
}

export function unionRects(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Hit-test a point against a rotated box (with optional tolerance in doc px). */
export function pointInBox(p: Point, b: Box, tolerance = 0): boolean {
  const c = boxCenter(b);
  const local = rotatePoint(p, c, -b.rotation);
  return (
    local.x >= b.x - tolerance &&
    local.x <= b.x + b.width + tolerance &&
    local.y >= b.y - tolerance &&
    local.y <= b.y + b.height + tolerance
  );
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function normalizeRect(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

export function normalizeAngle(deg: number): number {
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function roundTo(n: number, digits = 2): number {
  const f = Math.pow(10, digits);
  return Math.round(n * f) / f;
}
