import { nanoid } from 'nanoid';
import type { Background, GifDocument, GradientFill, ImageLayer, Layer, ShapeKind, ShapeLayer, TextLayer } from '../types/document';
import { defaultAnimation } from './animation';
import { SHAPE_LABELS } from './shapes';
import { measureText } from './text';

export const DEFAULT_DURATION = 3;
export const DEFAULT_FPS = 15;
export const MIN_DURATION = 0.5;
export const MAX_DURATION = 15;
export const FPS_OPTIONS = [5, 10, 12, 15, 20, 24, 25, 30];
export const MAX_DOC_SIZE = 2000;
export const MIN_DOC_SIZE = 16;

export const FONT_FAMILIES = [
  'Arial, Helvetica, sans-serif',
  'Verdana, Geneva, sans-serif',
  'Tahoma, Geneva, sans-serif',
  '"Trebuchet MS", sans-serif',
  'Impact, "Arial Black", sans-serif',
  '"Arial Black", Gadget, sans-serif',
  'Georgia, serif',
  '"Times New Roman", Times, serif',
  '"Courier New", Courier, monospace',
  '"Comic Sans MS", "Comic Sans", cursive',
  'system-ui, sans-serif',
];

export function fontLabel(family: string): string {
  return family.split(',')[0].replace(/"/g, '').trim();
}

export function newId(): string {
  return nanoid(10);
}

export function defaultBackground(): Background {
  return { type: 'color', color: '#ffffff', image: null, fit: 'cover' };
}

export function createDocument(width = 500, height = 500, background: Background = defaultBackground()): GifDocument {
  return {
    width,
    height,
    background,
    layers: [],
    groups: [],
    duration: DEFAULT_DURATION,
    fps: DEFAULT_FPS,
    loop: true,
  };
}

function nextName(doc: GifDocument, base: string): string {
  const re = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (\\d+)$`);
  let max = 0;
  for (const l of doc.layers) {
    const m = re.exec(l.name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${base} ${max + 1}`;
}

function base(doc: GifDocument, name: string): Omit<Layer, 'type'> {
  return {
    id: newId(),
    name: nextName(doc, name),
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    opacity: 1,
    scale: 1,
    visible: true,
    locked: false,
    startTime: 0,
    endTime: doc.duration,
    fadeIn: 0,
    fadeOut: 0,
    animation: defaultAnimation(),
    keyframes: {},
    maskId: null,
    maskMode: 'inside',
    groupId: null,
    motionSmoothing: 0,
  };
}

/** A solid fill with a ready-to-use two-colour gradient waiting behind it. */
export function defaultGradient(from: string, to: string): GradientFill {
  return {
    fillType: 'solid',
    gradientStops: [
      { offset: 0, color: from },
      { offset: 1, color: to },
    ],
    gradientAngle: 90,
  };
}

const SHAPE_NAMES: Record<ShapeKind, string> = {
  ...SHAPE_LABELS,
  circle: 'Circle',
  roundRect: 'Rounded Rect',
  path: 'Path',
};

export function createShapeLayer(doc: GifDocument, shape: ShapeKind, partial: Partial<ShapeLayer> = {}): ShapeLayer {
  const size = Math.round(Math.min(doc.width, doc.height) * 0.4);
  const isLine = shape === 'line';
  const isArrow = shape === 'arrow';
  const width = partial.width ?? size;
  const height = partial.height ?? (isLine ? 12 : isArrow ? Math.round(size * 0.5) : size);
  const layer: ShapeLayer = {
    ...base(doc, SHAPE_NAMES[shape]),
    type: 'shape',
    shape,
    x: Math.round((doc.width - width) / 2),
    y: Math.round((doc.height - height) / 2),
    width,
    height,
    fill: '#ef4444',
    fillEnabled: !isLine,
    ...defaultGradient('#f97316', '#db2777'),
    stroke: '#111827',
    strokeWidth: isLine ? 6 : 8,
    strokeEnabled: isLine,
    cornerRadius: Math.round(size * 0.15),
    points: shape === 'polygon' ? 6 : 5,
    innerRatio: 0.45,
    pathData: '',
    fillRule: 'nonzero',
    drawStart: 0,
    drawEnd: 1,
    drawFill: false,
    ...partial,
  };
  return layer;
}

export function createTextLayer(doc: GifDocument, text = 'Your text', partial: Partial<TextLayer> = {}): TextLayer {
  const draft: TextLayer = {
    ...base(doc, 'Text'),
    type: 'text',
    text,
    fontFamily: FONT_FAMILIES[0],
    fontSize: Math.max(12, Math.round(Math.min(doc.width, doc.height) / 10)),
    fontWeight: 700,
    fontStyle: 'normal',
    color: '#111827',
    ...defaultGradient('#6366f1', '#ec4899'),
    align: 'center',
    lineHeight: 1.2,
    letterSpacing: 0,
    strokeEnabled: false,
    strokeColor: '#ffffff',
    strokeWidth: 4,
    shadowEnabled: false,
    shadowColor: 'rgba(0,0,0,0.5)',
    shadowBlur: 6,
    shadowOffsetX: 2,
    shadowOffsetY: 2,
    ...partial,
  };
  const size = measureText(draft);
  return {
    ...draft,
    width: size.width,
    height: size.height,
    x: partial.x ?? Math.round((doc.width - size.width) / 2),
    y: partial.y ?? Math.round((doc.height - size.height) / 2),
  };
}

export function createImageLayer(
  doc: GifDocument,
  src: string,
  naturalWidth: number,
  naturalHeight: number,
  partial: Partial<ImageLayer> = {},
): ImageLayer {
  // Fit inside 80% of the canvas, never upscale.
  const fit = Math.min(1, (doc.width * 0.8) / naturalWidth, (doc.height * 0.8) / naturalHeight);
  const width = Math.max(1, Math.round(naturalWidth * fit));
  const height = Math.max(1, Math.round(naturalHeight * fit));
  return {
    ...base(doc, 'Image'),
    type: 'image',
    src,
    naturalWidth,
    naturalHeight,
    width,
    height,
    x: Math.round((doc.width - width) / 2),
    y: Math.round((doc.height - height) / 2),
    ...partial,
  };
}

/** Re-measures a text layer, keeping its centre fixed. */
export function refitText(layer: TextLayer): TextLayer {
  const size = measureText(layer);
  const cx = layer.x + layer.width / 2;
  const cy = layer.y + layer.height / 2;
  return { ...layer, width: size.width, height: size.height, x: round2(cx - size.width / 2), y: round2(cy - size.height / 2) };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * After cloning a set of layers together, point each clone's mask at the cloned
 * mask (when the mask was copied too), so a copied "photo + circle mask" pair
 * stays a pair instead of both photos sharing the original circle.
 */
export function remapMasks(originals: Layer[], clones: Layer[]): void {
  const map = new Map(originals.map((o, i) => [o.id, clones[i].id]));
  for (const c of clones) if (c.maskId && map.has(c.maskId)) c.maskId = map.get(c.maskId)!;
}

export function cloneLayer(layer: Layer, doc: GifDocument, offset = 12): Layer {
  const copyName = `${layer.name} copy`;
  let name = copyName;
  let i = 2;
  const names = new Set(doc.layers.map((l) => l.name));
  while (names.has(name)) name = `${copyName} ${i++}`;
  const copy = structuredClone(layer);
  for (const prop of ['x', 'y'] as const) {
    copy.keyframes[prop] = copy.keyframes[prop]?.map((k) => ({ ...k, value: (k.value as number) + offset }));
    if (!copy.keyframes[prop]) delete copy.keyframes[prop];
  }
  return { ...copy, id: newId(), name, x: layer.x + offset, y: layer.y + offset } as Layer;
}
