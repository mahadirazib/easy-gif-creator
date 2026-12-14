/**
 * The JSON contract between the language model and the editor. Small models
 * get things slightly wrong (synonyms, numbers as strings, odd casing), so the
 * schema normalises generously and then validates strictly. The same schema
 * drives few-shot prompts, the synthetic LoRA dataset (ai-training/) and the
 * executor.
 */
import { z } from 'zod';
import type { AnimationPreset, ShapeKind } from '../types/document';
import { phraseForms } from './text';
import { ACTION_ALIASES, EFFECT_VOCAB, KEY_ALIASES, NOT_ICONS, PROPERTY_ALIASES, SHAPE_VOCAB, type WordEntry } from './vocabulary';

export const SHAPES = ['rect', 'roundRect', 'circle', 'triangle', 'star', 'polygon', 'heart', 'arrow', 'line'] as const satisfies readonly ShapeKind[];

export const EFFECTS = [
  'none',
  'pulse',
  'bounce',
  'spin',
  'spinReverse',
  'blink',
  'scaleUpFade',
  'scaleDownFade',
  'slideInLeft',
  'slideInRight',
  'slideInTop',
  'slideInBottom',
  'zoomIn',
  'zoomOut',
  'shake',
  'wiggle',
  'float',
  'fadeIn',
  'fadeOut',
  // Line drawing (outline animations); they combine with the presets above.
  'drawOn',
  'drawOff',
  'drawOnOff',
  'trace',
] as const satisfies readonly (AnimationPreset | 'fadeIn' | 'fadeOut' | DrawEffect)[];
export type DrawEffect = 'drawOn' | 'drawOff' | 'drawOnOff' | 'trace';
export const DRAW_EFFECTS: readonly DrawEffect[] = ['drawOn', 'drawOff', 'drawOnOff', 'trace'];
export type Effect = (typeof EFFECTS)[number];

export const POSITION_WORDS = [
  'center',
  'left',
  'right',
  'top',
  'bottom',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
  'offscreen-left',
  'offscreen-right',
  'offscreen-top',
  'offscreen-bottom',
] as const;
export type PositionWord = (typeof POSITION_WORDS)[number];

export const KEY_PROPERTIES = ['x', 'y', 'scale', 'rotation', 'opacity', 'color', 'drawStart', 'drawEnd'] as const;
export const EASINGS = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'easeOutBack', 'easeOutBounce', 'hold'] as const;

const squash = (v: unknown) => (typeof v === 'string' ? v.toLowerCase().replace(/[^a-z]/g, '') : v);

/** Every name for each entry in vocabulary.ts (all word forms, squashed to letters): "Spinning" → spin, "fade-in" → fadeIn. */
function synonyms<T extends string>(vocab: Record<T, WordEntry>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [value, e] of Object.entries(vocab) as [T, WordEntry][]) {
    for (const p of [value, ...(e.say ?? []), ...(e.names ?? [])]) for (const f of phraseForms(p)) out[squash(f) as string] ??= value;
  }
  return out;
}
const SHAPE_SYNONYMS = synonyms(SHAPE_VOCAB);
const EFFECT_SYNONYMS = synonyms(EFFECT_VOCAB);

const lowerDash = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/^(middle|centre)$/, 'center') : v);
const num = z.coerce.number().refine(Number.isFinite, 'must be a number');

export const ShapeSchema = z.preprocess((v) => SHAPE_SYNONYMS[squash(v) as string] ?? v, z.enum(SHAPES));
export const EffectSchema = z.preprocess((v) => EFFECT_SYNONYMS[squash(v) as string] ?? v, z.enum(EFFECTS));
export const PositionSchema = z.union([z.preprocess(lowerDash, z.enum(POSITION_WORDS)), z.object({ x: num, y: num })]);
const SizeSchema = z.union([num.refine((n) => n > 0, 'size must be positive'), z.preprocess(lowerDash, z.enum(['small', 'medium', 'large']))]);
const Target = z.string().trim().min(1);
const Bool = z.preprocess((v) => (v === 'true' || v === 'yes' || v === 1 ? true : v === 'false' || v === 'no' || v === 0 ? false : v), z.boolean());
const Color = z.string().trim().min(1);

export const CreateShape = z.object({
  action: z.literal('create_shape'),
  shape: ShapeSchema,
  name: z.string().optional(),
  color: Color.optional(),
  size: SizeSchema.optional(),
  at: PositionSchema.optional(),
  /** Outline only: no fill, just the stroke ("no fill", "only strokes", "hollow"). */
  outline: Bool.optional(),
});
export const CreateText = z.object({
  action: z.literal('create_text'),
  text: z.string().min(1),
  name: z.string().optional(),
  color: Color.optional(),
  size: SizeSchema.optional(),
  at: PositionSchema.optional(),
});
export const Update = z.object({
  action: z.literal('update'),
  target: Target,
  color: Color.optional(),
  at: PositionSchema.optional(),
  width: num.optional(),
  height: num.optional(),
  rotation: num.optional(),
  opacity: num.optional(),
  scale: num.optional(),
  text: z.string().optional(),
  name: z.string().optional(),
  /** true = remove the fill and show the outline; false = filled again. */
  outline: Bool.optional(),
});
export const Animate = z.object({
  action: z.literal('animate'),
  target: Target,
  effect: EffectSchema,
  speed: num.optional(),
  intensity: num.optional(),
});
export const Move = z.object({
  action: z.literal('move'),
  target: Target,
  from: PositionSchema.optional(),
  /** Points passed on the way, in order: arcs, zigzags, loops. */
  via: z.array(PositionSchema).max(12).optional(),
  to: PositionSchema,
  start: num.optional(),
  end: num.optional(),
  easing: z.enum(EASINGS).optional(),
  /** Curve through the points (motion-path smoothing). Default: on when `via` is given. */
  smooth: Bool.optional(),
});
export const Keyframes = z.object({
  action: z.literal('keyframes'),
  target: Target,
  property: z.preprocess((v) => (typeof v === 'string' ? (PROPERTY_ALIASES[v.toLowerCase().replace(/[^a-z]/g, '')] ?? v) : v), z.enum(KEY_PROPERTIES)),
  frames: z.array(z.object({ time: num, value: z.union([num, z.string()]), easing: z.enum(EASINGS).optional() })).min(1),
  /** Play the frames this many times back to back (a swing, a blink…); "loop" = until the end of the timeline. */
  repeat: z.union([num.refine((n) => n >= 1, 'repeat must be at least 1'), z.literal('loop')]).optional(),
});
/** An icon from the icon library, found by name ("rocket", "shopping cart"). */
export const CreateIcon = z.object({
  action: z.literal('create_icon'),
  icon: z.string().trim().min(1),
  name: z.string().optional(),
  color: Color.optional(),
  size: SizeSchema.optional(),
  at: PositionSchema.optional(),
  outline: Bool.optional(),
});
export const Delete = z.object({ action: z.literal('delete'), target: Target });
export const Canvas = z.object({ action: z.literal('canvas'), duration: num.optional(), background: Color.optional() });

export const ActionSchema = z.discriminatedUnion('action', [CreateShape, CreateText, CreateIcon, Update, Animate, Move, Keyframes, Delete, Canvas]);
export type AiAction = z.infer<typeof ActionSchema>;
export const ACTION_NAMES = ['create_shape', 'create_text', 'create_icon', 'update', 'animate', 'move', 'keyframes', 'delete', 'canvas'] as const;

export const ResponseSchema = z.object({
  reply: z.string().default(''),
  actions: z.array(z.unknown()).default([]),
});
export interface AiPlan {
  reply: string;
  actions: AiAction[];
}

const NO_FILL = /^(none|no|false|off|transparent|empty|hollow|outline|outlined|stroke|strokes|lines?|no ?fill|nofill|0)$/i;

/** The many ways a model says "outline only": fill:"none", style:"outline", no_fill:true, fillEnabled:false… → outline. */
function outlineKeys(o: Record<string, unknown>): void {
  const yes = (v: unknown) => v === true || v === 'true' || v === 'yes' || v === 1;
  if (o.outline === undefined) {
    for (const k of ['no_fill', 'nofill', 'noFill', 'hollow', 'stroke_only', 'strokeOnly', 'outline_only', 'outlineOnly', 'outlined', 'line_art', 'lineArt']) {
      if (yes(o[k])) o.outline = true;
    }
    for (const k of ['fill_enabled', 'fillEnabled', 'filled']) if (o[k] === false || o[k] === 'false') o.outline = true;
    const style = typeof o.style === 'string' ? o.style : typeof o.mode === 'string' ? o.mode : undefined;
    if (style && NO_FILL.test(style.trim())) o.outline = true;
    else if (style && /^(fill|filled|solid)$/i.test(style.trim())) o.outline = false;
    if ((o.fill === false || (typeof o.fill === 'string' && NO_FILL.test(o.fill.trim()))) && o.action !== 'keyframes') {
      o.outline = true;
      delete o.fill;
    }
  }
  // A stroke / outline colour is the colour of an outline-only object.
  for (const k of ['stroke', 'stroke_color', 'strokeColor', 'outline_color', 'outlineColor', 'line_color']) {
    if (typeof o[k] === 'string' && o.color === undefined && !NO_FILL.test(o[k] as string)) o.color = o[k];
  }
  if (typeof o.outline === 'string' && !/^(true|false|yes|no)$/i.test(o.outline)) {
    // "outline":"red" → an outline in that colour.
    if (o.color === undefined) o.color = o.outline;
    o.outline = true;
  }
}

/** Common model mistakes fixed before validation (aliases for the action name and keys). */
export function normalizeActionShape(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const o: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  if (typeof o.action !== 'string' && typeof o.type === 'string') o.action = o.type;
  if (typeof o.action === 'string') {
    const a = o.action.toLowerCase().replace(/[\s-]+/g, '_');
    const textish = o.text !== undefined && o.shape === undefined;
    const aliases: Record<string, string> = { ...ACTION_ALIASES, create: textish ? 'create_text' : 'create_shape', add: textish ? 'create_text' : 'create_shape', create_layer: textish ? 'create_text' : 'create_shape' };
    o.action = aliases[a] ?? a;
  }
  outlineKeys(o);
  for (const [from, to] of KEY_ALIASES) {
    if (o[to] === undefined && o[from] !== undefined && !(from === 'animation' && o.action !== 'animate')) {
      o[to] = o[from];
      delete o[from];
    }
  }
  // An object that isn't a built-in shape ("tree", "house") is an icon from the icon library.
  if (o.action === 'create_shape' && o.icon === undefined && typeof o.shape === 'string' && !ShapeSchema.safeParse(o.shape).success && !NOT_ICONS.includes(o.shape.toLowerCase())) {
    o.action = 'create_icon';
    o.icon = o.shape;
    delete o.shape;
  }
  if (o.action === 'create_shape' && o.shape === undefined && typeof o.icon === 'string') o.action = 'create_icon';
  if (o.repeat === true) o.repeat = 'loop';
  // {"action":"create_icon","name":"rocket"} without "icon": the name is the icon.
  if (o.action === 'create_icon' && o.icon === undefined && typeof (o.name ?? o.target ?? o.shape) === 'string') o.icon = o.name ?? o.target ?? o.shape;
  // {"action":"move","via":[A,B,C]} without from/to: the ends of the list are from and to.
  if (o.action === 'move' && Array.isArray(o.via) && o.to === undefined && o.via.length >= 2) {
    const pts = [...o.via];
    o.to = pts.pop();
    if (o.from === undefined) o.from = pts.shift();
    o.via = pts;
  }
  if (Array.isArray(o.frames)) o.frames = o.frames.map((f) => (f && typeof f === 'object' && 't' in f && !('time' in f) ? { ...f, time: (f as { t: unknown }).t, value: (f as { v?: unknown }).v ?? (f as { value?: unknown }).value } : f));
  return o;
}
