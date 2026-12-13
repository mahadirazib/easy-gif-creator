import type { Background, GifDocument, ImageLayer, Layer, ShapeLayer, TextLayer } from '../types/document';
import { computeAnimationState, isLayerActive, type AnimationState } from './animation';
import { DEG } from './geometry';
import { getImage } from './imageCache';
import { fadeFactor, resolveLayer } from './keyframes';
import { fillStyleFor } from './gradient';
import { traceShape } from './shapes';
import { fillReveal, flattenShape, isTrimmed, traceTrimmed } from './strokeDraw';
import { fontString, textLines, textPadding } from './text';

export type ImageResolver = (src: string | null | undefined) => CanvasImageSource | null;

export interface RenderOptions {
  /** Output pixels per document pixel. */
  scale?: number;
  /** Resolve image sources; defaults to the shared image cache. */
  resolveImage?: ImageResolver;
  /** Skip these layer ids (e.g. while editing text inline). */
  hiddenIds?: ReadonlySet<string>;
  /**
   * Editor only: mask layers to also draw as a faint ghost so they can be seen
   * while being positioned. Never set for export.
   */
  ghostMaskIds?: ReadonlySet<string>;
}

/** Ids of layers that some other layer uses as its mask. Those aren't drawn themselves. */
export function maskLayerIds(doc: GifDocument): Set<string> {
  const ids = new Set(doc.layers.map((l) => l.id));
  const out = new Set<string>();
  for (const l of doc.layers) if (l.maskId && l.maskId !== l.id && ids.has(l.maskId)) out.add(l.maskId);
  return out;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * Renders the document at absolute time `t` (seconds). The editor preview and the
 * GIF exporter both call this, so what you see is exactly what gets exported.
 */
export function renderFrame(ctx: Ctx, doc: GifDocument, t: number, opts: RenderOptions = {}): void {
  const scale = opts.scale ?? 1;
  const resolve = opts.resolveImage ?? getImage;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Clip to the document so slide-in effects don't bleed outside.
  ctx.beginPath();
  ctx.rect(0, 0, doc.width, doc.height);
  ctx.clip();

  drawBackground(ctx, doc, doc.background, resolve);

  const masks = maskLayerIds(doc);
  const byId = new Map(doc.layers.map((l) => [l.id, l]));
  for (const layer of doc.layers) {
    if (opts.hiddenIds?.has(layer.id)) continue;
    if (masks.has(layer.id)) {
      // A mask is a stencil, not artwork. In the editor it can be ghosted while selected.
      if (opts.ghostMaskIds?.has(layer.id) && isLayerActive(layer, t)) drawAnimated(ctx, layer, t, doc, resolve, 0.35);
      continue;
    }
    if (!isLayerActive(layer, t)) continue;
    const mask = layer.maskId && layer.maskId !== layer.id ? byId.get(layer.maskId) : undefined;
    if (mask) drawMasked(ctx, layer, mask, layer.maskMode, t, doc, resolve);
    else drawAnimated(ctx, layer, t, doc, resolve);
  }
  ctx.restore();
}

/** Draws a layer at time t: keyframes set the base values; preset, static scale and fades stack on top. */
function drawAnimated(ctx: Ctx, layer: Layer, t: number, doc: GifDocument, resolve: ImageResolver, alpha = 1): void {
  const resolved = resolveLayer(layer, t);
  const anim = computeAnimationState(resolved, t, doc);
  anim.scale *= resolved.scale;
  anim.opacity *= fadeFactor(resolved, t) * alpha;
  drawLayer(ctx, resolved, anim, resolve);
}

// Two reusable scratch canvases for masking (one per rendering context: main thread or worker).
type Scratch = { canvas: OffscreenCanvas | HTMLCanvasElement; ctx: Ctx };
let scratch: [Scratch, Scratch] | null = null;

function makeScratch(w: number, h: number): Scratch | null {
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : null;
  const ctx = canvas?.getContext('2d') as Ctx | null | undefined;
  return canvas && ctx ? { canvas, ctx } : null;
}

function getScratch(w: number, h: number): [Scratch, Scratch] | null {
  if (!scratch) {
    const a = makeScratch(w, h);
    const b = makeScratch(w, h);
    if (!a || !b) return null;
    scratch = [a, b];
  }
  for (const s of scratch) {
    if (s.canvas.width !== w || s.canvas.height !== h) {
      s.canvas.width = w;
      s.canvas.height = h;
    }
  }
  return scratch;
}

function prepare(s: Scratch, from: Ctx): void {
  s.ctx.setTransform(1, 0, 0, 1, 0, 0);
  s.ctx.globalAlpha = 1;
  s.ctx.globalCompositeOperation = 'source-over';
  s.ctx.clearRect(0, 0, s.canvas.width, s.canvas.height);
  s.ctx.setTransform(from.getTransform());
  s.ctx.imageSmoothingEnabled = true;
  s.ctx.imageSmoothingQuality = 'high';
}

/**
 * Draws `layer` through `mask`: the layer and the mask are rendered on their own
 * canvases, the mask's alpha keeps (inside) or removes (outside) the layer's pixels,
 * and the result is composited onto the frame. A mask outside its time window is empty.
 */
function drawMasked(ctx: Ctx, layer: Layer, mask: Layer, mode: 'inside' | 'outside', t: number, doc: GifDocument, resolve: ImageResolver): void {
  const pair = getScratch(ctx.canvas.width, ctx.canvas.height);
  if (!pair) {
    drawAnimated(ctx, layer, t, doc, resolve);
    return;
  }
  const [content, stencil] = pair;
  prepare(content, ctx);
  drawAnimated(content.ctx, layer, t, doc, resolve);
  prepare(stencil, ctx);
  if (isLayerActive(mask, t)) drawAnimated(stencil.ctx, mask, t, doc, resolve);
  content.ctx.setTransform(1, 0, 0, 1, 0, 0);
  content.ctx.globalCompositeOperation = mode === 'inside' ? 'destination-in' : 'destination-out';
  content.ctx.drawImage(stencil.canvas, 0, 0);
  content.ctx.globalCompositeOperation = 'source-over';

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.drawImage(content.canvas, 0, 0);
  ctx.restore();
}

function drawBackground(ctx: Ctx, doc: GifDocument, bg: Background, resolve: ImageResolver): void {
  if (bg.type === 'transparent') return;
  if (bg.type === 'color' || bg.type === 'image') {
    // An image background still gets its colour underneath (visible with "contain").
    ctx.fillStyle = bg.color;
    ctx.fillRect(0, 0, doc.width, doc.height);
  }
  if (bg.type === 'image' && bg.image) {
    const img = resolve(bg.image);
    if (!img) return;
    const iw = (img as HTMLImageElement).naturalWidth || (img as { width: number }).width;
    const ih = (img as HTMLImageElement).naturalHeight || (img as { height: number }).height;
    if (!iw || !ih) return;
    let dw = doc.width;
    let dh = doc.height;
    if (bg.fit !== 'stretch') {
      const s = bg.fit === 'cover' ? Math.max(doc.width / iw, doc.height / ih) : Math.min(doc.width / iw, doc.height / ih);
      dw = iw * s;
      dh = ih * s;
    }
    ctx.drawImage(img, (doc.width - dw) / 2, (doc.height - dh) / 2, dw, dh);
  }
}

export function drawLayer(ctx: Ctx, layer: Layer, anim: AnimationState, resolve: ImageResolver): void {
  const opacity = Math.max(0, Math.min(1, layer.opacity * anim.opacity));
  if (opacity <= 0 || anim.scale <= 0) return;
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(layer.x + layer.width / 2 + anim.dx, layer.y + layer.height / 2 + anim.dy);
  ctx.rotate((layer.rotation + anim.rotation) * DEG);
  if (anim.scale !== 1) ctx.scale(anim.scale, anim.scale);
  switch (layer.type) {
    case 'shape':
      drawShape(ctx, layer);
      break;
    case 'text':
      drawText(ctx, layer);
      break;
    case 'image':
      drawImageLayer(ctx, layer, resolve);
      break;
  }
  ctx.restore();
}

function drawShape(ctx: Ctx, layer: ShapeLayer): void {
  const isLine = layer.shape === 'line';
  const stroke = isLine || (layer.strokeEnabled && layer.strokeWidth > 0);
  const inset = stroke && !isLine ? layer.strokeWidth / 2 : 0;
  ctx.beginPath();
  traceShape(ctx as CanvasRenderingContext2D, layer, layer.width, layer.height, inset);
  const reveal = fillReveal(layer);
  if (layer.fillEnabled && !isLine && reveal > 0) {
    ctx.fillStyle = fillStyleFor(ctx, layer, layer.fill, layer.width, layer.height);
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = alpha * reveal;
    ctx.fill(layer.shape === 'path' ? layer.fillRule : 'nonzero');
    ctx.globalAlpha = alpha;
  }
  if (stroke && layer.strokeWidth > 0 && isTrimmed(layer)) {
    // Line drawing: stroke only the visible stretch of every sub-path.
    ctx.beginPath();
    traceTrimmed(ctx, flattenShape(layer, layer.width, layer.height, inset), layer.drawStart, layer.drawEnd);
  }
  if (stroke && layer.strokeWidth > 0 && layer.drawEnd > layer.drawStart) {
    ctx.lineWidth = layer.strokeWidth;
    ctx.strokeStyle = layer.stroke;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }
}

function drawText(ctx: Ctx, layer: TextLayer): void {
  const lines = textLines(layer.text);
  const pad = textPadding(layer);
  const lineH = layer.fontSize * layer.lineHeight;
  ctx.font = fontString(layer);
  if ('letterSpacing' in ctx) (ctx as { letterSpacing: string }).letterSpacing = `${layer.letterSpacing}px`;
  ctx.textAlign = layer.align;
  ctx.textBaseline = 'middle';
  const x = layer.align === 'left' ? -layer.width / 2 + pad : layer.align === 'right' ? layer.width / 2 - pad : 0;
  const top = -layer.height / 2 + pad;
  // One gradient across the whole text box, so multi-line text shares it.
  const fill = fillStyleFor(ctx, layer, layer.color, layer.width, layer.height);

  lines.forEach((line, i) => {
    const y = top + lineH * (i + 0.5);
    if (layer.shadowEnabled) {
      ctx.shadowColor = layer.shadowColor;
      ctx.shadowBlur = layer.shadowBlur;
      ctx.shadowOffsetX = layer.shadowOffsetX;
      ctx.shadowOffsetY = layer.shadowOffsetY;
    }
    if (layer.strokeEnabled && layer.strokeWidth > 0) {
      ctx.lineWidth = layer.strokeWidth;
      ctx.strokeStyle = layer.strokeColor;
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.strokeText(line, x, y);
      // Only cast the shadow once (from the outline).
      ctx.shadowColor = 'transparent';
    }
    ctx.fillStyle = fill;
    ctx.fillText(line, x, y);
    ctx.shadowColor = 'transparent';
  });
}

function drawImageLayer(ctx: Ctx, layer: ImageLayer, resolve: ImageResolver): void {
  const img = resolve(layer.src);
  if (!img) return;
  ctx.drawImage(img, -layer.width / 2, -layer.height / 2, layer.width, layer.height);
}

/** Every image src referenced by a document (layers + background). */
export function documentImageSources(doc: GifDocument): string[] {
  const out: string[] = [];
  if (doc.background.type === 'image' && doc.background.image) out.push(doc.background.image);
  for (const l of doc.layers) if (l.type === 'image') out.push(l.src);
  return out;
}

/** Frame times for a document at the given fps: [0, 1/fps, 2/fps, …] covering the duration. */
export function frameTimes(duration: number, fps: number): number[] {
  const count = frameCount(duration, fps);
  return Array.from({ length: count }, (_, i) => i / fps);
}

export function frameCount(duration: number, fps: number): number {
  return Math.max(1, Math.round(duration * fps));
}

/** Snap an arbitrary time to the start of the frame it falls in. */
export function snapToFrame(t: number, fps: number, duration: number): number {
  const count = frameCount(duration, fps);
  const idx = Math.min(count - 1, Math.max(0, Math.floor(t * fps + 1e-6)));
  return idx / fps;
}
