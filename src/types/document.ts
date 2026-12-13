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
  | 'line'
  /** Free-form outline, e.g. imported from an SVG file (see ShapeLayer.pathData). */
  | 'path';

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
  | 'strokeColor'
  | 'gradientAngle'
  /** Line drawing: where the visible part of a shape's outline starts / ends (0..1). */
  | 'drawStart'
  | 'drawEnd';

export interface Keyframe {
  id: string;
  /** Seconds, relative to the layer's startTime (keyframes move with the layer). */
  time: number;
  /** Number for numeric props, CSS colour string for colour props. */
  value: number | string;
  easing: KeyframeEasing;
}

export type KeyframeTracks = Partial<Record<KeyProp, Keyframe[]>>;

/** How a shape's fill / a text's colour is painted. */
export type FillType = 'solid' | 'linear' | 'radial';

export interface GradientStop {
  /** 0..1 along the gradient. */
  offset: number;
  color: string;
}

/** Gradient settings shared by shapes and text (used when fillType isn't 'solid'). */
export interface GradientFill {
  fillType: FillType;
  /** Sorted by offset, at least two. */
  gradientStops: GradientStop[];
  /** Degrees, CSS convention: 0 = bottom→top, 90 = left→right. Linear only. */
  gradientAngle: number;
}

/** inside: the layer only shows where the mask is opaque. outside: the mask cuts a hole. */
export type MaskMode = 'inside' | 'outside';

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
  /**
   * Another layer used as this layer's mask (track matte). The mask layer itself
   * isn't drawn; its shape, opacity and animation define what's visible.
   */
  maskId: string | null;
  maskMode: MaskMode;
  /**
   * 0..1. When X and Y are both keyframed: 0 = raw path (each axis straight
   * between keyframes), 1 = smooth curve through the keyframe positions.
   */
  motionSmoothing: number;
  /** The group (GifDocument.groups) this layer belongs to. Group members are contiguous in z-order. */
  groupId: string | null;
}

export interface ShapeLayer extends BaseLayer, GradientFill {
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
  /**
   * Outline for shape 'path': absolute SVG path data (M/L/C/Z). It's scaled to
   * fill the layer box, so any coordinate space works. Kept when switching to
   * another shape so you can switch back.
   */
  pathData: string;
  /** How overlapping sub-paths fill (holes in letters / icons usually need 'evenodd'). */
  fillRule: 'nonzero' | 'evenodd';
  /**
   * Line drawing ("trim path"): only the part of the outline between drawStart
   * and drawEnd (0..1 of its length) is stroked. Keyframe them to draw the line
   * on or off. 0 / 1 = the whole outline (see engine/strokeDraw.ts).
   */
  drawStart: number;
  drawEnd: number;
  /** Reveal the fill together with the line: fill opacity = drawn share of the outline. */
  drawFill: boolean;
}

export type TextAlign = 'left' | 'center' | 'right';

export interface TextLayer extends BaseLayer, GradientFill {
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

/** A named set of layers that select, move, scale, hide and lock together. */
export interface LayerGroup {
  id: string;
  name: string;
  /** Layers panel only: members are folded away. */
  collapsed: boolean;
}

export interface GifDocument {
  width: number;
  height: number;
  background: Background;
  /** Bottom → top z-order. */
  layers: Layer[];
  /** Layer groups (one level, no nesting). Membership lives on Layer.groupId. */
  groups: LayerGroup[];
  /** Seconds. */
  duration: number;
  fps: number;
  /** Preview loop toggle (also the default for export). */
  loop: boolean;
}

export interface ProjectFile {
  /** 'easy-gif-creator' is the app's former name (older files). */
  app: 'easy-motion-creator' | 'easy-gif-creator';
  version: number;
  savedAt: string;
  document: GifDocument;
}
