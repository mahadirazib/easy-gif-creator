import type { Layer, TextLayer } from '../types/document';
import { boxCenter, rotatePoint, scaledBox, type Point, type Rect } from './geometry';
import { measureText } from './text';

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export const HANDLE_DIRS: Record<ResizeHandle, [number, number]> = {
  nw: [-1, -1],
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
};

export const MIN_SIZE = 4;

export interface ResizeMods {
  /** Keep the original width:height ratio (Shift; always on for text, on corners for images). */
  keepRatio: boolean;
  /** Grow / shrink symmetrically around the centre (Alt). */
  fromCenter: boolean;
}

/** The modifier rules for dragging a handle, from the keyboard state. */
export function modsFor(shift: boolean, alt: boolean, ratioByDefault = false): ResizeMods {
  return { keepRatio: shift || ratioByDefault, fromCenter: alt };
}

/** Positions a w×h box for a resize of `r` by `handle`: the opposite side stays put, or the centre when fromCenter. */
function place(r: Rect, handle: ResizeHandle, w: number, h: number, fromCenter: boolean): Rect {
  const [sx, sy] = HANDLE_DIRS[handle];
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  const x = fromCenter || sx === 0 ? cx - w / 2 : sx === 1 ? r.x : r.x + r.width - w;
  const y = fromCenter || sy === 0 ? cy - h / 2 : sy === 1 ? r.y : r.y + r.height - h;
  return { x, y, width: w, height: h };
}

/** New size when dragging `handle` of an un-rotated rect to `p` (same coordinate space). */
function sizeFor(r: Rect, handle: ResizeHandle, p: Point, mods: ResizeMods, minSize: number): { w: number; h: number } {
  const [sx, sy] = HANDLE_DIRS[handle];
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  let w = r.width;
  let h = r.height;
  if (mods.fromCenter) {
    if (sx) w = 2 * sx * (p.x - cx);
    if (sy) h = 2 * sy * (p.y - cy);
  } else {
    if (sx === 1) w = p.x - r.x;
    if (sx === -1) w = r.x + r.width - p.x;
    if (sy === 1) h = p.y - r.y;
    if (sy === -1) h = r.y + r.height - p.y;
  }
  w = Math.max(minSize, w);
  h = Math.max(minSize, h);
  if (mods.keepRatio && r.width > 0 && r.height > 0) {
    // Corners follow whichever axis was dragged further; edges drive the ratio from their own axis.
    let k = sx && sy ? Math.max(w / r.width, h / r.height) : sx ? w / r.width : h / r.height;
    k = Math.max(k, minSize / Math.min(r.width, r.height));
    w = r.width * k;
    h = r.height * k;
  }
  return { w, h };
}

/** Resizes an un-rotated rect by dragging one of its handles. */
export function resizeRect(r: Rect, handle: ResizeHandle, p: Point, mods: ResizeMods, minSize = MIN_SIZE): Rect {
  const { w, h } = sizeFor(r, handle, p, mods, minSize);
  return place(r, handle, w, h, mods.fromCenter);
}

/**
 * New geometry for a layer when a handle is dragged to `p` (document space).
 * Works in the layer's rotated frame, so the anchored side (or the centre with
 * fromCenter) stays fixed on screen. Text scales its font size uniformly; images
 * keep their ratio on corners.
 */
export function resizeLayer(orig: Layer, handle: ResizeHandle, p: Point, mods: ResizeMods): Partial<Layer> {
  const [sx, sy] = HANDLE_DIRS[handle];
  const c = boxCenter(orig);
  const local = rotatePoint(p, c, -orig.rotation);
  const corner = sx !== 0 && sy !== 0;
  const keepRatio = mods.keepRatio || orig.type === 'text' || (corner && orig.type === 'image');
  const m = { keepRatio, fromCenter: mods.fromCenter };
  let { w, h } = sizeFor(orig, handle, local, m, MIN_SIZE);
  let patch: Partial<Layer> = {};
  if (orig.type === 'text') {
    const fontSize = Math.max(4, Math.round(orig.fontSize * (w / orig.width) * 10) / 10);
    const size = measureText({ ...orig, fontSize });
    w = size.width;
    h = size.height;
    patch = { fontSize } as Partial<TextLayer>;
  }
  const r = place(orig, handle, w, h, mods.fromCenter);
  const centerWorld = rotatePoint({ x: r.x + w / 2, y: r.y + h / 2 }, c, orig.rotation);
  return { ...patch, width: round2(w), height: round2(h), x: round2(centerWorld.x - w / 2), y: round2(centerWorld.y - h / 2) };
}

/** resizeLayer for a layer with a static `scale`: works on the on-screen box, then converts back. */
export function resizeScaled(orig: Layer, handle: ResizeHandle, p: Point, mods: ResizeMods): Partial<Layer> {
  const s = orig.scale || 1;
  if (s === 1) return resizeLayer(orig, handle, p, mods);
  const box = scaledBox(orig, s);
  const eff = (orig.type === 'text' ? { ...box, fontSize: orig.fontSize * s, strokeWidth: orig.strokeWidth * s } : box) as Layer;
  const r = resizeLayer(eff, handle, p, mods);
  const cx = r.x! + r.width! / 2;
  const cy = r.y! + r.height! / 2;
  if (orig.type === 'text') {
    const fontSize = Math.max(4, Math.round(((r as Partial<TextLayer>).fontSize! / s) * 10) / 10);
    const size = measureText({ ...orig, fontSize });
    return { fontSize, width: size.width, height: size.height, x: round2(cx - size.width / 2), y: round2(cy - size.height / 2) } as Partial<TextLayer>;
  }
  const w = r.width! / s;
  const h = r.height! / s;
  return { width: round2(w), height: round2(h), x: round2(cx - w / 2), y: round2(cy - h / 2) };
}

/** A group of layers keeps its proportions on corner drags if any member would on its own. */
export function groupKeepsRatio(layers: Layer[]): boolean {
  return layers.some((l) => l.type === 'text' || l.type === 'image');
}

/**
 * Scales one member of a multi-selection when the selection's bounds go from
 * `from` to `to`. The layer's centre moves proportionally inside the bounds and its
 * size scales along its own (possibly rotated) axes; text scales its font size.
 * `layer` is the resolved layer as shown at the playhead.
 */
export function scaleLayerToGroup(layer: Layer, from: Rect, to: Rect): Partial<Layer> {
  const kx = from.width > 0 ? to.width / from.width : 1;
  const ky = from.height > 0 ? to.height / from.height : 1;
  const s = layer.scale || 1;
  const c = boxCenter(scaledBox(layer, s));
  const nc = { x: to.x + (c.x - from.x) * kx, y: to.y + (c.y - from.y) * ky };
  const a = (layer.rotation * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  // Length of the layer's local x / y axes after the (axis-aligned) group scale.
  const fw = Math.hypot(kx * cos, ky * sin);
  const fh = Math.hypot(kx * sin, ky * cos);
  if (layer.type === 'text') {
    const fontSize = Math.max(4, Math.round(layer.fontSize * Math.sqrt(fw * fh) * 10) / 10);
    const size = measureText({ ...layer, fontSize });
    return { fontSize, width: size.width, height: size.height, x: round2(nc.x - size.width / 2), y: round2(nc.y - size.height / 2) } as Partial<TextLayer>;
  }
  const w = Math.max(1, layer.width * fw);
  const h = Math.max(1, layer.height * fh);
  return { width: round2(w), height: round2(h), x: round2(nc.x - w / 2), y: round2(nc.y - h / 2) };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
