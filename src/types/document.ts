/**
 * Core document model. Everything that is persisted in a project `.json`
 * file lives in these types — keep them plain, serialisable data.
 */

export type LayerType = 'image' | 'text' | 'shape';

export type ShapeKind =
  | 'rect'
  | 'roundRect'
  | 'circle'
  | 'triangle'
  | 'star'
  | 'polygon'
  | 'heart'
  | 'arrow'
  | 'line';

export type AnimationPreset =
  | 'none'
  | 'pulse'
  | 'bounce'
  | 'spin'
  | 'spinReverse'
  | 'blink'
  | 'scaleUpFade'
  | 'scaleDownFade'
  | 'slideInLeft'
  | 'slideInRight'
  | 'slideInTop'
  | 'slideInBottom'
  | 'zoomIn'
  | 'zoomOut'
  | 'shake'
  | 'wiggle'
  | 'float';

export type Easing =
  | 'linear'
  | 'easeIn'
  | 'easeOut'
  | 'easeInOut'
  | 'easeOutBack'
  | 'easeOutBounce';

/** loop: repeat for the whole life of the layer; once: play a single cycle; alternate: ping-pong. */
export type LoopMode = 'loop' | 'once' | 'alternate';

export interface AnimationSettings {
  preset: AnimationPreset;
  /** Cycles per second. Entrance/exit effects take `1 / speed` seconds. */
  speed: number;
  /** Multiplier for the effect amplitude (1 = default strength). */
  intensity: number;
  easing: Easing;
  loop: LoopMode;
  /** Seconds to wait (relative to the layer start) before the effect begins. */
  delay: number;
}

/** Keyframe easing: how the value travels from this keyframe to the next. */
export type KeyframeEasing = Easing | 'hold';

/** Properties that can be animated with keyframes. */
export type KeyProp =
  | 'x'
  | 'y'
  | 'scale'
  | 'rotation'
  | 'opacity'
  | 'fill'
  | 'stroke'
  | 'strokeWidth'
  | 'color'
  | 'strokeColor';

export interface Keyframe {
  id: string;
  /** Seconds, relative to the layer's startTime (keyframes move with the layer). */
  time: number;
  /** Number for numeric props, CSS colour string for colour props. */
  value: number | string;
  easing: KeyframeEasing;
}

export type KeyframeTracks = Partial<Record<KeyProp, Keyframe[]>>;

export interface BaseLayer {
  id: string;
  name: string;
  type: LayerType;
  /** Top-left of the un-rotated bounding box in document pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Degrees, clockwise, around the box centre. */
  rotation: number;
  /** 0..1 */
  opacity: number;
  /** Uniform scale around the centre (1 = 100%). */
  scale: number;
  visible: boolean;
  locked: boolean;
  /** Seconds — the layer is shown while startTime <= t < endTime. */
  startTime: number;
  endTime: number;
  /** Seconds of fade-in after startTime / fade-out before endTime (0 = none). Stacks with the preset. */
  fadeIn: number;
  fadeOut: number;
  animation: AnimationSettings;
  /** Keyframed properties override the static value of that property. */
  keyframes: KeyframeTracks;
}

export interface ShapeLayer extends BaseLayer {
  type: 'shape';
  shape: ShapeKind;
  fill: string;
  fillEnabled: boolean;
  stroke: string;
  strokeWidth: number;
  strokeEnabled: boolean;
  /** Used by roundRect. */
  cornerRadius: number;
  /** Used by star / polygon. */
  points: number;
  /** Star inner radius ratio 0.1..0.95 */
  innerRatio: number;
}

export type TextAlign = 'left' | 'center' | 'right';

export interface TextLayer extends BaseLayer {
  type: 'text';
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
  color: string;
  align: TextAlign;
  lineHeight: number;
  letterSpacing: number;
  strokeEnabled: boolean;
  strokeColor: string;
  strokeWidth: number;
  shadowEnabled: boolean;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
}

export interface ImageLayer extends BaseLayer {
  type: 'image';
  /** Self-contained data URL so projects are portable. */
  src: string;
  naturalWidth: number;
  naturalHeight: number;
}

export type Layer = ShapeLayer | TextLayer | ImageLayer;

export type BackgroundType = 'color' | 'transparent' | 'image';
export type BackgroundFit = 'cover' | 'contain' | 'stretch';

export interface Background {
  type: BackgroundType;
  color: string;
  /** Data URL, used when type === 'image'. */
  image: string | null;
  fit: BackgroundFit;
}

export interface GifDocument {
  width: number;
  height: number;
  background: Background;
  /** Bottom → top z-order. */
  layers: Layer[];
  /** Seconds. */
  duration: number;
  fps: number;
  /** Preview loop toggle (also the default for export). */
  loop: boolean;
}

export interface ProjectFile {
  app: 'easy-gif-creator';
  version: number;
  savedAt: string;
  document: GifDocument;
}
