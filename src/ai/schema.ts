/**
 * The JSON contract between the language model and the editor. Small models
 * get things slightly wrong (synonyms, numbers as strings, odd casing), so the
 * schema normalises generously and then validates strictly. The same schema
 * drives few-shot prompts, the synthetic LoRA dataset (ai-training/) and the
 * executor.
 */
import { z } from 'zod';
import type { AnimationPreset, ShapeKind } from '../types/document';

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
] as const satisfies readonly (AnimationPreset | 'fadeIn' | 'fadeOut')[];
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

export const KEY_PROPERTIES = ['x', 'y', 'scale', 'rotation', 'opacity', 'color'] as const;
export const EASINGS = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'easeOutBack', 'easeOutBounce', 'hold'] as const;

const SHAPE_SYNONYMS: Record<string, (typeof SHAPES)[number]> = {
  square: 'rect',
  rectangle: 'rect',
  box: 'rect',
  rect: 'rect',
  roundrect: 'roundRect',
  roundedrect: 'roundRect',
  roundedrectangle: 'roundRect',
  circle: 'circle',
  ellipse: 'circle',
  oval: 'circle',
  dot: 'circle',
  ball: 'circle',
  triangle: 'triangle',
  star: 'star',
  polygon: 'polygon',
  hexagon: 'polygon',
  pentagon: 'polygon',
  heart: 'heart',
  arrow: 'arrow',
  line: 'line',
};

const EFFECT_SYNONYMS: Record<string, Effect> = {
  none: 'none',
  stop: 'none',
  pulse: 'pulse',
  pulsate: 'pulse',
  heartbeat: 'pulse',
  bounce: 'bounce',
  jump: 'bounce',
  spin: 'spin',
  rotate: 'spin',
  rotation: 'spin',
  turn: 'spin',
  spinreverse: 'spinReverse',
  spinccw: 'spinReverse',
  counterclockwise: 'spinReverse',
  blink: 'blink',
  flash: 'blink',
  flicker: 'blink',
  scaleupfade: 'scaleUpFade',
  scaledownfade: 'scaleDownFade',
  slideinleft: 'slideInLeft',
  slideleft: 'slideInLeft',
  slideinright: 'slideInRight',
  slideright: 'slideInRight',
  slideintop: 'slideInTop',
  slidetop: 'slideInTop',
  slideinbottom: 'slideInBottom',
  slidebottom: 'slideInBottom',
  slidein: 'slideInLeft',
  zoomin: 'zoomIn',
  zoom: 'zoomIn',
  grow: 'zoomIn',
  zoomout: 'zoomOut',
  shrink: 'zoomOut',
  shake: 'shake',
  vibrate: 'shake',
  wiggle: 'wiggle',
  wobble: 'wiggle',
  float: 'float',
  hover: 'float',
  fadein: 'fadeIn',
  fade: 'fadeIn',
  appear: 'fadeIn',
  fadeout: 'fadeOut',
  disappear: 'fadeOut',
};

const squash = (v: unknown) => (typeof v === 'string' ? v.toLowerCase().replace(/[^a-z]/g, '') : v);
const lowerDash = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/^(middle|centre)$/, 'center') : v);
const num = z.coerce.number().refine(Number.isFinite, 'must be a number');

export const ShapeSchema = z.preprocess((v) => SHAPE_SYNONYMS[squash(v) as string] ?? v, z.enum(SHAPES));
export const EffectSchema = z.preprocess((v) => EFFECT_SYNONYMS[squash(v) as string] ?? v, z.enum(EFFECTS));
export const PositionSchema = z.union([z.preprocess(lowerDash, z.enum(POSITION_WORDS)), z.object({ x: num, y: num })]);
const SizeSchema = z.union([num.refine((n) => n > 0, 'size must be positive'), z.preprocess(lowerDash, z.enum(['small', 'medium', 'large']))]);
const Target = z.string().trim().min(1);
const Color = z.string().trim().min(1);

export const CreateShape = z.object({
  action: z.literal('create_shape'),
  shape: ShapeSchema,
  name: z.string().optional(),
  color: Color.optional(),
  size: SizeSchema.optional(),
  at: PositionSchema.optional(),
});
export const CreateText = z.object({
  action: z.literal('create_text'),
  text: z.string().min(1),
  name: z.string().optional(),
  color: Color.optional(),
  size: num.optional(),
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
  to: PositionSchema,
  start: num.optional(),
  end: num.optional(),
  easing: z.enum(EASINGS).optional(),
});
export const Keyframes = z.object({
  action: z.literal('keyframes'),
  target: Target,
  property: z.preprocess((v) => (typeof v === 'string' ? v.toLowerCase().replace(/^(fill|colour)$/, 'color') : v), z.enum(KEY_PROPERTIES)),
  frames: z.array(z.object({ time: num, value: z.union([num, z.string()]), easing: z.enum(EASINGS).optional() })).min(1),
});
export const Delete = z.object({ action: z.literal('delete'), target: Target });
export const Canvas = z.object({ action: z.literal('canvas'), duration: num.optional(), background: Color.optional() });

export const ActionSchema = z.discriminatedUnion('action', [CreateShape, CreateText, Update, Animate, Move, Keyframes, Delete, Canvas]);
export type AiAction = z.infer<typeof ActionSchema>;
export const ACTION_NAMES = ['create_shape', 'create_text', 'update', 'animate', 'move', 'keyframes', 'delete', 'canvas'] as const;

export const ResponseSchema = z.object({
  reply: z.string().default(''),
  actions: z.array(z.unknown()).default([]),
});
export interface AiPlan {
  reply: string;
  actions: AiAction[];
}

/** Common model mistakes fixed before validation (aliases for the action name and keys). */
export function normalizeActionShape(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const o: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  if (typeof o.action !== 'string' && typeof o.type === 'string') o.action = o.type;
  if (typeof o.action === 'string') {
    const a = o.action.toLowerCase().replace(/[\s-]+/g, '_');
    const aliases: Record<string, string> = {
      create: o.text !== undefined && o.shape === undefined ? 'create_text' : 'create_shape',
      add: o.text !== undefined && o.shape === undefined ? 'create_text' : 'create_shape',
      add_shape: 'create_shape',
      create_layer: o.text !== undefined && o.shape === undefined ? 'create_text' : 'create_shape',
      add_text: 'create_text',
      update_layer: 'update',
      set: 'update',
      add_keyframes: 'keyframes',
      animation: 'animate',
      remove: 'delete',
      delete_layer: 'delete',
      set_canvas: 'canvas',
    };
    o.action = aliases[a] ?? a;
  }
  for (const [from, to] of [
    ['layer', 'target'],
    ['position', 'at'],
    ['preset', 'effect'],
    ['animation', 'effect'],
    ['fill', 'color'],
    ['keyframes', 'frames'],
    ['prop', 'property'],
  ] as const) {
    if (o[to] === undefined && o[from] !== undefined && !(from === 'animation' && o.action !== 'animate')) {
      o[to] = o[from];
      delete o[from];
    }
  }
  if (Array.isArray(o.frames)) o.frames = o.frames.map((f) => (f && typeof f === 'object' && 't' in f && !('time' in f) ? { ...f, time: (f as { t: unknown }).t, value: (f as { v?: unknown }).v ?? (f as { value?: unknown }).value } : f));
  return o;
}
