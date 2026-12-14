/**
 * Applies validated AI actions to a document: pure (doc in → doc out), so the
 * whole plan becomes a single undo step and is unit-testable without a model.
 *
 * AI coordinate convention: positions (`at`, `from`, `to`, x / y keyframes) are
 * the layer's CENTRE in canvas pixels; times are absolute seconds on the timeline.
 */
import type { GifDocument, Keyframe, KeyProp, Layer, ShapeLayer } from '../types/document';
import { createShapeLayer, createTextLayer, refitText } from '../engine/factory';
import { presetSettings } from '../engine/animation';
import { newKeyframeId, round4 } from '../engine/keyframes';
import { geometryTags } from './context';
import { layerAABB, unionRects, type Rect } from '../engine/geometry';
import { parseColor } from '../lib/svgColor';
import type { AiAction, DrawEffect, PositionWord } from './schema';
import { DRAW_EFFECTS } from './schema';
import { svgToLayers } from '../lib/svgImport';
import { groupLayers } from '../engine/groups';
import { drawPresetPatch } from '../engine/strokeDraw';

export interface ExecResult {
  doc: GifDocument;
  /** Layers created or changed (selected afterwards). */
  touched: string[];
  /** One short line per applied action. */
  log: string[];
  /** Problems that didn't stop the rest of the plan. */
  errors: string[];
}

type Pos = PositionWord | { x: number; y: number };

const SIZES = { small: 0.15, medium: 0.3, large: 0.5 } as const;

function hex(color: string | undefined): string | null {
  if (!color) return null;
  return parseColor(color)?.hex ?? null;
}

/**
 * Outline only (`on`) or filled again. The outline keeps an existing stroke,
 * otherwise it takes the colour asked for, or the old fill (dark grey if that
 * is white-ish and would vanish on a light canvas). `width` = the box the
 * stroke width is based on (a whole icon, so every part gets the same line).
 */
export function outlinePatch(l: Layer, on: boolean, color: string | null, width = Math.min(l.width, l.height)): Partial<ShapeLayer> | null {
  if (l.type !== 'shape') return null;
  if (!on) return { fillEnabled: true, fillType: 'solid', fill: color ?? (l.fillEnabled ? l.fill : l.stroke) };
  const pale = /^#(f[0-9a-f]){3}/i.test(l.fill);
  const stroke = color ?? (l.strokeEnabled && l.strokeWidth > 0 ? l.stroke : pale ? '#111827' : l.fill);
  const strokeWidth = l.strokeEnabled && l.strokeWidth > 0 ? l.strokeWidth : Math.max(2, Math.round(width / 40));
  return { fillEnabled: l.shape === 'line' ? l.fillEnabled : false, strokeEnabled: true, stroke, strokeWidth, drawFill: false };
}

/** Centre point for a position word, for a layer of size w × h. */
export function resolvePosition(pos: Pos, doc: Pick<GifDocument, 'width' | 'height'>, w: number, h: number): { x: number; y: number } {
  if (typeof pos === 'object') return { x: pos.x, y: pos.y };
  const W = doc.width;
  const H = doc.height;
  const m = 0.18; // margin for edge words, as a share of the canvas
  switch (pos) {
    case 'center':
      return { x: W / 2, y: H / 2 };
    case 'left':
      return { x: W * m, y: H / 2 };
    case 'right':
      return { x: W * (1 - m), y: H / 2 };
    case 'top':
      return { x: W / 2, y: H * m };
    case 'bottom':
      return { x: W / 2, y: H * (1 - m) };
    case 'top-left':
      return { x: W * m, y: H * m };
    case 'top-right':
      return { x: W * (1 - m), y: H * m };
    case 'bottom-left':
      return { x: W * m, y: H * (1 - m) };
    case 'bottom-right':
      return { x: W * (1 - m), y: H * (1 - m) };
    case 'offscreen-left':
      return { x: -w / 2 - 10, y: H / 2 };
    case 'offscreen-right':
      return { x: W + w / 2 + 10, y: H / 2 };
    case 'offscreen-top':
      return { x: W / 2, y: -h / 2 - 10 };
    case 'offscreen-bottom':
      return { x: W / 2, y: H + h / 2 + 10 };
  }
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const singular = (s: string) => s.replace(/(?<=\w\w)(es|s)$/, '');

/**
 * Finds the layers a target string refers to: exact name, group name, "selected",
 * geometry tag (e.g. "wheels" → layers tagged wheel), then partial name match.
 * Plural words select every match; singular words pick the best one.
 */
export function resolveTarget(doc: GifDocument, target: string, selectedIds: readonly string[], lastCreated: string[]): Layer[] {
  const t = norm(target);
  const layers = doc.layers;
  if (!t) return [];
  if (/^(selected|selection|it|this|that|them|these|those)( layers?)?$/.test(t)) {
    const sel = layers.filter((l) => selectedIds.includes(l.id));
    if (sel.length) return sel;
    return layers.filter((l) => lastCreated.includes(l.id));
  }
  if (/^(all|everything|all layers|every layer)$/.test(t)) return layers.slice();
  const exact = layers.filter((l) => norm(l.name) === t);
  if (exact.length) return exact;
  const group = doc.groups.find((g) => norm(g.name) === t);
  if (group) return layers.filter((l) => l.groupId === group.id);

  const words = t.split(' ');
  const plural = words.some((w) => w.length > 3 && /s$/.test(w) && !/ss$/.test(w)) || /^(all|both|every) /.test(t);
  const core = words.filter((w) => !/^(the|a|an|all|both|every|my|of|layer|layers|svg|uploaded|part|parts)$/.test(w)).map(singular);
  if (core.length === 0) return [];

  // Geometry tags: "wheel", "round", "bottom" …, optionally scoped by group name ("car wheels").
  const groupBoxes = new Map<string, Rect | null>();
  const boxOf = (gid: string) => {
    if (!groupBoxes.has(gid)) groupBoxes.set(gid, unionRects(layers.filter((l) => l.groupId === gid).map((l) => layerAABB(l))));
    return groupBoxes.get(gid)!;
  };
  const scoped = doc.groups.filter((g) => core.some((w) => norm(g.name).includes(w)));
  const pool = scoped.length ? layers.filter((l) => scoped.some((g) => g.id === l.groupId)) : layers;
  const tagWords = core.filter((w) => !scoped.some((g) => norm(g.name).includes(w)));
  if (tagWords.length) {
    const tagged = pool.filter((l) => {
      const tags = geometryTags(l, l.groupId ? boxOf(l.groupId) : null);
      const hay = `${tags.join(' ')} ${norm(l.name)} ${l.type === 'shape' ? l.shape : l.type}${l.type === 'text' ? ` text ${norm(l.text)}` : ''}`;
      return tagWords.every((w) => hay.split(' ').some((h) => h === w || singular(h) === w || (w.length > 3 && h.startsWith(w))));
    });
    if (tagged.length) return plural ? tagged : [tagged[tagged.length - 1]];
  } else if (scoped.length) {
    return pool;
  }
  // Fuzzy name contains.
  const fuzzy = layers.filter((l) => core.every((w) => norm(l.name).includes(w)));
  if (fuzzy.length) return plural ? fuzzy : [fuzzy[fuzzy.length - 1]];
  return [];
}

function setCenter<T extends Layer>(l: T, c: { x: number; y: number }): T {
  return { ...l, x: Math.round(c.x - l.width / 2), y: Math.round(c.y - l.height / 2) };
}

function upsertTrack(track: Keyframe[] | undefined, frames: { time: number; value: number | string; easing?: Keyframe['easing'] }[]): Keyframe[] {
  const out = (track ?? []).filter((k) => !frames.some((f) => Math.abs(f.time - k.time) < 1e-3));
  for (const f of frames) out.push({ id: newKeyframeId(), time: round4(f.time), value: f.value, easing: f.easing ?? 'easeInOut' });
  return out.sort((a, b) => a.time - b.time);
}

function clampTime(doc: GifDocument, t: number | undefined, fallback: number): number {
  const v = t === undefined || !Number.isFinite(t) ? fallback : t;
  return Math.min(doc.duration, Math.max(0, v));
}

function colorProp(l: Layer): KeyProp | null {
  return l.type === 'shape' ? 'fill' : l.type === 'text' ? 'color' : null;
}

/** Lookup key for an icon request: "Shopping Cart icon" → "shopping-cart". */
export function iconKey(query: string): string {
  return query
    .trim()
    .toLowerCase()
    .replace(/\bicons?\b/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export interface ExecOptions {
  /**
   * SVG markup (drawn in currentColor) for each create_icon, keyed by iconKey().
   * The pipeline looks icons up in the icon library before executing, so the
   * executor itself stays synchronous and pure.
   */
  icons?: Record<string, string>;
}

const isDraw = (e: string): e is DrawEffect => (DRAW_EFFECTS as readonly string[]).includes(e);

export function executePlan(input: GifDocument, actions: AiAction[], selectedIds: readonly string[] = [], opts: ExecOptions = {}): ExecResult {
  let doc = input;
  const touched = new Set<string>();
  const created: string[] = [];
  const log: string[] = [];
  const errors: string[] = [];
  const replace = (l: Layer) => {
    doc = { ...doc, layers: doc.layers.map((x) => (x.id === l.id ? l : x)) };
    touched.add(l.id);
  };
  const targets = (a: { target: string }) => {
    const found = resolveTarget(doc, a.target, created.length ? [] : selectedIds, created);
    if (!found.length) errors.push(`Couldn't find "${a.target}" on the canvas.`);
    return found;
  };
  const names = (ls: Layer[]) => (ls.length > 3 ? `${ls.length} layers` : ls.map((l) => `"${l.name}"`).join(', '));

  for (const a of actions) {
    switch (a.action) {
      case 'canvas': {
        if (a.duration !== undefined) {
          const duration = Math.min(60, Math.max(0.5, a.duration));
          // Layers that ran to the old end keep running to the new end.
          doc = { ...doc, duration, layers: doc.layers.map((l) => (l.endTime >= input.duration - 1e-6 || l.endTime > duration ? { ...l, endTime: duration, startTime: Math.min(l.startTime, duration - 0.1) } : l)) };
          log.push(`Duration set to ${duration}s`);
        }
        const bg = hex(a.background);
        if (bg) {
          doc = { ...doc, background: { ...doc.background, type: 'color', color: bg } };
          log.push(`Background set to ${bg}`);
        } else if (a.background && /transparent|none/i.test(a.background)) {
          doc = { ...doc, background: { ...doc.background, type: 'transparent' } };
          log.push('Background set to transparent');
        }
        break;
      }
      case 'create_shape': {
        const min = Math.min(doc.width, doc.height);
        const size = typeof a.size === 'number' ? a.size : Math.round(min * SIZES[a.size ?? 'medium']);
        const fill = hex(a.color);
        let layer = createShapeLayer(doc, a.shape, {
          width: Math.max(2, Math.round(size)),
          height: a.shape === 'line' ? 12 : a.shape === 'arrow' ? Math.max(2, Math.round(size * 0.5)) : Math.max(2, Math.round(size)),
          ...(fill ? (a.shape === 'line' ? { stroke: fill } : { fill }) : {}),
          ...(a.name ? { name: a.name } : {}),
        });
        if (a.outline) layer = { ...layer, ...outlinePatch(layer, true, fill) };
        layer = setCenter(layer, resolvePosition(a.at ?? 'center', doc, layer.width, layer.height));
        doc = { ...doc, layers: [...doc.layers, layer] };
        created.push(layer.id);
        touched.add(layer.id);
        log.push(`Added ${layer.name}${a.outline ? ' (outline only)' : ''}`);
        break;
      }
      case 'create_icon': {
        const svg = opts.icons?.[iconKey(a.icon)];
        if (!svg) {
          errors.push(`No icon found for "${a.icon}".`);
          break;
        }
        const share = typeof a.size === 'number' ? Math.min(1, a.size / Math.min(doc.width, doc.height)) : SIZES[a.size ?? 'medium'];
        const colored = svg.replace(/color="[^"]*"/, `color="${hex(a.color) ?? '#111827'}"`);
        let parts: Layer[];
        try {
          parts = svgToLayers(colored, doc, share).layers;
        } catch {
          parts = [];
        }
        if (!parts.length) {
          errors.push(`The "${a.icon}" icon couldn't be added.`);
          break;
        }
        const name = a.name ?? a.icon.replace(/\b\w/g, (c) => c.toUpperCase());
        const box = unionRects(parts.map((l) => layerAABB(l)))!;
        const c = resolvePosition(a.at ?? 'center', doc, box.width, box.height);
        const dx = Math.round(c.x - (box.x + box.width / 2));
        const dy = Math.round(c.y - (box.y + box.height / 2));
        parts = parts.map((l) => ({ ...l, x: l.x + dx, y: l.y + dy }));
        if (a.outline) {
          const ink = hex(a.color) ?? '#111827';
          parts = parts.map((l) => ({ ...l, ...outlinePatch(l, true, ink, Math.min(box.width, box.height)) }) as Layer);
        }
        if (parts.length === 1) parts[0] = { ...parts[0], name };
        doc = { ...doc, layers: [...doc.layers, ...parts] };
        // Several parts become a group named after the icon, so later actions can target it by name.
        if (parts.length > 1) doc = groupLayers(doc, parts.map((l) => l.id), name).doc;
        for (const l of parts) {
          created.push(l.id);
          touched.add(l.id);
        }
        log.push(`Added the ${a.icon} icon${a.outline ? ' (outline only)' : ''}`);
        break;
      }
      case 'create_text': {
        const color = hex(a.color);
        // Font size in px, or a word: small / medium / large = 6% / 10% / 16% of the shorter canvas side.
        const fontSize = typeof a.size === 'number' ? a.size : a.size ? Math.min(doc.width, doc.height) * { small: 0.06, medium: 0.1, large: 0.16 }[a.size] : undefined;
        let layer = createTextLayer(doc, a.text, { ...(color ? { color } : {}), ...(fontSize ? { fontSize: Math.max(6, Math.min(400, Math.round(fontSize))) } : {}) });
        if (a.name) layer = { ...layer, name: a.name };
        else layer = { ...layer, name: a.text.slice(0, 24) };
        layer = setCenter(layer, resolvePosition(a.at ?? 'center', doc, layer.width, layer.height));
        doc = { ...doc, layers: [...doc.layers, layer] };
        created.push(layer.id);
        touched.add(layer.id);
        log.push(`Added text "${a.text}"`);
        break;
      }
      case 'update': {
        const ls = targets(a);
        const box0 = unionRects(ls.map((x) => layerAABB(x)));
        for (const l0 of ls) {
          let l: Layer = l0;
          const c = hex(a.color);
          const outlined = a.outline !== undefined ? outlinePatch(l, a.outline, c, ls.length > 1 && box0 ? Math.min(box0.width, box0.height) : undefined) : null;
          if (outlined) l = { ...l, ...outlined } as Layer;
          else if (c) {
            if (l.type === 'shape') l = { ...l, fillType: 'solid', ...(l.fillEnabled || !l.strokeEnabled ? { fill: c, fillEnabled: true } : { stroke: c }) };
            else if (l.type === 'text') l = { ...l, fillType: 'solid', color: c };
          }
          if (a.width !== undefined || a.height !== undefined) {
            const cx = l.x + l.width / 2;
            const cy = l.y + l.height / 2;
            const w = Math.max(1, a.width ?? (a.height! * l.width) / l.height);
            const h = Math.max(1, a.height ?? (a.width! * l.height) / l.width);
            l = { ...l, width: Math.round(w), height: Math.round(h), x: Math.round(cx - w / 2), y: Math.round(cy - h / 2) };
          }
          if (a.rotation !== undefined) l = { ...l, rotation: a.rotation };
          if (a.opacity !== undefined) l = { ...l, opacity: Math.min(1, Math.max(0, a.opacity > 1 ? a.opacity / 100 : a.opacity)) };
          if (a.scale !== undefined) l = { ...l, scale: Math.min(20, Math.max(0.01, a.scale)) };
          if (a.name && ls.length === 1) l = { ...l, name: a.name };
          if (a.text !== undefined && l.type === 'text') l = refitText({ ...l, text: a.text });
          if (a.at) l = setCenter(l, resolvePosition(a.at, doc, l.width, l.height));
          replace(l);
        }
        if (ls.length) log.push(`Updated ${names(ls)}`);
        break;
      }
      case 'animate': {
        const ls = targets(a);
        if (isDraw(a.effect)) {
          // Line drawing works on shape outlines; it doesn't replace the layer's preset.
          const shapes = ls.filter((l) => l.type === 'shape');
          if (ls.length && !shapes.length) errors.push(`Only shapes and icons can be drawn on, not ${names(ls)}.`);
          shapes.forEach((l, i) => {
            const life = l.endTime - l.startTime;
            const duration = a.speed && a.speed > 0 ? 1 / a.speed : Math.min(1.5, life * 0.6);
            replace({ ...l, ...drawPresetPatch(l, a.effect as DrawEffect, { duration, delay: shapes.length > 1 ? i * 0.1 : 0 }) } as Layer);
          });
          if (shapes.length) log.push(`Applied ${a.effect} to ${names(shapes)}`);
          break;
        }
        for (const l of ls) {
          const life = l.endTime - l.startTime;
          if (a.effect === 'fadeIn' || a.effect === 'fadeOut') {
            const secs = Math.min(life / 2, a.speed && a.speed > 0 ? 1 / a.speed : 0.6);
            replace({ ...l, [a.effect]: Math.round(secs * 100) / 100 });
            continue;
          }
          const settings = presetSettings(a.effect, life);
          if (a.speed !== undefined && a.speed > 0) settings.speed = Math.min(10, a.speed);
          if (a.intensity !== undefined && a.intensity > 0) settings.intensity = Math.min(5, a.intensity);
          replace({ ...l, animation: settings });
        }
        if (ls.length) log.push(`${a.effect === 'none' ? 'Removed animation from' : `Applied ${a.effect} to`} ${names(ls)}`);
        break;
      }
      case 'move': {
        const ls = targets(a);
        // Several targets (e.g. an SVG's parts) move as one block, keeping their offsets.
        const box = unionRects(ls.map((x) => layerAABB(x)));
        for (const l of ls) {
          const start = clampTime(doc, a.start, l.startTime);
          const end = clampTime(doc, a.end, l.endTime);
          if (end <= start) {
            errors.push(`Move for "${l.name}" ends before it starts.`);
            continue;
          }
          const multi = ls.length > 1 && box;
          const bw = multi ? box.width : l.width;
          const bh = multi ? box.height : l.height;
          const here = multi ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : { x: l.x + l.width / 2, y: l.y + l.height / 2 };
          const offset = multi ? { x: l.x + l.width / 2 - here.x, y: l.y + l.height / 2 - here.y } : { x: 0, y: 0 };
          const pts = [a.from ? resolvePosition(a.from, doc, bw, bh) : here, ...(a.via ?? []).map((p) => resolvePosition(p, doc, bw, bh)), resolvePosition(a.to, doc, bw, bh)].map((p) => ({
            x: Math.round(p.x + offset.x - l.width / 2),
            y: Math.round(p.y + offset.y - l.height / 2),
          }));
          const curved = pts.length > 2;
          // One ease over the whole trip; in-between points are passed at constant speed (time ∝ distance).
          const easing = a.easing ?? (curved ? 'linear' : 'easeInOut');
          const ls0 = start - l.startTime;
          const ls1 = end - l.startTime;
          const lens = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
          const total = lens.reduce((s, v) => s + v, 0);
          let acc = 0;
          const times = pts.map((_, i) => {
            if (i > 0) acc += lens[i - 1];
            return ls0 + (total > 0 ? acc / total : i / (pts.length - 1)) * (ls1 - ls0);
          });
          // A new trip replaces old keys inside its time range.
          const clear = (track: Keyframe[] | undefined) => track?.filter((k) => k.time < ls0 - 1e-3 || k.time > ls1 + 1e-3);
          const smooth = a.smooth ?? curved;
          replace({
            ...l,
            x: pts[0].x,
            y: pts[0].y,
            motionSmoothing: smooth ? (curved ? 1 : l.motionSmoothing) : 0,
            keyframes: {
              ...l.keyframes,
              x: upsertTrack(clear(l.keyframes.x), pts.map((p, i) => ({ time: times[i], value: p.x, easing }))),
              y: upsertTrack(clear(l.keyframes.y), pts.map((p, i) => ({ time: times[i], value: p.y, easing }))),
            },
          });
        }
        if (ls.length) log.push(`Moved ${names(ls)}`);
        break;
      }
      case 'keyframes': {
        const ls = targets(a);
        for (const l of ls) {
          const prop: KeyProp | null = a.property === 'color' ? colorProp(l) : a.property;
          if (!prop) {
            errors.push(`"${l.name}" has no colour to animate.`);
            continue;
          }
          if ((prop === 'drawStart' || prop === 'drawEnd') && l.type !== 'shape') {
            errors.push(`Only shapes and icons have an outline to draw, not "${l.name}".`);
            continue;
          }
          const frames: { time: number; value: number | string; easing?: Keyframe['easing'] }[] = [];
          for (const f of a.frames) {
            const time = clampTime(doc, f.time, 0) - l.startTime;
            if (time < 0) continue;
            let value: number | string = f.value;
            if (prop === 'fill' || prop === 'color') {
              const c = hex(String(value));
              if (!c) continue;
              value = c;
            } else {
              value = Number(value);
              if (!Number.isFinite(value)) continue;
              if (prop === 'x') value = Math.round(value - l.width / 2);
              else if (prop === 'y') value = Math.round(value - l.height / 2);
              else if (prop === 'opacity' || prop === 'drawStart' || prop === 'drawEnd') value = Math.min(1, Math.max(0, value > 1 ? value / 100 : value));
              else if (prop === 'scale') value = Math.min(20, Math.max(0.01, value > 20 ? value / 100 : value));
            }
            frames.push({ time, value, easing: f.easing });
          }
          if (!frames.length) {
            errors.push(`No usable ${a.property} keyframes for "${l.name}".`);
            continue;
          }
          // repeat: tile the pattern back to back until the count (or the layer's end for "loop").
          const span = frames.length > 1 ? frames[frames.length - 1].time - frames[0].time : 0;
          if (a.repeat !== undefined && span > 0.01) {
            const limit = l.endTime - l.startTime + 1e-3;
            const count = a.repeat === 'loop' ? Infinity : Math.min(50, Math.round(a.repeat));
            const cycle = frames.slice(1);
            for (let k = 1; k < count; k++) {
              const shifted = cycle.map((f) => ({ ...f, time: f.time + k * span }));
              if (shifted[shifted.length - 1].time > limit) break;
              frames.push(...shifted);
            }
          }
          const outline =
            (prop === 'drawStart' || prop === 'drawEnd') && l.type === 'shape' && !l.strokeEnabled && l.shape !== 'line'
              ? { strokeEnabled: true, stroke: l.fill, strokeWidth: Math.max(1, Math.round(Math.min(l.width, l.height) / 40)), drawFill: true }
              : {};
          replace({ ...l, ...outline, keyframes: { ...l.keyframes, [prop]: upsertTrack(l.keyframes[prop], frames) } } as Layer);
        }
        if (ls.length) log.push(`Keyframed ${a.property} on ${names(ls)}`);
        break;
      }
      case 'delete': {
        const ls = targets(a);
        if (!ls.length) break;
        const gone = new Set(ls.map((l) => l.id));
        doc = {
          ...doc,
          layers: doc.layers.filter((l) => !gone.has(l.id)).map((l) => (l.maskId && gone.has(l.maskId) ? { ...l, maskId: null } : l)),
        };
        const used = new Set(doc.layers.map((l) => l.groupId).filter(Boolean));
        doc = { ...doc, groups: doc.groups.filter((g) => used.has(g.id)) };
        for (const id of gone) touched.delete(id);
        log.push(`Deleted ${names(ls)}`);
        break;
      }
    }
  }
  const alive = new Set(doc.layers.map((l) => l.id));
  return { doc, touched: [...touched].filter((id) => alive.has(id)), log, errors };
}

