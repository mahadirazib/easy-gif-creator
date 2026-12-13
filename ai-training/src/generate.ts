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
import { executePlan } from '../../src/ai/execute';
import { parsePlan } from '../../src/ai/parse';
import { SYSTEM_PROMPT, userTurn } from '../../src/ai/prompt';
import type { AiAction } from '../../src/ai/schema';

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

const createText: Gen = () => {
  const text = pick(['Hello', 'Big Sale', 'Welcome!', 'Coming soon', 'Thank you', 'Level up', 'Happy Birthday']);
  const color = pick(COLORS);
  const [posText, pos] = pick(POSITIONS);
  const effect = chance(0.6) ? pick(EFFECTS.filter((e) => /fade|slide|zoom|bounce|pulse/.test(e[1]))) : null;
  const request = `${pick(['Add', 'Write', 'Put'])} the text "${text}" in ${color} ${posText}${effect ? ` and ${effect[0]}` : ''}`;
  const actions: AiAction[] = [{ action: 'create_text', text, color, at: pos as 'center', name: text }];
  if (effect) actions.push({ action: 'animate', target: text, effect: effect[1] as 'spin' });
  return { request, actions, reply: `Added "${text}".` };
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
  if (!sample || !sample.actions.length) return null;
  const answer = JSON.stringify({ reply: sample.reply || pick(REPLIES), actions: sample.actions });
  // Round-trip through the app: must parse without warnings and apply without errors.
  const parsed = parsePlan(answer);
  if (parsed.warnings.length || parsed.plan.actions.length !== sample.actions.length) return null;
  const result = executePlan(scene.doc, parsed.plan.actions, scene.selected);
  if (result.errors.length || !result.log.length) return null;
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
