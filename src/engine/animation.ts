import type {
  AnimationPreset,
  AnimationSettings,
  Easing,
  GifDocument,
  Layer,
  LoopMode,
} from '../types/document';
import { applyEasing } from './easing';
import { layerAABB } from './geometry';

/** Per-frame transform offsets produced by an animation effect. */
export interface AnimationState {
  dx: number;
  dy: number;
  scale: number;
  rotation: number;
  opacity: number;
}

export const IDENTITY_STATE: Readonly<AnimationState> = Object.freeze({
  dx: 0,
  dy: 0,
  scale: 1,
  rotation: 0,
  opacity: 1,
});

type PresetCategory = 'none' | 'periodic' | 'entrance' | 'exit';

interface PresetInfo {
  label: string;
  category: PresetCategory;
  /** With "Play once", keep the final state instead of snapping back. */
  holdEnd?: boolean;
  description: string;
  defaults: Pick<AnimationSettings, 'speed' | 'intensity' | 'easing' | 'loop'>;
}

export const PRESETS: Record<AnimationPreset, PresetInfo> = {
  none: {
    label: 'None',
    category: 'none',
    description: 'No animation',
    defaults: { speed: 1, intensity: 1, easing: 'linear', loop: 'loop' },
  },
  pulse: {
    label: 'Pulse',
    category: 'periodic',
    description: 'Smooth heartbeat scaling',
    defaults: { speed: 1, intensity: 1, easing: 'easeInOut', loop: 'loop' },
  },
  bounce: {
    label: 'Bounce',
    category: 'periodic',
    description: 'Hops up and lands',
    defaults: { speed: 1.5, intensity: 1, easing: 'linear', loop: 'loop' },
  },
  spin: {
    label: 'Spin',
    category: 'periodic',
    description: 'Rotates clockwise',
    defaults: { speed: 0.5, intensity: 1, easing: 'linear', loop: 'loop' },
  },
  spinReverse: {
    label: 'Spin CCW',
    category: 'periodic',
    description: 'Rotates counter-clockwise',
    defaults: { speed: 0.5, intensity: 1, easing: 'linear', loop: 'loop' },
  },
  blink: {
    label: 'Blink',
    category: 'periodic',
    description: 'Flashes on and off',
    defaults: { speed: 2, intensity: 1, easing: 'linear', loop: 'loop' },
  },
  scaleUpFade: {
    label: 'Scale Up + Fade',
    category: 'periodic',
    holdEnd: true,
    description: 'Grows while fading away (ripple / ping)',
    defaults: { speed: 1, intensity: 1, easing: 'easeOut', loop: 'loop' },
  },
  scaleDownFade: {
    label: 'Scale Down + Fade',
    category: 'periodic',
    holdEnd: true,
    description: 'Shrinks while fading away',
    defaults: { speed: 1, intensity: 1, easing: 'easeIn', loop: 'loop' },
  },
  slideInLeft: {
    label: 'Slide ←',
    category: 'entrance',
    description: 'Slides in from the left edge',
    defaults: { speed: 1.5, intensity: 1, easing: 'easeOut', loop: 'once' },
  },
  slideInRight: {
    label: 'Slide →',
    category: 'entrance',
    description: 'Slides in from the right edge',
    defaults: { speed: 1.5, intensity: 1, easing: 'easeOut', loop: 'once' },
  },
  slideInTop: {
    label: 'Slide ↑',
    category: 'entrance',
    description: 'Slides in from the top edge',
    defaults: { speed: 1.5, intensity: 1, easing: 'easeOut', loop: 'once' },
  },
  slideInBottom: {
    label: 'Slide ↓',
    category: 'entrance',
    description: 'Slides in from the bottom edge',
    defaults: { speed: 1.5, intensity: 1, easing: 'easeOut', loop: 'once' },
  },
  zoomIn: {
    label: 'Zoom In',
    category: 'entrance',
    description: 'Grows from nothing',
    defaults: { speed: 1.5, intensity: 1, easing: 'easeOutBack', loop: 'once' },
  },
  zoomOut: {
    label: 'Zoom Out',
    category: 'exit',
    description: 'Shrinks away before the layer ends',
    defaults: { speed: 1.5, intensity: 1, easing: 'easeIn', loop: 'once' },
  },
  shake: {
    label: 'Shake',
    category: 'periodic',
    description: 'Rapid side-to-side shake',
    defaults: { speed: 4, intensity: 1, easing: 'linear', loop: 'loop' },
  },
  wiggle: {
    label: 'Wiggle',
    category: 'periodic',
    description: 'Rocks back and forth',
    defaults: { speed: 3, intensity: 1, easing: 'linear', loop: 'loop' },
  },
  float: {
    label: 'Float',
    category: 'periodic',
    description: 'Gently levitates up and down',
    defaults: { speed: 0.5, intensity: 1, easing: 'linear', loop: 'loop' },
  },
};

export const PRESET_ORDER: AnimationPreset[] = [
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
];

export const LOOP_LABELS: Record<LoopMode, string> = {
  loop: 'Loop',
  once: 'Play once',
  alternate: 'Ping-pong',
};

export function defaultAnimation(): AnimationSettings {
  return { preset: 'none', speed: 1, intensity: 1, easing: 'linear', loop: 'loop', delay: 0 };
}

/**
 * Settings for a freshly-chosen preset. For looping periodic effects the speed is
 * nudged so a whole number of cycles fits in the layer's lifetime — that makes the
 * exported GIF loop seamlessly.
 */
export function presetSettings(preset: AnimationPreset, lifetime: number): AnimationSettings {
  const info = PRESETS[preset];
  const settings: AnimationSettings = { preset, delay: 0, ...info.defaults };
  if (info.category === 'periodic' && lifetime > 0) {
    settings.speed = fitSpeedToLifetime(settings.speed, lifetime);
  }
  return settings;
}

/** Rounds `speed` so that `speed * lifetime` is a positive integer number of cycles. */
export function fitSpeedToLifetime(speed: number, lifetime: number): number {
  if (lifetime <= 0) return speed;
  const cycles = Math.max(1, Math.round(speed * lifetime));
  return round(cycles / lifetime, 4);
}

export function presetCategory(preset: AnimationPreset): PresetCategory {
  return PRESETS[preset]?.category ?? 'none';
}

const EPS = 1e-6;

/** Whether the layer is drawn at time `t` (seconds). */
export function isLayerActive(layer: Layer, t: number): boolean {
  return layer.visible && t + EPS >= layer.startTime && t + EPS < layer.endTime;
}

function frac(x: number): number {
  return x - Math.floor(x);
}

function round(n: number, digits: number): number {
  const f = Math.pow(10, digits);
  return Math.round(n * f) / f;
}

/** Normalised progress through the current cycle, before easing. */
function cycleProgress(cycles: number, loop: LoopMode): { f: number; finished: boolean } {
  if (cycles < 0) return { f: 0, finished: false };
  if (loop === 'once') {
    return cycles >= 1 ? { f: 1, finished: true } : { f: cycles, finished: false };
  }
  const k = Math.floor(cycles);
  const f = frac(cycles);
  if (loop === 'alternate' && k % 2 === 1) return { f: 1 - f, finished: false };
  return { f, finished: false };
}

/**
 * Computes the animated transform for `layer` at absolute time `t`.
 * Pure and deterministic: the same inputs always produce the same frame, which is
 * what guarantees that the live preview matches the exported GIF.
 */
export function computeAnimationState(layer: Layer, t: number, doc: Pick<GifDocument, 'width' | 'height'>): AnimationState {
  const anim = layer.animation;
  const info = PRESETS[anim.preset];
  if (!info || info.category === 'none') return { ...IDENTITY_STATE };

  const speed = Math.max(0.01, anim.speed);
  const period = 1 / speed;
  const intensity = Math.max(0, anim.intensity);
  const local = t - layer.startTime - Math.max(0, anim.delay);
  const life = layer.endTime - layer.startTime - Math.max(0, anim.delay);
  const easing: Easing = anim.easing;
  const state: AnimationState = { ...IDENTITY_STATE };

  if (info.category === 'periodic') {
    if (local < 0) return state;
    const { f, finished } = cycleProgress(local / period, anim.loop);
    if (finished && !info.holdEnd) return state;
    const e = applyEasing(easing, finished ? 1 : f);
    switch (anim.preset) {
      case 'pulse':
        state.scale = 1 + 0.15 * intensity * Math.sin(Math.PI * e);
        break;
      case 'bounce':
        state.dy = -30 * intensity * 4 * e * (1 - e);
        break;
      case 'spin':
        state.rotation = 360 * e * Math.max(intensity, 0.01);
        break;
      case 'spinReverse':
        state.rotation = -360 * e * Math.max(intensity, 0.01);
        break;
      case 'blink':
        state.opacity = e < 0.5 ? 1 : 1 - Math.min(1, intensity);
        break;
      case 'shake':
        state.dx = 10 * intensity * Math.sin(2 * Math.PI * e);
        break;
      case 'wiggle':
        state.rotation = 10 * intensity * Math.sin(2 * Math.PI * e);
        break;
      case 'float':
        state.dy = -12 * intensity * Math.sin(2 * Math.PI * e);
        break;
      case 'scaleUpFade':
        state.scale = 1 + 0.6 * intensity * e;
        state.opacity = clamp01(1 - e);
        break;
      case 'scaleDownFade':
        state.scale = Math.max(0, 1 - Math.min(1, 0.7 * intensity) * e);
        state.opacity = clamp01(1 - e);
        break;
    }
    // Spin with intensity 1 should land exactly on whole turns.
    if (anim.preset === 'spin' || anim.preset === 'spinReverse') {
      state.rotation = state.rotation % 360;
    }
    return state;
  }

  // Entrance / exit effects: progress p goes 0 → 1.
  let p: number;
  if (info.category === 'entrance') {
    if (local < 0) p = 0;
    else p = cycleProgress(local / period, anim.loop).f;
  } else {
    if (anim.loop === 'once') {
      const remaining = life - local;
      p = Math.min(1, Math.max(0, 1 - remaining / period));
      if (local < 0) p = 0;
    } else {
      p = local < 0 ? 0 : cycleProgress(local / period, anim.loop).f;
    }
  }
  const e = applyEasing(easing, p);

  switch (anim.preset) {
    case 'zoomIn':
      state.scale = Math.max(0, e);
      break;
    case 'zoomOut':
      state.scale = Math.max(0, 1 - e);
      break;
    case 'slideInLeft':
    case 'slideInRight':
    case 'slideInTop':
    case 'slideInBottom': {
      const box = layerAABB(layer);
      const remaining = 1 - e;
      if (anim.preset === 'slideInLeft') state.dx = -(box.x + box.width) * intensity * remaining;
      if (anim.preset === 'slideInRight') state.dx = (doc.width - box.x) * intensity * remaining;
      if (anim.preset === 'slideInTop') state.dy = -(box.y + box.height) * intensity * remaining;
      if (anim.preset === 'slideInBottom') state.dy = (doc.height - box.y) * intensity * remaining;
      break;
    }
  }
  return state;
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}
