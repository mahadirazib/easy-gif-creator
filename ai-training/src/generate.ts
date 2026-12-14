/**
 * Synthetic fine-tuning data for the AI assistant. Each example is
 * (random canvas, natural-language request, target JSON) using the app's own
 * SYSTEM_PROMPT, context format and action schema, so the tuned model sees
 * exactly what it will see in the browser. Every target is checked with the
 * app's parser and executor; examples that wouldn't apply cleanly are dropped.
 *
 * Loaded through Vite's SSR loader by ../generate_dataset.mjs (no extra deps).
 */
import { createDocument, createShapeLayer, createTextLayer } from '../../src/engine/factory';
import { groupLayers } from '../../src/engine/groups';
import type { GifDocument, Layer } from '../../src/types/document';
import { buildContext, contextToText } from '../../src/ai/context';
import { executePlan, iconKey } from '../../src/ai/execute';

const STUB_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" color="currentColor"><g fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20L12 4L20 20Z"/><circle cx="12" cy="15" r="2"/></g></svg>';
import { parsePlan } from '../../src/ai/parse';
import { SYSTEM_PROMPT, userTurn } from '../../src/ai/prompt';
import type { AiAction } from '../../src/ai/schema';
import { EFFECT_VOCAB, OUTLINE_PHRASES } from '../../src/ai/vocabulary';

// ---- seeded random -------------------------------------------------------------------------
let seed = 1;
export function setSeed(s: number) {
  seed = s >>> 0 || 1;
}
function rnd(): number {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
}
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const chance = (p: number) => rnd() < p;
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

// ---- vocabulary ----------------------------------------------------------------------------
const COLORS = ['red', 'blue', 'green', 'yellow', 'orange', 'purple', 'pink', 'white', 'black', 'gold', 'teal', 'navy', 'cyan', 'magenta', 'gray', 'lime', 'coral', 'crimson', 'skyblue', '#ff6600', '#22c55e', '#3b82f6'];
const SHAPES: [string, string][] = [
  ['star', 'star'],
  ['circle', 'circle'],
  ['ball', 'circle'],
  ['dot', 'circle'],
  ['square', 'rect'],
  ['rectangle', 'rect'],
  ['box', 'rect'],
  ['rounded rectangle', 'roundRect'],
  ['triangle', 'triangle'],
  ['heart', 'heart'],
  ['arrow', 'arrow'],
  ['hexagon', 'polygon'],
  ['line', 'line'],
];
const POSITIONS: [string, string][] = [
  ['in the center', 'center'],
  ['in the middle', 'center'],
  ['at the top', 'top'],
  ['at the bottom', 'bottom'],
  ['on the left', 'left'],
  ['on the right', 'right'],
  ['in the top left corner', 'top-left'],
  ['at the top right', 'top-right'],
  ['in the bottom left', 'bottom-left'],
  ['at the bottom right', 'bottom-right'],
];
const SIZES: [string, string][] = [
  ['small', 'small'],
  ['tiny', 'small'],
  ['big', 'large'],
  ['large', 'large'],
  ['', 'medium'],
];
const EFFECTS: [string, string][] = [
  ['spin', 'spin'],
  ['rotate', 'spin'],
  ['spin counterclockwise', 'spinReverse'],
  ['pulse', 'pulse'],
  ['bounce', 'bounce'],
  ['blink', 'blink'],
  ['shake', 'shake'],
  ['wiggle', 'wiggle'],
  ['float', 'float'],
  ['fade in', 'fadeIn'],
  ['fade out', 'fadeOut'],
  ['zoom in', 'zoomIn'],
  ['zoom out', 'zoomOut'],
  ['slide in from the left', 'slideInLeft'],
  ['slide in from the right', 'slideInRight'],
  ['slide in from the top', 'slideInTop'],
  ['slide in from the bottom', 'slideInBottom'],
  ['scale up and fade', 'scaleUpFade'],
];
const REPLIES = ['Done.', 'Here you go.', 'Added it.', 'Applied.', 'All set.'];
const SVG_OBJECTS = ['car', 'bike', 'truck', 'bus', 'robot', 'logo', 'tree', 'house', 'rocket'];

// ---- canvases ------------------------------------------------------------------------------
const circlePath = (w: number, h: number) => {
  const k = 0.5523;
  const rx = w / 2;
  const ry = h / 2;
  return `M${w} ${ry}C${w} ${ry + ry * k} ${rx + rx * k} ${h} ${rx} ${h}C${rx - rx * k} ${h} 0 ${ry + ry * k} 0 ${ry}C0 ${ry - ry * k} ${rx - rx * k} 0 ${rx} 0C${rx + rx * k} 0 ${w} ${ry - ry * k} ${w} ${ry}Z`;
};

interface Scene {
  doc: GifDocument;
  svgName: string | null;
  selected: string[];
}

function randomScene(): Scene {
  const [w, h] = pick([
    [500, 500],
    [800, 400],
    [640, 360],
    [400, 400],
    [1080, 1080],
    [600, 300],
  ]);
  let doc = createDocument(w, h);
  doc = { ...doc, duration: pick([2, 3, 3, 4, 5, 6]) };
  const layers: Layer[] = [];
  const used = new Set<string>();
  const n = pick([0, 0, 1, 2, 3]);
  for (let i = 0; i < n; i++) {
    if (chance(0.25)) {
      const word = pick(['Hello', 'Sale', 'Welcome', 'New!', 'Hi there']);
      const t = createTextLayer(doc, word, { name: word, color: pick(['#111827', '#ffffff']) });
      if (!used.has(t.name)) layers.push(t), used.add(t.name);
      continue;
    }
    const [word, shape] = pick(SHAPES);
    const name = cap(word);
    if (used.has(name)) continue;
    used.add(name);
    const size = int(40, Math.min(w, h) / 3);
    layers.push(createShapeLayer(doc, shape as 'rect', { name, width: size, height: shape === 'line' ? 12 : size, x: int(0, w - size), y: int(0, h - size), fill: pick(['#ef4444', '#3b82f6', '#22c55e', '#eab308']) }));
  }
  doc = { ...doc, layers };
  let svgName: string | null = null;
  if (chance(0.35)) {
    // An imported SVG: a body plus two round parts at the bottom (wheels-like).
    svgName = pick(SVG_OBJECTS);
    const bw = int(160, Math.min(400, w * 0.6));
    const bh = Math.round(bw * 0.35);
    const bx = int(10, w - bw - 10);
    const by = int(10, Math.max(11, h - bh - bw * 0.25 - 10));
    const r = Math.round(bw * 0.2);
    const parts = [
      createShapeLayer(doc, 'path', { name: 'path 1', x: bx, y: by, width: bw, height: bh, pathData: `M0 0L${bw} 0L${bw} ${bh}L0 ${bh}Z` }),
      createShapeLayer(doc, 'path', { name: 'path 2', x: bx + Math.round(bw * 0.12), y: by + bh - Math.round(r / 2), width: r, height: r, pathData: circlePath(r, r), fill: '#111827' }),
      createShapeLayer(doc, 'path', { name: 'path 3', x: bx + bw - Math.round(bw * 0.12) - r, y: by + bh - Math.round(r / 2), width: r, height: r, pathData: circlePath(r, r), fill: '#111827' }),
    ];
    doc = { ...doc, layers: [...doc.layers, ...parts] };
    doc = groupLayers(doc, parts.map((p) => p.id), svgName).doc;
  }
  const selected = doc.layers.length && chance(0.3) ? [pick(doc.layers).id] : [];
  return { doc, svgName, selected };
}

// ---- request templates ---------------------------------------------------------------------
interface Sample {
  request: string;
  actions: AiAction[];
  reply: string;
}

type Gen = (s: Scene) => Sample | null;

const createShape: Gen = (s) => {
  const [word, shape] = pick(SHAPES);
  const color = pick(COLORS);
  const [posText, pos] = pick(POSITIONS);
  const [sizeText, size] = pick(SIZES);
  const name = cap(word);
  if (s.doc.layers.some((l) => l.name === name)) return null;
  const effect = chance(0.6) ? pick(EFFECTS) : null;
  const verb = pick(['Add', 'Create', 'Draw', 'Put', 'Insert', 'add', 'make']);
  const request = `${verb} a ${sizeText ? `${sizeText} ` : ''}${color} ${word} ${posText}${effect ? `${pick([' and make it ', ' that will ', ', then '])}${effect[0]}` : ''}`;
  const actions: AiAction[] = [{ action: 'create_shape', shape: shape as 'rect', color, size: size as 'medium', at: pos as 'center', name }];
  if (effect) actions.push({ action: 'animate', target: name, effect: effect[1] as 'spin' });
  return { request, actions, reply: effect ? `Added a ${color} ${word} that will ${effect[0]}.` : `Added a ${color} ${word}.` };
};

const createText: Gen = (s) => {
  const text = pick(['Hello', 'Big Sale', 'Welcome!', 'Coming soon', 'Thank you', 'Level up', 'Happy Birthday', '70% Off', '50% OFF!', 'Free Shipping', 'New!', '$9.99', 'Buy 1 Get 1', 'Spin to Win', 'Red Friday']);
  if (s.doc.layers.some((l) => l.name === text)) return null;
  const color = chance(0.6) ? pick(COLORS) : null;
  const [posText, pos] = pick(POSITIONS);
  const [sizeText, size] = chance(0.3) ? pick(SIZES.filter((x) => x[0])) : ['', ''];
  const effect = chance(0.7) ? pick(EFFECTS) : null;
  const intro = pick([`${pick(['Add', 'Write', 'Put'])} the text "${text}"`, `add "${text}"`, `Add ${sizeText ? `${sizeText} ` : ''}text "${text}"`, `put '${text}'`]);
  const request = `${intro}${color ? ` in ${color}` : ''} ${posText}${effect ? `${pick([' and make it ', ' that will ', ', then '])}${effect[0]}` : ''}`;
  const actions: AiAction[] = [{ action: 'create_text', text, ...(color ? { color } : {}), ...(sizeText && intro.includes(`${sizeText} text`) ? { size: size as 'medium' } : {}), at: pos as 'center', name: text }];
  if (effect) actions.push({ action: 'animate', target: text, effect: effect[1] as 'spin' });
  return { request, actions, reply: `Added "${text}"${effect ? ` that will ${effect[0]}` : ''}.` };
};

const animateExisting: Gen = (s) => {
  const l = s.doc.layers.filter((x) => !x.groupId);
  if (!l.length) return null;
  const layer = pick(l);
  const effect = pick(EFFECTS);
  const useSel = s.selected.includes(layer.id) && chance(0.6);
  const ref = useSel ? pick(['it', 'this', 'the selected layer']) : `the ${layer.name}`;
  const target = useSel ? 'selected' : layer.name;
  return { request: `${pick(['Make', 'make', 'Let', 'Have'])} ${ref} ${effect[0]}`, actions: [{ action: 'animate', target, effect: effect[1] as 'spin' }], reply: `${cap(effect[0])} applied.` };
};

const moveExisting: Gen = (s) => {
  const l = s.doc.layers.filter((x) => !x.groupId);
  if (!l.length) return null;
  const layer = pick(l);
  const pairs: [string, string, string][] = [
    ['from left to right', 'left', 'right'],
    ['from right to left', 'right', 'left'],
    ['from the top to the bottom', 'top', 'bottom'],
    ['from the bottom to the top', 'bottom', 'top'],
    ['across the screen', 'offscreen-left', 'offscreen-right'],
    ['into the center from the left', 'offscreen-left', 'center'],
  ];
  const [text, from, to] = pick(pairs);
  const end = chance(0.5) ? s.doc.duration : int(1, s.doc.duration);
  return {
    request: `Move the ${layer.name} ${text}${end !== s.doc.duration ? ` in ${end} seconds` : ''}`,
    actions: [{ action: 'move', target: layer.name, from: from as 'left', to: to as 'right', start: 0, end }],
    reply: `The ${layer.name} moves ${text}.`,
  };
};

const svgParts: Gen = (s) => {
  if (!s.svgName) return null;
  const obj = s.svgName;
  const spin = pick(['Rotate', 'Spin', 'Turn']);
  const variants: (() => Sample)[] = [
    () => ({
      request: `${spin} the wheels of my ${obj} and move it from left to right`,
      actions: [
        { action: 'animate', target: `${obj} wheels`, effect: 'spin' },
        { action: 'move', target: obj, from: 'offscreen-left', to: 'offscreen-right', start: 0, end: s.doc.duration },
      ],
      reply: `The wheels spin while the ${obj} drives across.`,
    }),
    () => ({ request: `${spin} the wheels`, actions: [{ action: 'animate', target: 'wheels', effect: 'spin' }], reply: 'The wheels spin.' }),
    () => ({ request: `Make the ${obj} bounce`, actions: [{ action: 'animate', target: obj, effect: 'bounce' }], reply: `The ${obj} bounces.` }),
    () => ({ request: `Make the ${obj} ${pick(['red', 'blue', 'green'])}`.replace(/(red|blue|green)$/, (c) => c), actions: [], reply: '' }),
    () => ({
      request: `Move the ${obj} from right to left and ${spin.toLowerCase()} its wheels backwards`,
      actions: [
        { action: 'move', target: obj, from: 'offscreen-right', to: 'offscreen-left', start: 0, end: s.doc.duration },
        { action: 'animate', target: `${obj} wheels`, effect: 'spinReverse' },
      ],
      reply: `The ${obj} drives right to left.`,
    }),
  ];
  const v = pick(variants)();
  if (!v.actions.length) {
    const color = v.request.split(' ').pop()!;
    return { request: v.request, actions: [{ action: 'update', target: obj, color }], reply: `The ${obj} is ${color} now.` };
  }
  return v;
};

const pulseKeyframes: Gen = (s) => {
  const l = s.doc.layers.filter((x) => !x.groupId);
  if (!l.length) return null;
  const layer = pick(l);
  const d = s.doc.duration;
  const kind = pick(['grow', 'fade', 'turn']);
  if (kind === 'grow')
    return {
      request: `Make the ${layer.name} grow to double size over ${d} seconds`,
      actions: [{ action: 'keyframes', target: layer.name, property: 'scale', frames: [{ time: 0, value: 1 }, { time: d, value: 2 }] }],
      reply: `The ${layer.name} grows.`,
    };
  if (kind === 'fade')
    return {
      request: `Fade the ${layer.name} out at the end`,
      actions: [{ action: 'keyframes', target: layer.name, property: 'opacity', frames: [{ time: Math.max(0, d - 1), value: 1 }, { time: d, value: 0 }] }],
      reply: `The ${layer.name} fades out at the end.`,
    };
  const deg = pick([90, 180, 360, 720]);
  return {
    request: `Rotate the ${layer.name} ${deg} degrees`,
    actions: [{ action: 'keyframes', target: layer.name, property: 'rotation', frames: [{ time: 0, value: 0 }, { time: d, value: deg }] }],
    reply: `Rotates ${deg}°.`,
  };
};

// ---- custom animation (not a preset): multi-point paths and keyframes ------------------------
const r2 = (n: number) => Math.round(n * 100) / 100;
const centre = (l: Layer) => ({ x: Math.round(l.x + l.width / 2), y: Math.round(l.y + l.height / 2) });
const plainLayers = (s: Scene) => s.doc.layers.filter((x) => !x.groupId);

/** "Move X in an arc / zigzag / circle / through A, B and C": `move` with `via`. */
const customPath: Gen = (s) => {
  const l = plainLayers(s);
  if (!l.length) return null;
  const layer = pick(l);
  const W = s.doc.width;
  const H = s.doc.height;
  const end = chance(0.6) ? s.doc.duration : int(1, s.doc.duration);
  const inTime = end !== s.doc.duration ? ` in ${end} seconds` : '';
  const base = { action: 'move' as const, target: layer.name, start: 0, end };
  const kind = pick(['arc', 'arcDown', 'zigzag', 'circle', 'through', 'corners', 'wave']);
  switch (kind) {
    case 'arc':
      return {
        request: `${pick(['Move', 'Throw', 'Jump'])} the ${layer.name} ${pick(['in an arc', 'along a curve', 'in a rainbow arc'])} from left to right${inTime}`,
        actions: [{ ...base, from: 'left', via: ['top'], to: 'right' }],
        reply: `The ${layer.name} arcs from left to right.`,
      };
    case 'arcDown':
      return {
        request: `Make the ${layer.name} swoop down from the top left to the top right${inTime}`,
        actions: [{ ...base, from: 'top-left', via: ['bottom'], to: 'top-right' }],
        reply: `The ${layer.name} swoops down and back up.`,
      };
    case 'zigzag': {
      const n = pick([2, 3, 4]);
      const via = Array.from({ length: n * 2 - 1 }, (_, i) => ({ x: Math.round((W * (i + 1)) / (n * 2)), y: Math.round(H * (i % 2 ? 0.7 : 0.3)) }));
      return {
        request: `Move the ${layer.name} in a zigzag from left to right${inTime}`,
        actions: [{ ...base, from: 'left', via, to: 'right', smooth: false }],
        reply: `The ${layer.name} zigzags across.`,
      };
    }
    case 'wave': {
      const via = [0.2, 0.4, 0.6, 0.8].map((t, i) => ({ x: Math.round(W * t), y: Math.round(H * (i % 2 ? 0.65 : 0.35)) }));
      return {
        request: `Make the ${layer.name} move in a ${pick(['wave', 'wavy line', 'snake-like path'])} across the canvas${inTime}`,
        actions: [{ ...base, from: 'left', via, to: 'right', smooth: true }],
        reply: `The ${layer.name} waves across.`,
      };
    }
    case 'circle':
      return {
        request: `Make the ${layer.name} ${pick(['go around in a circle', 'orbit the center', 'move in a loop around the canvas'])}${inTime}`,
        actions: [{ ...base, from: 'top', via: ['right', 'bottom', 'left'], to: 'top', smooth: true }],
        reply: `The ${layer.name} circles around.`,
      };
    case 'through': {
      const [a, b, c] = [pick(POSITIONS), pick(POSITIONS), pick(POSITIONS)];
      if (a[1] === b[1] || b[1] === c[1]) return null;
      const say = (p: [string, string]) => p[0].replace(/^(in|at|on) /, '');
      return {
        request: `Move the ${layer.name} through ${say(a)}, ${say(b)} and ${say(c)}${chance(0.5) ? ' smoothly' : ''}${inTime}`,
        actions: [{ ...base, from: a[1] as 'left', via: [b[1] as 'left'], to: c[1] as 'left' }],
        reply: `The ${layer.name} moves through three points.`,
      };
    }
    default:
      return {
        request: `Move the ${layer.name} to the top left, then the top right, then the bottom right corner${inTime}`,
        actions: [{ ...base, via: ['top-left', 'top-right'], to: 'bottom-right', smooth: false }],
        reply: `The ${layer.name} visits the corners.`,
      };
  }
};

/**
 * Priority rule, part 1: requests worded without an effect's name that a
 * preset still covers ("swing" = wiggle, "hover" = float…) must use the preset,
 * not hand-made keyframes.
 */
const PRESET_WORDS: [string, string][] = [
  ['swing back and forth', 'wiggle'],
  ['rock from side to side', 'wiggle'],
  ['sway', 'wiggle'],
  ['hover up and down', 'float'],
  ['bob gently', 'float'],
  ['beat like a heart', 'pulse'],
  ['throb', 'pulse'],
  ['pop in', 'zoomIn'],
  ['grow in from nothing', 'zoomIn'],
  ['shrink away at the end', 'zoomOut'],
  ['jump up and down', 'bounce'],
  ['vibrate', 'shake'],
  ['flash on and off', 'blink'],
  ['keep turning', 'spin'],
  ['appear slowly', 'fadeIn'],
  ['come in from the left', 'slideInLeft'],
];
const presetFirst: Gen = (s) => {
  const l = plainLayers(s);
  if (!l.length) return null;
  const layer = pick(l);
  const [words, effect] = pick(PRESET_WORDS);
  return {
    request: `${pick(['Make', 'Have', 'Let'])} the ${layer.name} ${words}`,
    actions: [{ action: 'animate', target: layer.name, effect: effect as 'spin' }],
    reply: `The ${layer.name} will ${words}.`,
  };
};

/** Priority rule, part 2: only what no preset can do is built with keyframes (exact counts, angles, colours, sizes). */
const customKeyframes: Gen = (s) => {
  const l = plainLayers(s);
  if (!l.length) return null;
  const layer = pick(l);
  const t = layer.name;
  const d = s.doc.duration;
  const kf = (property: 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'color' | 'drawEnd', frames: { time: number; value: number | string; easing?: 'linear' | 'easeOutBack' | 'hold' | 'easeInOut' }[], repeat?: number | 'loop'): AiAction => ({
    action: 'keyframes',
    target: t,
    property,
    frames,
    ...(repeat !== undefined ? { repeat } : {}),
  });
  const kind = pick(['blink', 'color', 'spins', 'tilt', 'grow', 'swingAngle', 'drawHalf', 'drawLate']);
  switch (kind) {
    case 'blink': {
      const n = pick([2, 3, 4, 5]);
      return {
        request: `Make the ${t} blink exactly ${n} times`,
        actions: [kf('opacity', [{ time: 0, value: 1, easing: 'hold' }, { time: 0.25, value: 0, easing: 'hold' }, { time: 0.5, value: 1, easing: 'hold' }], n)],
        reply: `The ${t} blinks ${n} times.`,
      };
    }
    case 'color': {
      const [a, b] = [pick(COLORS), pick(COLORS)];
      if (a === b || layer.type === 'image') return null;
      const over = pick([1, 2, d]);
      return {
        request: `Change the ${t} from ${a} to ${b} over ${over} seconds`,
        actions: [kf('color', [{ time: 0, value: a }, { time: over, value: b }])],
        reply: `The ${t} turns from ${a} to ${b}.`,
      };
    }
    case 'spins': {
      const n = pick([1, 2, 3]);
      const dir = chance(0.3) ? -1 : 1;
      return {
        request: `Spin the ${t} ${n === 1 ? 'once' : n === 2 ? 'twice' : 'three times'}${dir < 0 ? ' counterclockwise' : ''} over ${d} seconds`,
        actions: [kf('rotation', [{ time: 0, value: 0, easing: 'linear' }, { time: d, value: 360 * n * dir }])],
        reply: `The ${t} spins ${n}×.`,
      };
    }
    case 'tilt': {
      const deg = pick([15, 30, 45, 90]);
      const at = pick([0.5, 1, 1.5]);
      return {
        request: `Tilt the ${t} ${deg} degrees after ${at} seconds`,
        actions: [kf('rotation', [{ time: at, value: 0 }, { time: r2(at + 0.5), value: deg }])],
        reply: `The ${t} tilts ${deg}°.`,
      };
    }
    case 'swingAngle': {
      const a = pick([30, 45, 60]);
      return {
        request: `Make the ${t} swing ${a} degrees each way, once per second`,
        actions: [kf('rotation', [{ time: 0, value: -a }, { time: 0.5, value: a }, { time: 1, value: -a }], 'loop')],
        reply: `The ${t} swings ±${a}°.`,
      };
    }
    case 'drawHalf':
      if (layer.type !== 'shape') return null;
      return {
        request: `Draw only half of the ${t} outline`,
        actions: [kf('drawEnd', [{ time: 0, value: 0 }, { time: 1, value: 0.5 }])],
        reply: `Half of the ${t} outline draws.`,
      };
    case 'drawLate': {
      if (layer.type !== 'shape') return null;
      const from = pick([0.5, 1, 1.5]);
      const len = pick([1, 2]);
      if (from + len > d) return null;
      return {
        request: `Start drawing the ${t} outline at ${from} seconds and take ${len} seconds`,
        actions: [kf('drawEnd', [{ time: from, value: 0 }, { time: from + len, value: 1 }])],
        reply: `The ${t} draws from ${from}s.`,
      };
    }
    default: {
      const to = pick([1.5, 2, 3]);
      return {
        request: `Make the ${t} grow to ${to}x and back${chance(0.5) ? ' again and again' : ''}`,
        actions: [kf('scale', [{ time: 0, value: 1 }, { time: 1, value: to }, { time: 2, value: 1 }], 'loop')],
        reply: `The ${t} grows and shrinks.`,
      };
    }
  }
};

/** Line drawing presets on shapes and icons. */
const DRAW_WORDS: [string, string][] = [
  ['draw itself', 'drawOn'],
  ['draw on', 'drawOn'],
  ['look hand drawn', 'drawOn'],
  ['sketch itself', 'drawOn'],
  ['erase itself at the end', 'drawOff'],
  ['draw off', 'drawOff'],
  ['draw on and then erase', 'drawOnOff'],
  ['trace its outline', 'trace'],
  ['have a line running around it', 'trace'],
];
const drawExisting: Gen = (s) => {
  const l = plainLayers(s).filter((x) => x.type === 'shape');
  if (!l.length) return null;
  const layer = pick(l);
  const [words, effect] = pick(DRAW_WORDS);
  return {
    request: `${pick(['Make', 'Let'])} the ${layer.name} ${words}`,
    actions: [{ action: 'animate', target: layer.name, effect: effect as 'drawOn' }],
    reply: `The ${layer.name} will ${words}.`,
  };
};

/** "Draw a tree in the center with no fill, only strokes. Then animate the stroke": wording from src/ai/vocabulary.ts. */
const OBJECT_NAMES = ['tree', 'house', 'cat', 'dog', 'flower', 'bird', 'fish', 'car', 'bicycle', 'apple', 'cup', 'book', 'key', 'umbrella', 'mountain', 'boat'];
const STROKE_WORDS = (EFFECT_VOCAB.drawOn.say ?? []).filter((w) => /^(animate|draw the|draw its)/.test(w));
const createOutlined: Gen = (s) => {
  const icon = pick(OBJECT_NAMES);
  const name = cap(icon);
  if (s.doc.layers.some((l) => l.name === name)) return null;
  const color = chance(0.4) ? pick(COLORS) : null;
  const [posText, pos] = pick(POSITIONS);
  const outline = chance(0.8);
  const create: AiAction = { action: 'create_icon', icon, ...(color ? { color } : {}), at: pos as 'center', name, ...(outline ? { outline: true } : {}) };
  const thing = `${color ? `${color} ` : ''}${icon}`;
  const an = /^[aeiou]/.test(thing) ? 'an' : 'a';
  const intro = `${pick(['Draw', 'draw', 'Add', 'Create', 'Make', 'I want'])} ${an} ${thing} ${posText}${outline ? `${pick([' with', ',', ''])} ${pick(OUTLINE_PHRASES)}` : ''}`;
  if (chance(0.3)) return { request: intro, actions: [create], reply: `Added ${an} ${thing}${outline ? ' outline' : ''}.` };
  return {
    request: `${intro}${pick(['. Then ', ', then ', ' and '])}${pick(STROKE_WORDS)}`,
    actions: [create, { action: 'animate', target: name, effect: 'drawOn' }],
    reply: `Added ${an} ${thing} that draws itself.`,
  };
};

const ICON_NAMES = ['rocket', 'heart', 'bell', 'star', 'house', 'camera', 'music', 'cloud', 'sun', 'moon', 'gift', 'car', 'plane', 'phone', 'mail', 'lock', 'check', 'shopping cart', 'coffee', 'trophy', 'leaf', 'fire', 'bolt', 'globe', 'user', 'calendar', 'clock', 'map pin'];
/** Icons from the icon library, with presets / line drawing / custom motion. */
const createIcon: Gen = (s) => {
  const icon = pick(ICON_NAMES);
  const name = cap(icon);
  if (s.doc.layers.some((l) => l.name === name)) return null;
  const color = chance(0.6) ? pick(COLORS) : null;
  const [posText, pos] = pick(POSITIONS);
  const [sizeText, size] = chance(0.3) ? pick(SIZES.filter((x) => x[0])) : ['', ''];
  const create: AiAction = { action: 'create_icon', icon, ...(color ? { color } : {}), ...(size ? { size: size as 'small' } : {}), at: pos as 'center', name };
  const intro = `${pick(['Add', 'Put', 'Insert', 'add'])} a ${sizeText ? `${sizeText} ` : ''}${color ? `${color} ` : ''}${icon} icon ${posText}`;
  const extra = pick(['none', 'draw', 'preset', 'drawPreset', 'arc']);
  if (extra === 'none') return { request: intro, actions: [create], reply: `Added a ${icon} icon.` };
  if (extra === 'draw') {
    const [words, effect] = pick(DRAW_WORDS.slice(0, 4));
    return { request: `${intro} that will ${words}`, actions: [create, { action: 'animate', target: name, effect: effect as 'drawOn' }], reply: `Added a ${icon} icon that will ${words}.` };
  }
  if (extra === 'preset') {
    const e = pick(EFFECTS);
    return { request: `${intro} and make it ${e[0]}`, actions: [create, { action: 'animate', target: name, effect: e[1] as 'spin' }], reply: `Added a ${icon} icon that will ${e[0]}.` };
  }
  if (extra === 'drawPreset') {
    const e = pick(EFFECTS.filter((x) => !x[0].includes(' ')));
    return {
      request: `${intro} that draws itself and then ${e[0]}s`,
      actions: [create, { action: 'animate', target: name, effect: 'drawOn' }, { action: 'animate', target: name, effect: e[1] as 'spin' }],
      reply: `Added a ${icon} icon that draws itself.`,
    };
  }
  return {
    request: `${intro} that jumps in an arc to the right`,
    actions: [{ ...create, at: 'left' }, { action: 'move', target: name, from: 'left', via: ['top'], to: 'right', start: 0, end: s.doc.duration }],
    reply: `Added a ${icon} icon that jumps in an arc.`,
  };
};

/** Priority rule, part 3: what the editor can't do is declined in the reply (and the rest is still done). */
const CANT: [string, string][] = [
  ['add background music', "I can't add sound; the editor only makes silent animations."],
  ['make it 3D', "I can't make things 3D."],
  ['add a blur filter', "I can't add blur or other filters."],
  ['export it as a PDF', "I can't export PDFs; use Export for GIF, MP4 or MOV."],
  ['make it explode into particles', "I can't do particle effects."],
  ['add a video clip', "I can't add video clips."],
  ['upload it to YouTube', "I can't upload anything; everything stays in your browser."],
  ['add a drop shadow to the shape', "I can't add shadows to shapes."],
];
const refusal: Gen = (s) => {
  const [ask, reply] = pick(CANT);
  const l = plainLayers(s);
  if (l.length && chance(0.5)) {
    const layer = pick(l);
    const e = pick(EFFECTS);
    return {
      request: `Make the ${layer.name} ${e[0]} and ${ask}`,
      actions: [{ action: 'animate', target: layer.name, effect: e[1] as 'spin' }],
      reply: `The ${layer.name} will ${e[0]}. ${reply}`,
    };
  }
  return { request: cap(ask), actions: [], reply };
};

/** Create something and give it a custom motion in one request. */
const createWithMotion: Gen = (s) => {
  const [word, shape] = pick(SHAPES.filter((x) => x[1] !== 'line'));
  const color = pick(COLORS);
  const name = cap(word);
  if (s.doc.layers.some((l) => l.name === name)) return null;
  const create: AiAction = { action: 'create_shape', shape: shape as 'rect', color, size: 'small', at: 'left', name };
  if (chance(0.5))
    return {
      request: `Add a small ${color} ${word} that ${pick(['jumps in an arc', 'flies in a curve'])} from left to right`,
      actions: [create, { action: 'move', target: name, from: 'left', via: ['top'], to: 'right', start: 0, end: s.doc.duration }],
      reply: `Added a ${color} ${word} that arcs across.`,
    };
  return {
    request: `Add a small ${color} ${word} on the left that swings back and forth`,
    actions: [create, { action: 'animate', target: name, effect: 'wiggle' }],
    reply: `Added a swinging ${color} ${word}.`,
  };
};

const updateExisting: Gen = (s) => {
  const l = s.doc.layers.filter((x) => !x.groupId);
  if (!l.length) return null;
  const layer = pick(l);
  if (chance(0.5)) {
    const color = pick(COLORS);
    return { request: `${pick(['Make', 'Change', 'Turn'])} the ${layer.name} ${color}`, actions: [{ action: 'update', target: layer.name, color }], reply: `The ${layer.name} is ${color} now.` };
  }
  const [posText, pos] = pick(POSITIONS);
  return { request: `Move the ${layer.name} ${posText}`.replace('Move the', pick(['Move the', 'Put the', 'Place the'])), actions: [{ action: 'update', target: layer.name, at: pos as 'center' }], reply: 'Moved.' };
};

const deleteExisting: Gen = (s) => {
  const l = s.doc.layers.filter((x) => !x.groupId);
  if (!l.length) return null;
  const layer = pick(l);
  return { request: `${pick(['Delete', 'Remove', 'Get rid of'])} the ${layer.name}`, actions: [{ action: 'delete', target: layer.name }], reply: `Removed the ${layer.name}.` };
};

const canvas: Gen = () => {
  if (chance(0.5)) {
    const color = pick(COLORS);
    return { request: `Make the background ${color}`, actions: [{ action: 'canvas', background: color }], reply: `Background is ${color}.` };
  }
  const d = pick([2, 4, 5, 6, 8, 10]);
  return { request: `Make the animation ${d} seconds long`, actions: [{ action: 'canvas', duration: d }], reply: `Duration is ${d}s.` };
};

const combo: Gen = (s) => {
  const a = createShape(s);
  const b = pick([canvas, createText, createShape])(s);
  if (!a || !b) return null;
  if (b.actions.some((x) => 'name' in x && a.actions.some((y) => 'name' in y && y.name === x.name))) return null;
  return { request: `${a.request}, then ${b.request.charAt(0).toLowerCase()}${b.request.slice(1)}`, actions: [...a.actions, ...b.actions], reply: 'Done.' };
};

const GENERATORS: [Gen, number][] = [
  [createShape, 5],
  [createText, 2],
  [animateExisting, 3],
  [moveExisting, 2],
  [svgParts, 3],
  [pulseKeyframes, 2],
  [customPath, 3],
  [presetFirst, 3],
  [customKeyframes, 3],
  [createWithMotion, 2],
  [drawExisting, 2],
  [createIcon, 3],
  [createOutlined, 1],
  [refusal, 2],
  [updateExisting, 2],
  [deleteExisting, 1],
  [canvas, 1],
  [combo, 2],
];
const TOTAL_WEIGHT = GENERATORS.reduce((a, [, w]) => a + w, 0);

function pickGen(): Gen {
  let r = rnd() * TOTAL_WEIGHT;
  for (const [g, w] of GENERATORS) if ((r -= w) < 0) return g;
  return GENERATORS[0][0];
}

export interface ChatExample {
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
}

/** One validated example, or null if the random draw didn't produce a clean one. */
export function makeExample(): ChatExample | null {
  const scene = randomScene();
  const sample = pickGen()(scene);
  if (!sample) return null;
  // Only a refusal ("I can't add sound") may come without actions.
  if (!sample.actions.length && !/can't/.test(sample.reply)) return null;
  const answer = JSON.stringify({ reply: sample.reply || pick(REPLIES), actions: sample.actions });
  // Round-trip through the app: must parse without warnings and apply without errors.
  const parsed = parsePlan(answer);
  if (parsed.warnings.length || parsed.plan.actions.length !== sample.actions.length) return null;
  // Icons come from the icon library in the app; any outline drawing stands in for them here.
  const icons = Object.fromEntries(sample.actions.flatMap((a) => (a.action === 'create_icon' ? [[iconKey(a.icon), STUB_ICON]] : [])));
  const result = executePlan(scene.doc, parsed.plan.actions, scene.selected, { icons });
  if (result.errors.length || (sample.actions.length && !result.log.length)) return null;
  const context = contextToText(buildContext(scene.doc, scene.selected));
  return {
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userTurn(context, sample.request) },
      { role: 'assistant', content: answer },
    ],
  };
}

export function generate(count: number, startSeed = 42): { examples: ChatExample[]; rejected: number } {
  setSeed(startSeed);
  const examples: ChatExample[] = [];
  const seen = new Set<string>();
  let rejected = 0;
  while (examples.length < count && rejected < count * 20) {
    const ex = makeExample();
    const key = ex ? ex.messages[1].content : '';
    if (!ex || seen.has(key)) {
      rejected++;
      continue;
    }
    seen.add(key);
    examples.push(ex);
  }
  return { examples, rejected };
}
