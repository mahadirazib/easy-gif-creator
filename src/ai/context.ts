/**
 * A compact, model-friendly description of the canvas. It also carries
 * lightweight "vision" tags for imported SVG parts, derived from geometry
 * instead of an image model: how round a part is, where it sits inside its
 * group, and its relative size. So a request like "spin the wheels" finds the
 * round parts at the bottom of a car without a vision model.
 */
import type { GifDocument, Layer } from '../types/document';
import { getParsedPath } from '../engine/pathData';
import { layerAABB, unionRects, type Rect } from '../engine/geometry';

export interface LayerSummary {
  name: string;
  type: string;
  shape?: string;
  text?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: number;
  color?: string;
  group?: string;
  effect?: string;
  animated?: string[];
  tags?: string[];
}

export interface CanvasContext {
  canvas: { width: number; height: number; duration: number; fps: number; background: string };
  selected: string[];
  layers: LayerSummary[];
  groups: { name: string; parts: string[] }[];
}

const MAX_LAYERS = 60;

/** Filled area ÷ bounding-box area of a path (circle ≈ 0.785, rectangle = 1, star ≈ 0.4). */
export function pathFillRatio(d: string): number | null {
  const p = getParsedPath(d);
  if (!p || p.bounds.width <= 0 || p.bounds.height <= 0) return null;
  let area = 0;
  let poly: [number, number][] = [];
  const flush = () => {
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i];
      const [x2, y2] = poly[(i + 1) % poly.length];
      area += x1 * y2 - x2 * y1;
    }
    poly = [];
  };
  let cx = 0;
  let cy = 0;
  for (const s of p.segs) {
    if (s[0] === 'M') {
      if (poly.length) flush();
      cx = s[1];
      cy = s[2];
      poly.push([cx, cy]);
    } else if (s[0] === 'L') {
      cx = s[1];
      cy = s[2];
      poly.push([cx, cy]);
    } else if (s[0] === 'C') {
      for (let k = 1; k <= 8; k++) {
        const t = k / 8;
        const u = 1 - t;
        poly.push([u * u * u * cx + 3 * u * u * t * s[1] + 3 * u * t * t * s[3] + t * t * t * s[5], u * u * u * cy + 3 * u * u * t * s[2] + 3 * u * t * t * s[4] + t * t * t * s[6]]);
      }
      cx = s[5];
      cy = s[6];
    }
  }
  flush();
  return Math.abs(area / 2) / (p.bounds.width * p.bounds.height);
}

/** Geometry-derived tags for one layer, relative to its group's bounds (if any). */
export function geometryTags(layer: Layer, groupBox: Rect | null): string[] {
  const tags: string[] = [];
  const aspect = layer.width / Math.max(1e-6, layer.height);
  const squareish = aspect > 0.8 && aspect < 1.25;
  let round = false;
  if (layer.type === 'shape') {
    if (layer.shape === 'circle') round = squareish;
    else if (layer.shape === 'path' && layer.pathData && squareish) {
      const ratio = pathFillRatio(layer.pathData);
      round = ratio !== null && ratio > 0.7 && ratio < 0.85;
    }
  }
  if (round) tags.push('round');
  if (groupBox && groupBox.width > 0 && groupBox.height > 0) {
    const cx = (layer.x + layer.width / 2 - groupBox.x) / groupBox.width;
    const cy = (layer.y + layer.height / 2 - groupBox.y) / groupBox.height;
    if (cy > 0.6) tags.push('bottom');
    else if (cy < 0.4) tags.push('top');
    if (cx < 0.4) tags.push('left');
    else if (cx > 0.6) tags.push('right');
    const share = (layer.width * layer.height) / (groupBox.width * groupBox.height);
    if (share > 0.45) tags.push('large');
    else if (share < 0.06) tags.push('small');
    // Round parts in the lower part of a group: very likely wheels.
    if (round && cy > 0.55 && share < 0.25) tags.push('wheel');
  }
  return tags;
}

function colorOf(l: Layer): string | undefined {
  if (l.type === 'shape') return l.fillEnabled ? (l.fillType === 'solid' ? l.fill : `${l.fillType} gradient`) : l.strokeEnabled ? `outline ${l.stroke}` : undefined;
  if (l.type === 'text') return l.fillType === 'solid' ? l.color : `${l.fillType} gradient`;
  return undefined;
}

export function buildContext(doc: GifDocument, selectedIds: readonly string[]): CanvasContext {
  const groupName = new Map(doc.groups.map((g) => [g.id, g.name]));
  const groupBox = new Map<string, Rect>();
  for (const g of doc.groups) {
    const box = unionRects(doc.layers.filter((l) => l.groupId === g.id).map((l) => layerAABB(l)));
    if (box) groupBox.set(g.id, box);
  }
  const round = (n: number) => Math.round(n);
  const layers = doc.layers.slice(-MAX_LAYERS).map((l): LayerSummary => {
    const s: LayerSummary = { name: l.name, type: l.type, x: round(l.x), y: round(l.y), w: round(l.width), h: round(l.height) };
    if (l.type === 'shape') s.shape = l.shape === 'path' ? 'svg-path' : l.shape;
    if (l.type === 'text') s.text = l.text.slice(0, 40);
    if (l.rotation) s.rotation = round(l.rotation);
    const c = colorOf(l);
    if (c) s.color = c;
    if (l.groupId) s.group = groupName.get(l.groupId);
    if (l.animation.preset !== 'none') s.effect = l.animation.preset;
    const animated = Object.keys(l.keyframes).filter((k) => l.keyframes[k as keyof typeof l.keyframes]?.length);
    if (animated.length) s.animated = animated;
    const tags = geometryTags(l, l.groupId ? (groupBox.get(l.groupId) ?? null) : null);
    if (tags.length) s.tags = tags;
    return s;
  });
  return {
    canvas: {
      width: doc.width,
      height: doc.height,
      duration: doc.duration,
      fps: doc.fps,
      background: doc.background.type === 'transparent' ? 'transparent' : doc.background.color,
    },
    selected: doc.layers.filter((l) => selectedIds.includes(l.id)).map((l) => l.name),
    layers,
    groups: doc.groups.map((g) => ({ name: g.name, parts: doc.layers.filter((l) => l.groupId === g.id).map((l) => l.name) })),
  };
}

/** One line per layer: much shorter than JSON, so more fits in a small model's context. */
export function contextToText(ctx: CanvasContext): string {
  const lines = [`canvas ${ctx.canvas.width}x${ctx.canvas.height}, ${ctx.canvas.duration}s, background ${ctx.canvas.background}`];
  if (ctx.selected.length) lines.push(`selected: ${ctx.selected.map((n) => `"${n}"`).join(', ')}`);
  if (ctx.layers.length === 0) lines.push('layers: none');
  else {
    lines.push('layers (bottom to top):');
    for (const l of ctx.layers) {
      const bits = [`"${l.name}"`, l.shape ?? l.type, `x=${l.x} y=${l.y} w=${l.w} h=${l.h}`];
      if (l.text) bits.push(`text="${l.text}"`);
      if (l.color) bits.push(l.color);
      if (l.group) bits.push(`group="${l.group}"`);
      if (l.effect) bits.push(`effect=${l.effect}`);
      if (l.tags?.length) bits.push(`tags=${l.tags.join('/')}`);
      lines.push(`- ${bits.join(' ')}`);
    }
  }
  for (const g of ctx.groups) lines.push(`group "${g.name}": ${g.parts.map((p) => `"${p}"`).join(', ')}`);
  return lines.join('\n');
}
