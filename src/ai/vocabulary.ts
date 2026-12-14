/**
 * THE word list of the AI assistant. Plain data only: edit this file to teach
 * the assistant new wording. Everything else is built from it:
 *
 * - the cleanup of model answers (schema.ts: effect / shape names, action and key aliases),
 * - the keyword fallback that reads the request itself (rules.ts),
 * - the typo fixer (text.ts),
 * - the LoRA training data generator (ai-training/src/generate.ts).
 *
 * Phrases are lower case. For the FIRST word of each phrase the usual forms are
 * generated automatically ("spin" also matches spins / spinning / spun is NOT
 * generated: irregular forms must be listed). Longer phrases win over shorter
 * ones, so "slide in from the right" beats "slide in".
 */
import type { PositionWord } from './schema';

type EffectName =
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
  | 'float'
  | 'fadeIn'
  | 'fadeOut'
  | 'drawOn'
  | 'drawOff'
  | 'drawOnOff'
  | 'trace';

type ShapeName = 'rect' | 'roundRect' | 'circle' | 'triangle' | 'star' | 'polygon' | 'heart' | 'arrow' | 'line';

export interface WordEntry {
  /** What people write in a request. Also accepted as a name in model answers. */
  say?: string[];
  /** Extra names accepted only in model answers ("effect":"draw"): too ambiguous inside a request. */
  names?: string[];
}

/** Animation effects. "spin" + clockwise words (see REVERSE_WORDS) becomes spinReverse. */
export const EFFECT_VOCAB: Record<EffectName, WordEntry> = {
  none: { names: ['none', 'stop', 'no animation', 'static'] },
  pulse: { say: ['pulse', 'pulsate', 'throb', 'heartbeat', 'heart beat', 'beat', 'breathe'] },
  bounce: { say: ['bounce', 'jump', 'hop'], names: ['bouncing'] },
  spin: { say: ['spin', 'rotate', 'turn around', 'twirl', 'revolve', 'go round', 'go around'], names: ['rotation', 'turn', 'spin clockwise'] },
  spinReverse: { say: ['spin counterclockwise', 'spin anticlockwise', 'rotate counterclockwise', 'rotate anticlockwise'], names: ['spin reverse', 'spin ccw', 'counterclockwise', 'anticlockwise'] },
  blink: { say: ['blink', 'flash', 'flicker', 'strobe'] },
  scaleUpFade: { say: ['scale up and fade', 'grow and fade'], names: ['scale up fade'] },
  scaleDownFade: { say: ['scale down and fade', 'shrink and fade'], names: ['scale down fade'] },
  slideInLeft: { say: ['slide in from the left', 'slide in from left', 'slide in', 'fly in from the left', 'enter from the left'], names: ['slide left', 'slide'] },
  slideInRight: { say: ['slide in from the right', 'slide in from right', 'fly in from the right', 'enter from the right'], names: ['slide right'] },
  slideInTop: { say: ['slide in from the top', 'slide in from top', 'slide down', 'drop in', 'fly in from the top', 'enter from the top'], names: ['slide top'] },
  slideInBottom: { say: ['slide in from the bottom', 'slide in from bottom', 'slide up', 'rise up', 'fly in from the bottom', 'enter from the bottom'], names: ['slide bottom'] },
  zoomIn: { say: ['zoom in', 'pop in', 'pop up', 'grow', 'scale in', 'zoom'], names: ['zoom'] },
  zoomOut: { say: ['zoom out', 'shrink', 'pop out', 'scale out', 'shrink away'] },
  shake: { say: ['shake', 'vibrate', 'tremble', 'jitter', 'quake', 'shiver'] },
  wiggle: { say: ['wiggle', 'wobble', 'swing', 'rock', 'sway', 'jiggle', 'dance', 'waggle'] },
  float: { say: ['float', 'hover', 'bob', 'drift'] },
  fadeIn: { say: ['fade in', 'appear', 'fade into view', 'show up'], names: ['fade'] },
  fadeOut: { say: ['fade out', 'disappear', 'vanish', 'fade away'] },
  drawOn: {
    say: [
      'draw itself', 'draws itself', 'draw themselves', 'draw on', 'draw in', 'being drawn', 'gets drawn', 'get drawn', 'is drawn', 'are drawn',
      'sketch', 'sketch itself', 'handwrite', 'handwriting', 'write itself', 'write on', 'line draw', 'line drawing', 'self drawing', 'self-drawing',
      'animate the stroke', 'animate the strokes', 'animate its stroke', 'animate its strokes', 'animate the outline', 'animate its outline',
      'animate the outlines', 'animate the lines', 'animate the line', 'animate the path', 'animate the paths',
      'stroke animation', 'outline animation', 'line animation', 'drawing animation', 'path animation',
      'draw the lines', 'draw the outline', 'draw the outlines', 'draw the strokes', 'draw the stroke', 'draw its outline', 'draw its lines',
      'reveal the outline', 'reveal the lines',
    ],
    names: ['draw', 'stroke', 'strokes', 'outline', 'line', 'lines', 'write'],
  },
  drawOff: { say: ['draw off', 'erase', 'erase itself', 'undraw', 'un-draw', 'wipe away'] },
  drawOnOff: { say: ['draw on and off', 'draws on and off', 'draw and erase', 'draw then erase'], names: ['draw on and off'] },
  trace: { say: ['trace', 'trace the outline', 'trace its outline', 'trace the outlines', 'run along the outline', 'travel around the outline'], names: ['trace outline'] },
};

/** Words that turn "spin" into spinReverse. */
export const REVERSE_WORDS = ['counterclockwise', 'counter-clockwise', 'counter clockwise', 'anticlockwise', 'anti-clockwise', 'anti clockwise', 'reverse', 'backwards'];

/** Built-in shapes. Plurals are generated. Anything else people "add" or "draw" is looked up in the icon library. */
export const SHAPE_VOCAB: Record<ShapeName, WordEntry> = {
  rect: { say: ['square', 'rectangle', 'rect', 'box'] },
  roundRect: { say: ['rounded rectangle', 'rounded square', 'rounded box', 'round rectangle', 'pill', 'button shape'], names: ['round rect', 'rounded rect'] },
  circle: { say: ['circle', 'ellipse', 'oval', 'dot', 'ball', 'disc', 'disk'] },
  triangle: { say: ['triangle'] },
  star: { say: ['star'] },
  polygon: { say: ['polygon', 'hexagon', 'pentagon', 'octagon'] },
  heart: { say: ['heart'] },
  arrow: { say: ['arrow'] },
  line: { say: ['line', 'stripe'] },
};

/** "Outline only": no fill, just the stroke. */
export const OUTLINE_PHRASES = [
  'no fill', 'no filling', 'without fill', 'without a fill', 'without any fill', 'without the fill', 'unfilled', 'not filled', 'hollow',
  'outlined', 'outline only', 'only outline', 'only an outline', 'only the outline', 'only outlines', 'only the outlines', 'just the outline', 'just an outline', 'as an outline',
  'only strokes', 'only stroke', 'only the strokes', 'only the stroke', 'just strokes', 'just the strokes', 'strokes only', 'stroke only',
  'only lines', 'only the lines', 'just lines', 'just the lines', 'lines only', 'line art', 'line-art', 'wireframe',
  'transparent fill', 'empty inside', 'remove the fill', 'remove fill', 'take away the fill',
];

/** Position words (centre points). */
export const POSITION_VOCAB: Record<PositionWord, string[]> = {
  center: ['center', 'centre', 'middle', 'centre of the canvas', 'center of the canvas'],
  left: ['left', 'left side'],
  right: ['right', 'right side'],
  top: ['top', 'top side', 'upper side'],
  bottom: ['bottom', 'bottom side', 'lower side'],
  'top-left': ['top left', 'top-left', 'upper left', 'top left corner', 'upper-left'],
  'top-right': ['top right', 'top-right', 'upper right', 'top right corner', 'upper-right'],
  'bottom-left': ['bottom left', 'bottom-left', 'lower left', 'bottom left corner', 'lower-left'],
  'bottom-right': ['bottom right', 'bottom-right', 'lower right', 'bottom right corner', 'lower-right'],
  'offscreen-left': ['offscreen left', 'off screen left', 'off-screen left', 'outside left'],
  'offscreen-right': ['offscreen right', 'off screen right', 'off-screen right', 'outside right'],
  'offscreen-top': ['offscreen top', 'off screen top', 'off-screen top', 'outside top'],
  'offscreen-bottom': ['offscreen bottom', 'off screen bottom', 'off-screen bottom', 'outside bottom'],
};

/** Verbs that mean "make something new". */
export const CREATE_VERBS = ['add', 'create', 'draw', 'insert', 'put', 'place', 'make', 'write', 'type', 'generate', 'show', 'include', 'drop', 'want', 'need', 'give'];

/**
 * Words that are never looked up as icons when someone "adds a …": things the
 * editor can't add (sound, 3D…) must reach the refusal, and editing words aren't objects.
 */
export const NOT_ICONS = [
  'music', 'sound', 'sounds', 'audio', 'song', 'songs', 'soundtrack', 'voice', 'voiceover', 'narration', 'sfx', 'effect', 'effects',
  'video', 'videos', 'gif', 'mp4', 'movie', 'clip', 'filter', 'filters', 'shadow', 'glow', 'blur', 'gradient', '3d', 'depth', 'perspective',
  'animation', 'animations', 'loop', 'copy', 'duplicate', 'clone', 'version', 'change', 'changes', 'move', 'movement', 'transition', 'background',
  'text', 'title', 'label', 'caption', 'heading', 'word', 'words', 'it', 'them', 'this', 'that', 'one', 'something', 'thing', 'layer', 'layers',
  'icon', 'icons', 'shape', 'shapes', 'image', 'picture', 'photo', 'frame', 'frames', 'keyframe', 'keyframes', 'outline', 'stroke', 'strokes', 'fill',
];

/** Misspellings more than one letter away from the right word (one-letter typos of effect words are fixed automatically). */
export const TYPOS: Record<string, string> = {
  wigel: 'wiggle', wiggel: 'wiggle', wigle: 'wiggle', wobbel: 'wobble', bounse: 'bounce', bouce: 'bounce', pluse: 'pulse',
  roatate: 'rotate', rotaite: 'rotate', shaek: 'shake',
  stoke: 'stroke', stokes: 'strokes', strok: 'stroke', stroks: 'strokes', storke: 'stroke', storkes: 'strokes',
  outine: 'outline', ouline: 'outline', outlne: 'outline', outlie: 'outline',
  cirlce: 'circle', cricle: 'circle', circel: 'circle', triange: 'triangle', traingle: 'triangle', rectange: 'rectangle', recatngle: 'rectangle',
  ceneter: 'center', cetner: 'center', cneter: 'center', midle: 'middle', animte: 'animate', aniamte: 'animate', animat: 'animate',
};

/**
 * Words checked for one-letter typos ("wigle", "bounse"). Keep this list to words
 * that have few real look-alikes: "hover" would turn "cover" into "hover".
 */
export const TYPO_TARGETS = [
  'wiggle', 'wiggles', 'wiggling', 'wobble', 'wobbles', 'wobbling',
  'bounce', 'bounces', 'bouncing', 'pulse', 'pulses', 'pulsing', 'pulsate',
  'rotate', 'rotates', 'rotating', 'spinning', 'shake', 'shakes', 'shaking',
  'blink', 'blinks', 'blinking', 'float', 'floats', 'floating', 'shrink', 'shrinking',
  'flicker', 'vibrate', 'clockwise', 'counterclockwise',
  'stroke', 'strokes', 'outline', 'outlines', 'outlined', 'animate', 'animates', 'animated', 'animating',
  'circle', 'circles', 'triangle', 'triangles', 'rectangle', 'rectangles',
];

/** Real words one letter away from a typo target: never "corrected". */
export const NOT_TYPOS = [
  'shape', 'shapes', 'shade', 'share', 'shame', 'snake', 'stake', 'shale', 'shave', 'shaky', 'shakes',
  'blind', 'brink', 'clink', 'bling', 'flat', 'bloat', 'gloat', 'flout', 'flour', 'flats',
  'ounce', 'pounce', 'bounced', 'pulses', 'pulsed', 'purse', 'giggle', 'jiggle', 'goggle', 'waggle', 'wiggly',
  'rotated', 'rotator', 'notate', 'shrinks', 'shrank', 'spanning', 'spinning', 'skinning', 'sinning', 'pinning',
  'locks', 'floated', 'blinked', 'bobble', 'nobble', 'hobble', 'cobble', 'wobbly', 'wobbled', 'stoked', 'strike', 'stride', 'strokes',
];

/** Action names models use instead of the real ones ("add_shape" → create_shape). `create`/`add` are decided by the keys. */
export const ACTION_ALIASES: Record<string, string> = {
  add_shape: 'create_shape', draw_shape: 'create_shape', new_shape: 'create_shape',
  add_text: 'create_text', write_text: 'create_text', new_text: 'create_text',
  add_icon: 'create_icon', icon: 'create_icon', create_svg_icon: 'create_icon', insert_icon: 'create_icon', draw_icon: 'create_icon',
  update_layer: 'update', set: 'update', edit: 'update', change: 'update', modify: 'update', style: 'update',
  add_keyframes: 'keyframes', animate_keyframes: 'keyframes', keyframe: 'keyframes',
  path: 'move', motion_path: 'move', move_along: 'move', move_path: 'move', move_to: 'move',
  animation: 'animate', add_animation: 'animate', apply_effect: 'animate', effect: 'animate',
  remove: 'delete', delete_layer: 'delete', remove_layer: 'delete',
  set_canvas: 'canvas', set_background: 'canvas', background: 'canvas',
};

/** Key names models use instead of the real ones (`"layer"` → `"target"`). */
export const KEY_ALIASES: [from: string, to: string][] = [
  ['layer', 'target'], ['object', 'target'], ['element', 'target'],
  ['position', 'at'], ['location', 'at'], ['place', 'at'],
  ['preset', 'effect'], ['animation', 'effect'],
  ['colour', 'color'], ['fill', 'color'],
  ['keyframes', 'frames'], ['prop', 'property'],
  ['points', 'via'], ['through', 'via'], ['waypoints', 'via'],
  ['curve', 'smooth'], ['loop', 'repeat'], ['times', 'repeat'],
  ['content', 'text'], ['label', 'text'],
];

/** Keyframe property names. */
export const PROPERTY_ALIASES: Record<string, 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'color' | 'drawStart' | 'drawEnd'> = {
  x: 'x', y: 'y', scale: 'scale', size: 'scale', rotation: 'rotation', rotate: 'rotation', angle: 'rotation',
  opacity: 'opacity', alpha: 'opacity', transparency: 'opacity', color: 'color', colour: 'color', fill: 'color',
  draw: 'drawEnd', drawend: 'drawEnd', drawn: 'drawEnd', progress: 'drawEnd', drawstart: 'drawStart',
};
