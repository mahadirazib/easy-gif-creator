import type { ShapeKind, ShapeLayer } from '../types/document';
import { tracePathData } from './pathData';

export const SHAPE_LABELS: Record<ShapeKind, string> = {
  rect: 'Rectangle',
  roundRect: 'Rounded Rectangle',
  circle: 'Circle / Ellipse',
  triangle: 'Triangle',
  star: 'Star',
  polygon: 'Polygon',
  heart: 'Heart',
  arrow: 'Arrow',
  line: 'Line',
  path: 'Custom path (SVG)',
};

/** Shapes offered by the toolbar ('path' only comes from SVG import). */
export const SHAPE_ORDER: ShapeKind[] = ['rect', 'roundRect', 'circle', 'triangle', 'star', 'polygon', 'heart', 'arrow', 'line'];

/** How far the outline is drawn inside the box: half the stroke, so strokes stay within the layer bounds (lines use the full box). */
export function shapeInset(layer: Pick<ShapeLayer, 'shape' | 'strokeEnabled' | 'strokeWidth'>): number {
  return layer.shape !== 'line' && layer.strokeEnabled && layer.strokeWidth > 0 ? layer.strokeWidth / 2 : 0;
}

type PathTarget = Pick<CanvasRenderingContext2D, 'moveTo' | 'lineTo' | 'closePath' | 'ellipse' | 'arcTo' | 'bezierCurveTo' | 'rect'>;

/**
 * Traces the shape path centred on the origin into a box of size w×h, inset by
 * `inset` so strokes stay inside the layer bounds.
 */
export function traceShape(ctx: PathTarget, layer: Pick<ShapeLayer, 'shape' | 'cornerRadius' | 'points' | 'innerRatio'> & { pathData?: string }, w: number, h: number, inset: number): void {
  const hw = Math.max(0.5, w / 2 - inset);
  const hh = Math.max(0.5, h / 2 - inset);
  switch (layer.shape) {
    case 'rect':
      ctx.rect(-hw, -hh, hw * 2, hh * 2);
      break;
    case 'roundRect': {
      const r = Math.max(0, Math.min(layer.cornerRadius, hw, hh));
      ctx.moveTo(-hw + r, -hh);
      ctx.arcTo(hw, -hh, hw, hh, r);
      ctx.arcTo(hw, hh, -hw, hh, r);
      ctx.arcTo(-hw, hh, -hw, -hh, r);
      ctx.arcTo(-hw, -hh, hw, -hh, r);
      ctx.closePath();
      break;
    }
    case 'circle':
      ctx.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2);
      break;
    case 'triangle':
      ctx.moveTo(0, -hh);
      ctx.lineTo(hw, hh);
      ctx.lineTo(-hw, hh);
      ctx.closePath();
      break;
    case 'star': {
      const n = Math.max(3, Math.round(layer.points));
      const inner = Math.min(0.95, Math.max(0.1, layer.innerRatio));
      for (let i = 0; i < n * 2; i++) {
        const angle = -Math.PI / 2 + (i * Math.PI) / n;
        const k = i % 2 === 0 ? 1 : inner;
        const px = Math.cos(angle) * hw * k;
        const py = Math.sin(angle) * hh * k;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    }
    case 'polygon': {
      const n = Math.max(3, Math.round(layer.points));
      for (let i = 0; i < n; i++) {
        const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
        const px = Math.cos(angle) * hw;
        const py = Math.sin(angle) * hh;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    }
    case 'heart': {
      ctx.moveTo(0, hh);
      ctx.bezierCurveTo(-hw * 0.2, hh * 0.75, -hw, hh * 0.25, -hw, -hh * 0.35);
      ctx.bezierCurveTo(-hw, -hh * 0.85, -hw * 0.45, -hh, 0, -hh * 0.55);
      ctx.bezierCurveTo(hw * 0.45, -hh, hw, -hh * 0.85, hw, -hh * 0.35);
      ctx.bezierCurveTo(hw, hh * 0.25, hw * 0.2, hh * 0.75, 0, hh);
      ctx.closePath();
      break;
    }
    case 'arrow': {
      const shaft = hh * 0.45;
      const headStart = hw - Math.min(hw, hh * 1.4);
      ctx.moveTo(-hw, -shaft);
      ctx.lineTo(headStart, -shaft);
      ctx.lineTo(headStart, -hh);
      ctx.lineTo(hw, 0);
      ctx.lineTo(headStart, hh);
      ctx.lineTo(headStart, shaft);
      ctx.lineTo(-hw, shaft);
      ctx.closePath();
      break;
    }
    case 'line':
      ctx.moveTo(-w / 2, 0);
      ctx.lineTo(w / 2, 0);
      break;
    case 'path':
      if (layer.pathData) tracePathData(ctx, layer.pathData, hw, hh);
      else ctx.rect(-hw, -hh, hw * 2, hh * 2);
      break;
  }
}
