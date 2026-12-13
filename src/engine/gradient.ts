import type { FillType, GradientFill, GradientStop } from '../types/document';
import { DEG } from './geometry';
import { mixColor } from './keyframes';

export const MIN_STOPS = 2;
export const MAX_STOPS = 8;

export const FILL_TYPE_LABELS: Record<FillType, string> = {
  solid: 'Solid',
  linear: 'Linear',
  radial: 'Radial',
};

export function sortStops(stops: GradientStop[]): GradientStop[] {
  return stops.slice().sort((a, b) => a.offset - b.offset);
}

/** Colour of the gradient at `offset` (0..1), for inserting a new stop that doesn't change the look. */
export function colorAt(stops: GradientStop[], offset: number): string {
  const s = sortStops(stops);
  if (s.length === 0) return '#000000';
  if (offset <= s[0].offset) return s[0].color;
  for (let i = 0; i < s.length - 1; i++) {
    const a = s[i];
    const b = s[i + 1];
    if (offset <= b.offset) {
      const span = b.offset - a.offset;
      return mixColor(a.color, b.color, span <= 0 ? 0 : (offset - a.offset) / span);
    }
  }
  return s[s.length - 1].color;
}

/** Where to put a new stop: the middle of the widest gap. */
export function newStopOffset(stops: GradientStop[]): number {
  const s = sortStops(stops);
  let best = 0.5;
  let gap = -1;
  const edges = [0, ...s.map((x) => x.offset), 1];
  for (let i = 0; i < edges.length - 1; i++) {
    if (edges[i + 1] - edges[i] > gap) {
      gap = edges[i + 1] - edges[i];
      best = (edges[i] + edges[i + 1]) / 2;
    }
  }
  return Math.round(best * 1000) / 1000;
}

/**
 * Gradient geometry in the layer's local, centred coordinate space (box from
 * -w/2,-h/2 to w/2,h/2). Linear follows CSS `linear-gradient(<angle>deg)` exactly
 * so the panel preview matches the canvas; radial reaches the farthest side.
 */
export function gradientGeometry(type: Exclude<FillType, 'solid'>, angle: number, w: number, h: number) {
  if (type === 'radial') return { type, r: Math.max(w, h) / 2 } as const;
  const a = angle * DEG;
  const dx = Math.sin(a);
  const dy = -Math.cos(a);
  const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
  return { type, x0: -dx * half, y0: -dy * half, x1: dx * half, y1: dy * half } as const;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** A fillStyle for the layer's box: a plain colour for solid fills, else a canvas gradient. */
export function fillStyleFor(ctx: Ctx, fill: GradientFill, solid: string, w: number, h: number): string | CanvasGradient {
  if (fill.fillType === 'solid' || fill.gradientStops.length < 1) return solid;
  const g = gradientGeometry(fill.fillType, fill.gradientAngle, w, h);
  const grad = g.type === 'radial' ? ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(0.001, g.r)) : ctx.createLinearGradient(g.x0, g.y0, g.x1, g.y1);
  for (const s of sortStops(fill.gradientStops)) {
    try {
      grad.addColorStop(Math.min(1, Math.max(0, s.offset)), s.color);
    } catch {
      // An unparsable colour would throw; skip that stop rather than failing the frame.
    }
  }
  return grad;
}

/** CSS background for previews (swatches, the gradient bar). */
export function gradientCss(fill: Pick<GradientFill, 'gradientStops' | 'gradientAngle'> & { fillType: FillType }, solid?: string): string {
  if (fill.fillType === 'solid') return solid ?? fill.gradientStops[0]?.color ?? 'transparent';
  const stops = sortStops(fill.gradientStops)
    .map((s) => `${s.color} ${Math.round(s.offset * 1000) / 10}%`)
    .join(', ');
  return fill.fillType === 'radial' ? `radial-gradient(circle farthest-side, ${stops})` : `linear-gradient(${fill.gradientAngle}deg, ${stops})`;
}
