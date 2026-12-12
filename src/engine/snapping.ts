import type { Rect } from './geometry';

export interface Guide {
  orientation: 'vertical' | 'horizontal';
  /** Position in document pixels (x for vertical, y for horizontal). */
  position: number;
  /** Extent of the line along its axis. */
  start: number;
  end: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: Guide[];
}

/**
 * Snaps a moving rectangle's edges/centre to the canvas edges/centre and to the
 * edges/centres of other rectangles. Returns the correction to apply and the
 * guide lines to display.
 */
export function snapRect(moving: Rect, targets: Rect[], canvas: { width: number; height: number }, threshold: number): SnapResult {
  const canvasRect: Rect = { x: 0, y: 0, width: canvas.width, height: canvas.height };
  const all = [canvasRect, ...targets];

  const xs = (r: Rect) => [r.x, r.x + r.width / 2, r.x + r.width];
  const ys = (r: Rect) => [r.y, r.y + r.height / 2, r.y + r.height];

  let best = { dx: 0, distX: Infinity, dy: 0, distY: Infinity };
  const movingXs = xs(moving);
  const movingYs = ys(moving);

  for (const t of all) {
    for (const tx of xs(t)) {
      for (const mx of movingXs) {
        const d = tx - mx;
        if (Math.abs(d) <= threshold && Math.abs(d) < best.distX) best = { ...best, dx: d, distX: Math.abs(d) };
      }
    }
    for (const ty of ys(t)) {
      for (const my of movingYs) {
        const d = ty - my;
        if (Math.abs(d) <= threshold && Math.abs(d) < best.distY) best = { ...best, dy: d, distY: Math.abs(d) };
      }
    }
  }

  const dx = best.distX === Infinity ? 0 : best.dx;
  const dy = best.distY === Infinity ? 0 : best.dy;
  const snapped: Rect = { ...moving, x: moving.x + dx, y: moving.y + dy };
  const guides: Guide[] = [];
  const EPS = 0.5;

  if (best.distX !== Infinity) {
    for (const t of all) {
      for (const tx of xs(t)) {
        if (xs(snapped).some((mx) => Math.abs(mx - tx) < EPS)) {
          guides.push({
            orientation: 'vertical',
            position: tx,
            start: Math.min(t.y, snapped.y),
            end: Math.max(t.y + t.height, snapped.y + snapped.height),
          });
        }
      }
    }
  }
  if (best.distY !== Infinity) {
    for (const t of all) {
      for (const ty of ys(t)) {
        if (ys(snapped).some((my) => Math.abs(my - ty) < EPS)) {
          guides.push({
            orientation: 'horizontal',
            position: ty,
            start: Math.min(t.x, snapped.x),
            end: Math.max(t.x + t.width, snapped.x + snapped.width),
          });
        }
      }
    }
  }
  return { dx, dy, guides: dedupeGuides(guides) };
}

function dedupeGuides(guides: Guide[]): Guide[] {
  const map = new Map<string, Guide>();
  for (const g of guides) {
    const key = `${g.orientation}:${Math.round(g.position * 2) / 2}`;
    const prev = map.get(key);
    if (prev) {
      prev.start = Math.min(prev.start, g.start);
      prev.end = Math.max(prev.end, g.end);
    } else {
      map.set(key, { ...g });
    }
  }
  return [...map.values()];
}
