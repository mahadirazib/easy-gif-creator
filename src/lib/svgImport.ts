/**
 * Turns an SVG file into editable layers: every path / rect / circle / ellipse /
 * line / polyline / polygon becomes a "custom path" shape layer (keeping fill,
 * stroke, gradients and opacity) and <text> becomes a text layer. The artwork is
 * fitted to 80% of the canvas, like an uploaded image, keeping its layout.
 */
import type { GifDocument, GradientFill, GradientStop, Layer, ShapeLayer, TextLayer } from '../types/document';
import { createShapeLayer, createTextLayer } from '../engine/factory';
import { MAX_STOPS, sortStops } from '../engine/gradient';
import { IDENTITY, applyMatrix, matrixScale, multiply, parsePath, parseTransform, pathBounds, serializePath, transformPath, type Bounds, type Matrix, type Seg } from '../engine/pathData';
import { parseColor } from './svgColor';

/** More layers than this would make the editor sluggish; such files import as one image instead. */
export const MAX_SVG_LAYERS = 400;

export class SvgImportError extends Error {}

export function isSvgFile(file: File): boolean {
  return file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
}

export interface SvgImportResult {
  /** Bottom → top. */
  layers: Layer[];
  /** Human-readable notes about content that couldn't be converted. */
  skipped: string[];
}

const XLINK = 'http://www.w3.org/1999/xlink';
const INHERITED = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-opacity', 'stroke-width', 'color', 'visibility', 'font-size', 'font-family', 'font-weight', 'font-style', 'text-anchor'] as const;
const OWN = ['opacity', 'display'] as const;
const PROPS = new Set<string>([...INHERITED, ...OWN]);
const NOT_RENDERED = new Set(['defs', 'clipPath', 'mask', 'symbol', 'marker', 'pattern', 'linearGradient', 'radialGradient', 'filter', 'metadata', 'title', 'desc', 'style', 'script', 'foreignObject']);
const GEOMETRY_LABELS: Record<string, string> = {
  path: 'Path',
  rect: 'Rectangle',
  circle: 'Circle',
  ellipse: 'Ellipse',
  line: 'Line',
  polyline: 'Polyline',
  polygon: 'Polygon',
};

type Style = Record<(typeof INHERITED)[number], string>;

const ROOT_STYLE: Style = {
  fill: 'black',
  'fill-opacity': '1',
  'fill-rule': 'nonzero',
  stroke: 'none',
  'stroke-opacity': '1',
  'stroke-width': '1',
  color: 'black',
  visibility: 'visible',
  'font-size': '16',
  'font-family': 'Arial, Helvetica, sans-serif',
  'font-weight': '400',
  'font-style': 'normal',
  'text-anchor': 'start',
};

interface Rule {
  tag?: string;
  id?: string;
  classes: string[];
  specificity: number;
  order: number;
  decls: Record<string, string>;
}

/** A converted element before it's placed on the canvas (coordinates in SVG viewport space). */
type Item =
  | { kind: 'shape'; name: string; segs: Seg[]; strokeWidth: number; style: Style; opacity: number; matrix: Matrix; isLine: boolean }
  | { kind: 'text'; name: string; text: string; anchor: [number, number]; fontSize: number; rotation: number; style: Style; opacity: number; matrix: Matrix };

// ---- small parsers -------------------------------------------------------------------------

function parseDecls(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of text.split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const key = part.slice(0, i).trim().toLowerCase();
    const value = part
      .slice(i + 1)
      .replace(/!important/i, '')
      .trim();
    if (key && value) out[key] = value;
  }
  return out;
}

/** Simple stylesheet support: tag, .class, #id and compounds like `path.cls-1` (no combinators). */
function parseStylesheet(css: string): Rule[] {
  const rules: Rule[] = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@[^{]+\{(?:[^{}]*\{[^}]*\})*[^}]*\}/g, '');
  const re = /([^{}]+)\{([^}]*)\}/g;
  let m: RegExpExecArray | null;
  let order = 0;
  while ((m = re.exec(clean))) {
    const decls = parseDecls(m[2]);
    for (const raw of m[1].split(',')) {
      const sel = raw.trim();
      if (!sel || /[\s>+~:[\]]/.test(sel)) continue;
      const parts = sel.match(/[.#]?[^.#]+/g) ?? [];
      const rule: Rule = { classes: [], specificity: 0, order: order++, decls };
      for (const p of parts) {
        if (p.startsWith('.')) {
          rule.classes.push(p.slice(1));
          rule.specificity += 10;
        } else if (p.startsWith('#')) {
          rule.id = p.slice(1);
          rule.specificity += 100;
        } else if (p !== '*') {
          rule.tag = p;
          rule.specificity += 1;
        }
      }
      rules.push(rule);
    }
  }
  return rules.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
}

function length(v: string | null | undefined, fallback = 0): number {
  if (v === null || v === undefined) return fallback;
  const s = v.trim();
  if (!s || s.endsWith('%')) return fallback;
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return fallback;
  if (s.endsWith('em')) return n * 16;
  if (s.endsWith('pt')) return n * (4 / 3);
  if (s.endsWith('pc')) return n * 16;
  if (s.endsWith('mm')) return n * (96 / 25.4);
  if (s.endsWith('cm')) return n * (96 / 2.54);
  if (s.endsWith('in')) return n * 96;
  return n;
}

function numbers(s: string | null): number[] {
  return (s?.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? []).map(Number);
}

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
}

/** viewBox → viewport mapping (preserveAspectRatio, default xMidYMid meet). */
function viewBoxMatrix(vb: number[], w: number, h: number, par: string | null): Matrix {
  const [vx, vy, vw, vh] = vb;
  let sx = w / vw;
  let sy = h / vh;
  const p = (par ?? '').trim();
  if (p.startsWith('none')) return [sx, 0, 0, sy, -vx * sx, -vy * sy];
  const slice = /slice/.test(p);
  const s = slice ? Math.max(sx, sy) : Math.min(sx, sy);
  sx = sy = s;
  const align = /x(Min|Mid|Max)Y(Min|Mid|Max)/.exec(p) ?? [, 'Mid', 'Mid'];
  const fx = align[1] === 'Min' ? 0 : align[1] === 'Max' ? 1 : 0.5;
  const fy = align[2] === 'Min' ? 0 : align[2] === 'Max' ? 1 : 0.5;
  return [s, 0, 0, s, -vx * s + (w - vw * s) * fx, -vy * s + (h - vh * s) * fy];
}

function attrPath(el: Element): string | null {
  const n = (a: string, f = 0) => length(el.getAttribute(a), f);
  switch (el.localName) {
    case 'path':
      return el.getAttribute('d');
    case 'rect': {
      const [x, y, w, h] = [n('x'), n('y'), n('width'), n('height')];
      if (w <= 0 || h <= 0) return null;
      let rx = el.hasAttribute('rx') ? n('rx') : NaN;
      let ry = el.hasAttribute('ry') ? n('ry') : NaN;
      if (Number.isNaN(rx)) rx = Number.isNaN(ry) ? 0 : ry;
      if (Number.isNaN(ry)) ry = rx;
      rx = Math.min(Math.max(0, rx), w / 2);
      ry = Math.min(Math.max(0, ry), h / 2);
      if (!rx || !ry) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
    }
    case 'circle':
    case 'ellipse': {
      const [cx, cy] = [n('cx'), n('cy')];
      const rx = el.localName === 'circle' ? n('r') : n('rx');
      const ry = el.localName === 'circle' ? n('r') : el.hasAttribute('ry') ? n('ry') : rx;
      if (rx <= 0 || ry <= 0) return null;
      return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
    }
    case 'line':
      return `M${n('x1')} ${n('y1')}L${n('x2')} ${n('y2')}`;
    case 'polyline':
    case 'polygon': {
      const pts = numbers(el.getAttribute('points'));
      if (pts.length < 4) return null;
      let d = `M${pts[0]} ${pts[1]}`;
      for (let i = 2; i + 1 < pts.length; i += 2) d += `L${pts[i]} ${pts[i + 1]}`;
      return el.localName === 'polygon' ? `${d}Z` : d;
    }
  }
  return null;
}

// ---- main ----------------------------------------------------------------------------------

/** Parses SVG markup into layers for `doc`. Throws SvgImportError when it can't. */
/** `fitShare`: the artwork is scaled to fit this share of the canvas (0.8 for files, smaller for icons). */
export function svgToLayers(source: string, doc: GifDocument, fitShare = 0.8): SvgImportResult {
  const xml = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = xml.documentElement;
  if (!root || root.localName !== 'svg' || xml.getElementsByTagName('parsererror').length) throw new SvgImportError('The SVG file could not be read.');

  const ids = new Map<string, Element>();
  for (const el of Array.from(xml.getElementsByTagName('*'))) {
    const id = el.getAttribute('id');
    if (id && !ids.has(id)) ids.set(id, el);
  }
  const rules = parseStylesheet(
    Array.from(xml.getElementsByTagName('style'))
      .map((s) => s.textContent ?? '')
      .join('\n'),
  );
  const skipped = new Map<string, number>();
  const note = (what: string) => skipped.set(what, (skipped.get(what) ?? 0) + 1);
  const counters = new Map<string, number>();
  const items: Item[] = [];

  const declared = (el: Element): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const p of PROPS) {
      const v = el.getAttribute(p);
      if (v !== null && v.trim()) out[p] = v.trim();
    }
    const classes = (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
    const id = el.getAttribute('id');
    for (const r of rules) {
      if (r.tag && r.tag !== el.localName) continue;
      if (r.id && r.id !== id) continue;
      if (!r.classes.every((c) => classes.includes(c))) continue;
      for (const [k, v] of Object.entries(r.decls)) if (PROPS.has(k)) out[k] = v;
    }
    const inline = el.getAttribute('style');
    if (inline) for (const [k, v] of Object.entries(parseDecls(inline))) if (PROPS.has(k)) out[k] = v;
    return out;
  };

  const nameFor = (el: Element, label: string) => {
    const id = el.getAttribute('id') ?? el.getAttribute('inkscape:label');
    if (id && id.length <= 40) return id;
    const n = (counters.get(label) ?? 0) + 1;
    counters.set(label, n);
    return `${label} ${n}`;
  };

  const walk = (el: Element, parentMatrix: Matrix, parentStyle: Style, parentOpacity: number, depth: number) => {
    if (depth > 40) return;
    const tag = el.localName;
    if (NOT_RENDERED.has(tag)) return;
    if (tag === 'image') {
      note('embedded image');
      return;
    }
    const d = declared(el);
    if (d.display === 'none') return;
    const style: Style = { ...parentStyle };
    for (const p of INHERITED) if (d[p] && d[p] !== 'inherit') style[p] = d[p];
    const opacity = parentOpacity * clamp01(d.opacity !== undefined ? parseFloat(d.opacity) : 1);
    let m = multiply(parentMatrix, parseTransform(el.getAttribute('transform')));
    if (el.hasAttribute('filter')) note('filter effect');
    if (el.hasAttribute('clip-path') || el.hasAttribute('mask')) note('clip path / mask');

    const children = () => {
      for (const c of Array.from(el.children)) walk(c, m, style, opacity, depth + 1);
    };

    switch (tag) {
      case 'svg': {
        if (depth > 0) {
          m = multiply(m, [1, 0, 0, 1, length(el.getAttribute('x')), length(el.getAttribute('y'))]);
          const vb = numbers(el.getAttribute('viewBox'));
          const w = length(el.getAttribute('width'), vb[2] ?? 0);
          const h = length(el.getAttribute('height'), vb[3] ?? 0);
          if (vb.length === 4 && vb[2] > 0 && vb[3] > 0 && w > 0 && h > 0) m = multiply(m, viewBoxMatrix(vb, w, h, el.getAttribute('preserveAspectRatio')));
        }
        children();
        return;
      }
      case 'g':
      case 'a':
      case 'switch':
        children();
        return;
      case 'use': {
        const href = el.getAttribute('href') ?? el.getAttributeNS(XLINK, 'href') ?? el.getAttribute('xlink:href');
        const target = href?.startsWith('#') ? ids.get(href.slice(1)) : undefined;
        if (!target || target === el || target.contains(el)) return;
        m = multiply(m, [1, 0, 0, 1, length(el.getAttribute('x')), length(el.getAttribute('y'))]);
        if (target.localName === 'symbol') {
          const vb = numbers(target.getAttribute('viewBox'));
          const w = length(el.getAttribute('width'), vb[2] ?? 0);
          const h = length(el.getAttribute('height'), vb[3] ?? 0);
          if (vb.length === 4 && vb[2] > 0 && vb[3] > 0 && w > 0 && h > 0) m = multiply(m, viewBoxMatrix(vb, w, h, target.getAttribute('preserveAspectRatio')));
          for (const c of Array.from(target.children)) walk(c, m, style, opacity, depth + 1);
        } else {
          walk(target, m, style, opacity, depth + 1);
        }
        return;
      }
      case 'text': {
        if (style.visibility === 'hidden') return;
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (!text) return;
        const firstSpan = el.querySelector('tspan');
        const x = numbers(el.getAttribute('x') ?? firstSpan?.getAttribute('x') ?? '0')[0] ?? 0;
        const y = numbers(el.getAttribute('y') ?? firstSpan?.getAttribute('y') ?? '0')[0] ?? 0;
        items.push({
          kind: 'text',
          name: nameFor(el, 'Text'),
          text,
          anchor: applyMatrix(m, x, y),
          fontSize: length(style['font-size'], 16) * matrixScale(m),
          rotation: (Math.atan2(m[1], m[0]) * 180) / Math.PI,
          style,
          opacity,
          matrix: m,
        });
        return;
      }
    }
    const label = GEOMETRY_LABELS[tag];
    if (!label) return;
    if (style.visibility === 'hidden') return;
    const data = attrPath(el);
    if (!data) return;
    const segs = transformPath(parsePath(data), m);
    if (!pathBounds(segs)) return;
    items.push({ kind: 'shape', name: nameFor(el, label), segs, strokeWidth: length(style['stroke-width'], 1) * matrixScale(m), style, opacity, matrix: m, isLine: tag === 'line' });
  };

  // Root viewport: viewBox mapped onto width × height (either may be missing).
  const vb = numbers(root.getAttribute('viewBox'));
  const hasVb = vb.length === 4 && vb[2] > 0 && vb[3] > 0;
  let W = length(root.getAttribute('width'), hasVb ? vb[2] : 0);
  let H = length(root.getAttribute('height'), hasVb ? vb[3] : 0);
  if (hasVb && !root.getAttribute('height') && W) H = (W * vb[3]) / vb[2];
  if (hasVb && !root.getAttribute('width') && H) W = (H * vb[2]) / vb[3];
  const rootMatrix: Matrix = hasVb && W > 0 && H > 0 ? viewBoxMatrix(vb, W, H, root.getAttribute('preserveAspectRatio')) : IDENTITY;

  walk(root, rootMatrix, ROOT_STYLE, 1, 0);

  if (items.length > MAX_SVG_LAYERS) throw new SvgImportError(`This SVG has ${items.length} shapes — more than ${MAX_SVG_LAYERS} would be too slow to edit.`);

  // Region to fit: the declared viewport, else the artwork's own bounds.
  let region: Bounds | null = W > 0 && H > 0 ? { x: 0, y: 0, width: W, height: H } : null;
  if (!region) {
    const all = items.flatMap((it) => (it.kind === 'shape' ? [pathBounds(it.segs)!] : [{ x: it.anchor[0], y: it.anchor[1] - it.fontSize, width: it.fontSize * it.text.length * 0.6, height: it.fontSize }]));
    if (all.length === 0) return { layers: [], skipped: describe(skipped) };
    const x0 = Math.min(...all.map((b) => b.x));
    const y0 = Math.min(...all.map((b) => b.y));
    region = { x: x0, y: y0, width: Math.max(1, Math.max(...all.map((b) => b.x + b.width)) - x0), height: Math.max(1, Math.max(...all.map((b) => b.y + b.height)) - y0) };
  }
  const k = Math.min((doc.width * fitShare) / region.width, (doc.height * fitShare) / region.height);
  const fit: Matrix = [k, 0, 0, k, doc.width / 2 - (region.x + region.width / 2) * k, doc.height / 2 - (region.y + region.height / 2) * k];

  const layers: Layer[] = [];
  for (const it of items) {
    const layer = it.kind === 'shape' ? shapeLayer(it, fit, k, doc, ids) : textLayer(it, fit, k, doc, ids);
    if (layer) layers.push(layer);
  }
  return { layers, skipped: describe(skipped) };
}

function describe(skipped: Map<string, number>): string[] {
  return [...skipped].map(([what, n]) => `${n} ${what}${n > 1 ? 's' : ''}`);
}

// ---- paint ----------------------------------------------------------------------------------

type Paint = { kind: 'none' } | { kind: 'color'; hex: string; alpha: number } | { kind: 'gradient'; fill: GradientFill; hex: string };

function resolvePaint(value: string, style: Style, ids: Map<string, Element>, box: Bounds, m: Matrix): Paint {
  const v = value.trim();
  if (!v || v === 'none') return { kind: 'none' };
  const url = /^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)\s*(.*)$/.exec(v);
  if (url) {
    const g = ids.get(url[1]);
    const grad = g ? gradientFrom(g, ids, box, m) : null;
    if (grad) return grad;
    // Patterns etc.: use the fallback colour after url(), else a neutral grey.
    return url[2] ? resolvePaint(url[2], style, ids, box, m) : { kind: 'color', hex: '#888888', alpha: 1 };
  }
  if (v === 'currentcolor' || v === 'currentColor') return resolvePaint(style.color === 'currentColor' ? 'black' : style.color, style, ids, box, m);
  const c = parseColor(v);
  return c ? { kind: 'color', hex: c.hex, alpha: c.alpha } : { kind: 'color', hex: '#000000', alpha: 1 };
}

/** Attribute lookup that follows a gradient's href chain (gradients inherit from each other). */
function gradAttr(el: Element, name: string, ids: Map<string, Element>): string | null {
  let cur: Element | undefined = el;
  for (let i = 0; cur && i < 8; i++) {
    const v = cur.getAttribute(name);
    if (v !== null) return v;
    const href: string | null = cur.getAttribute('href') ?? cur.getAttributeNS(XLINK, 'href') ?? cur.getAttribute('xlink:href');
    cur = href?.startsWith('#') ? ids.get(href.slice(1)) : undefined;
  }
  return null;
}

function gradientFrom(el: Element, ids: Map<string, Element>, box: Bounds, m: Matrix): Paint | null {
  if (el.localName !== 'linearGradient' && el.localName !== 'radialGradient') return null;
  // Stops come from the first gradient in the href chain that has any.
  let src: Element | undefined = el;
  let stopsEls: Element[] = [];
  for (let i = 0; src && i < 8; i++) {
    stopsEls = Array.from(src.children).filter((c) => c.localName === 'stop');
    if (stopsEls.length) break;
    const href: string | null = src.getAttribute('href') ?? src.getAttributeNS(XLINK, 'href') ?? src.getAttribute('xlink:href');
    src = href?.startsWith('#') ? ids.get(href.slice(1)) : undefined;
  }
  let last = 0;
  let stops: GradientStop[] = stopsEls.map((s) => {
    const decl = parseDecls(s.getAttribute('style') ?? '');
    const raw = s.getAttribute('offset') ?? '0';
    let offset = raw.trim().endsWith('%') ? parseFloat(raw) / 100 : parseFloat(raw);
    offset = Math.max(last, clamp01(Number.isFinite(offset) ? offset : 0));
    last = offset;
    const color = parseColor(decl['stop-color'] ?? s.getAttribute('stop-color') ?? 'black')?.hex ?? '#000000';
    return { offset, color };
  });
  if (stops.length === 0) return null;
  if (stops.length === 1) return { kind: 'color', hex: stops[0].color, alpha: 1 };
  if (stops.length > MAX_STOPS) {
    const n = stops.length;
    stops = Array.from({ length: MAX_STOPS }, (_, i) => stops[Math.round((i * (n - 1)) / (MAX_STOPS - 1))]);
  }
  const fill: GradientFill = { fillType: el.localName === 'radialGradient' ? 'radial' : 'linear', gradientStops: sortStops(stops), gradientAngle: 90 };
  if (fill.fillType === 'linear') {
    const frac = (name: string, def: number) => {
      const v = gradAttr(el, name, ids);
      if (v === null) return def;
      return v.trim().endsWith('%') ? parseFloat(v) / 100 : parseFloat(v);
    };
    const userSpace = gradAttr(el, 'gradientUnits', ids) === 'userSpaceOnUse';
    let dx = frac('x2', userSpace ? 0 : 1) - frac('x1', 0);
    let dy = frac('y2', 0) - frac('y1', 0);
    const gt = parseTransform(gradAttr(el, 'gradientTransform', ids));
    [dx, dy] = [gt[0] * dx + gt[2] * dy, gt[1] * dx + gt[3] * dy];
    if (userSpace) [dx, dy] = [m[0] * dx + m[2] * dy, m[1] * dx + m[3] * dy];
    else [dx, dy] = [dx * box.width, dy * box.height];
    if (Number.isFinite(dx) && Number.isFinite(dy) && (dx || dy)) fill.gradientAngle = Math.round((((Math.atan2(dx, -dy) * 180) / Math.PI) % 360 + 360) % 360);
  }
  return { kind: 'gradient', fill, hex: stops[0].color };
}

// ---- layers ---------------------------------------------------------------------------------

function shapeLayer(it: Extract<Item, { kind: 'shape' }>, fit: Matrix, k: number, doc: GifDocument, ids: Map<string, Element>): ShapeLayer | null {
  const segs = transformPath(it.segs, fit);
  const b = pathBounds(segs);
  if (!b) return null;
  const fillPaint = it.isLine ? ({ kind: 'none' } as Paint) : resolvePaint(it.style.fill, it.style, ids, b, it.matrix);
  const strokePaint = resolvePaint(it.style.stroke, it.style, ids, b, it.matrix);
  const sw = Math.round(it.strokeWidth * k * 100) / 100;
  const hasFill = fillPaint.kind !== 'none' && (fillPaint.kind !== 'color' || fillPaint.alpha > 0);
  const hasStroke = strokePaint.kind !== 'none' && sw > 0 && (strokePaint.kind !== 'color' || strokePaint.alpha > 0);
  if (!hasFill && !hasStroke) return null;
  const alpha = (p: Paint) => (p.kind === 'color' ? p.alpha : 1);
  const opacity = it.opacity * (hasFill ? alpha(fillPaint) * clamp01(parseFloat(it.style['fill-opacity'])) : alpha(strokePaint) * clamp01(parseFloat(it.style['stroke-opacity'])));
  const inset = hasStroke ? sw / 2 : 0;
  const base = createShapeLayer(doc, 'path');
  return {
    ...base,
    name: it.name,
    x: round2(b.x - inset),
    y: round2(b.y - inset),
    width: Math.max(1, round2(b.width + inset * 2)),
    height: Math.max(1, round2(b.height + inset * 2)),
    pathData: serializePath(segs, -b.x, -b.y),
    fillRule: it.style['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero',
    fillEnabled: hasFill,
    fill: fillPaint.kind === 'none' ? base.fill : fillPaint.hex,
    ...(fillPaint.kind === 'gradient' ? fillPaint.fill : { fillType: 'solid' as const }),
    strokeEnabled: hasStroke,
    stroke: strokePaint.kind === 'none' ? base.stroke : strokePaint.hex,
    strokeWidth: hasStroke ? sw : base.strokeWidth,
    opacity: round4(opacity),
  };
}

function textLayer(it: Extract<Item, { kind: 'text' }>, fit: Matrix, k: number, doc: GifDocument, ids: Map<string, Element>): TextLayer | null {
  const fontSize = Math.max(4, Math.round(it.fontSize * k * 10) / 10);
  const [ax, ay] = applyMatrix(fit, it.anchor[0], it.anchor[1]);
  const box = { x: ax, y: ay - fontSize, width: fontSize * it.text.length * 0.6, height: fontSize };
  const fillPaint = resolvePaint(it.style.fill, it.style, ids, box, it.matrix);
  const strokePaint = resolvePaint(it.style.stroke, it.style, ids, box, it.matrix);
  const weight = it.style['font-weight'] === 'bold' || it.style['font-weight'] === 'bolder' ? 700 : it.style['font-weight'] === 'normal' || it.style['font-weight'] === 'lighter' ? 400 : Math.round(parseFloat(it.style['font-weight']) / 100) * 100 || 400;
  const anchor = it.style['text-anchor'];
  const align = anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';
  const sw = length(it.style['stroke-width'], 1) * matrixScale(it.matrix) * k;
  const hasStroke = strokePaint.kind !== 'none' && sw > 0;
  const layer = createTextLayer(doc, it.text, {
    name: it.name,
    fontSize,
    fontFamily: it.style['font-family'].replace(/'/g, '"'),
    fontWeight: Math.min(900, Math.max(100, weight)),
    fontStyle: it.style['font-style'] === 'italic' || it.style['font-style'] === 'oblique' ? 'italic' : 'normal',
    align,
    color: fillPaint.kind === 'none' ? 'rgba(0,0,0,0)' : fillPaint.hex,
    ...(fillPaint.kind === 'gradient' ? fillPaint.fill : { fillType: 'solid' as const }),
    strokeEnabled: hasStroke,
    strokeColor: strokePaint.kind === 'none' ? '#ffffff' : strokePaint.hex,
    strokeWidth: hasStroke ? Math.round(sw * 10) / 10 : 4,
    opacity: round4(it.opacity * (fillPaint.kind === 'color' ? fillPaint.alpha : 1) * clamp01(parseFloat(it.style['fill-opacity']))),
  });
  // Place the box so the text's baseline anchor lands where the SVG puts it.
  const pad = (layer.height - fontSize * layer.lineHeight) / 2;
  const left = align === 'left' ? ax - pad : align === 'right' ? ax - layer.width + pad : ax - layer.width / 2;
  const top = ay - pad - (fontSize * layer.lineHeight) / 2 - fontSize * 0.32;
  // SVG rotates around the anchor; we rotate around the box centre — move the centre accordingly.
  const r = (it.rotation * Math.PI) / 180;
  const cx0 = left + layer.width / 2 - ax;
  const cy0 = top + layer.height / 2 - ay;
  const cx = ax + cx0 * Math.cos(r) - cy0 * Math.sin(r);
  const cy = ay + cx0 * Math.sin(r) + cy0 * Math.cos(r);
  return { ...layer, x: round2(cx - layer.width / 2), y: round2(cy - layer.height / 2), rotation: round2(it.rotation) };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function round4(n: number): number {
  return Math.round(clamp01(n) * 10000) / 10000;
}
