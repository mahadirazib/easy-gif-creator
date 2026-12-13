import type { Layer } from '../types/document';
import { boxCenter, pointInBox, rotatePoint, type Point } from './geometry';
import { traceShape } from './shapes';

let hitCtx: CanvasRenderingContext2D | null | undefined;

function getHitContext(): CanvasRenderingContext2D | null {
  if (hitCtx !== undefined) return hitCtx;
  try {
    hitCtx = typeof Path2D !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  } catch {
    hitCtx = null;
  }
  return hitCtx;
}

/**
 * Whether a document point hits a layer. Shapes are tested against their real
 * geometry, so clicking inside an unfilled ring reaches the layers beneath it.
 * `tolerance` is in document pixels.
 */
export function hitsLayer(layer: Layer, p: Point, tolerance: number): boolean {
  const isLine = layer.type === 'shape' && layer.shape === 'line';
  if (!pointInBox(p, layer, isLine ? Math.max(tolerance, 6) : tolerance)) return false;
  if (layer.type !== 'shape') return true;

  const ctx = getHitContext();
  if (!ctx) return true;
  const stroke = isLine || (layer.strokeEnabled && layer.strokeWidth > 0);
  const fill = layer.fillEnabled && !isLine;
  if (!stroke && !fill) return true; // invisible shape: keep it selectable by its box

  const c = boxCenter(layer);
  const local = rotatePoint(p, c, -layer.rotation);
  const lx = local.x - c.x;
  const ly = local.y - c.y;
  const path = new Path2D();
  traceShape(path, layer, layer.width, layer.height, stroke && !isLine ? layer.strokeWidth / 2 : 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (fill && ctx.isPointInPath(path, lx, ly, layer.shape === 'path' ? layer.fillRule : 'nonzero')) return true;
  if (stroke) {
    ctx.lineWidth = layer.strokeWidth + tolerance * 2 + (isLine ? 8 : 0);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (ctx.isPointInStroke(path, lx, ly)) return true;
  }
  return false;
}
