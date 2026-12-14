import { describe, expect, it } from 'vitest';
import { createDocument, createShapeLayer } from '../engine/factory';
import { groupLayers } from '../engine/groups';
import { resolveLayer } from '../engine/keyframes';
import type { GifDocument, ShapeLayer } from '../types/document';
import { buildContext, contextToText, geometryTags, pathFillRatio } from './context';
import { executePlan, resolvePosition, resolveTarget } from './execute';
import { extractJson, parsePlan, repairJson } from './parse';
import { buildMessages, FEW_SHOTS, SYSTEM_PROMPT } from './prompt';
import { choosePlan, dropUnaskedKeyframes, rulePlan } from './rules';
import { applyModelOutput } from './pipeline';
import { ActionSchema, EffectSchema, normalizeActionShape } from './schema';
import { iconKey } from './execute';
import { layerAABB, unionRects } from '../engine/geometry';
import { fixTypos, maskQuotes } from './text';

/** A circle as a path (4 cubic arcs) inside a w × h box. */
const circlePath = (w: number, h: number) => {
  const k = 0.5523;
  const rx = w / 2;
  const ry = h / 2;
  return `M${w} ${ry}C${w} ${ry + ry * k} ${rx + rx * k} ${h} ${rx} ${h}C${rx - rx * k} ${h} 0 ${ry + ry * k} 0 ${ry}C0 ${ry - ry * k} ${rx - rx * k} 0 ${rx} 0C${rx + rx * k} 0 ${w} ${ry - ry * k} ${w} ${ry}Z`;
};

function carDoc(): GifDocument {
  let doc = createDocument(800, 400);
  const body = createShapeLayer(doc, 'path', { name: 'body', x: 200, y: 120, width: 400, height: 140, pathData: 'M0 0L400 0L400 140L0 140Z' });
  const w1 = createShapeLayer(doc, 'path', { name: 'path 2', x: 250, y: 220, width: 80, height: 80, pathData: circlePath(80, 80), fill: '#111827' });
  const w2 = createShapeLayer(doc, 'path', { name: 'path 3', x: 470, y: 220, width: 80, height: 80, pathData: circlePath(80, 80), fill: '#111827' });
  doc = { ...doc, layers: [body, w1, w2] };
  return groupLayers(doc, [body.id, w1.id, w2.id], 'car').doc;
}

describe('parse', () => {
  it('extracts JSON from chatter and code fences', () => {
    expect(extractJson('Sure! ```json\n{"a":[1,{"b":"}"}]}\n``` hope that helps')).toBe('{"a":[1,{"b":"}"}]}');
    expect(extractJson('no json here')).toBeNull();
  });

  it('closes truncated output', () => {
    const r = parsePlan('{"reply":"ok","actions":[{"action":"delete","target":"Star"}');
    expect(r.plan.actions).toEqual([{ action: 'delete', target: 'Star' }]);
  });

  it('repairs single quotes, unquoted keys, trailing commas and Python literals', () => {
    expect(JSON.parse(repairJson("{reply: 'it\\'s fine', ok: True, list: [1,2,],}"))).toEqual({ reply: "it's fine", ok: true, list: [1, 2] });
  });

  it('normalises synonyms and keeps the valid actions only', () => {
    const r = parsePlan(
      JSON.stringify({
        reply: 'Done',
        actions: [
          { type: 'add_shape', shape: 'Square', fill: 'gold', position: 'Top Left', size: '80' },
          { action: 'animate', layer: 'Square', animation: 'rotate' },
          { action: 'teleport', target: 'x' },
          { action: 'keyframes', target: 'Square', property: 'colour', keyframes: [{ t: 0, v: 'red' }] },
        ],
      }),
    );
    expect(r.plan.actions).toEqual([
      { action: 'create_shape', shape: 'rect', color: 'gold', at: 'top-left', size: 80 },
      { action: 'animate', target: 'Square', effect: 'spin' },
      { action: 'keyframes', target: 'Square', property: 'color', frames: [{ time: 0, value: 'red' }] },
    ]);
    expect(r.warnings).toHaveLength(1);
  });

  it('accepts a bare array of actions', () => {
    expect(parsePlan('[{"action":"canvas","duration":"5"}]').plan.actions).toEqual([{ action: 'canvas', duration: 5 }]);
  });

  it('few-shot answers are valid under the schema', () => {
    for (const s of FEW_SHOTS) {
      const r = parsePlan(s.answer);
      expect(r.warnings).toEqual([]);
      expect(r.plan.actions.length).toBeGreaterThan(0);
    }
  });
});

describe('prompt', () => {
  it('builds system + few-shots + request', () => {
    const msgs = buildMessages('canvas 1x1', 'hi');
    expect(msgs[0]).toEqual({ role: 'system', content: SYSTEM_PROMPT });
    expect(msgs).toHaveLength(2 + FEW_SHOTS.length * 2);
    expect(msgs.at(-1)!.content).toContain('Request: hi');
    expect(buildMessages('c', 'hi', [], 0)).toHaveLength(2);
  });
});

describe('context', () => {
  it('fill ratio tells circles from rectangles', () => {
    expect(pathFillRatio(circlePath(80, 80))).toBeCloseTo(Math.PI / 4, 1);
    expect(pathFillRatio('M0 0L10 0L10 10L0 10Z')).toBeCloseTo(1, 5);
  });

  it('tags round parts at the bottom of a group as wheels', () => {
    const doc = carDoc();
    const box = { x: 200, y: 120, width: 400, height: 180 };
    expect(geometryTags(doc.layers[1], box)).toEqual(expect.arrayContaining(['round', 'bottom', 'left', 'wheel']));
    expect(geometryTags(doc.layers[0], box)).not.toContain('wheel');
  });

  it('summarises the canvas compactly', () => {
    const doc = carDoc();
    const ctx = buildContext(doc, [doc.layers[0].id]);
    expect(ctx.selected).toEqual(['body']);
    expect(ctx.groups).toEqual([{ name: 'car', parts: ['body', 'path 2', 'path 3'] }]);
    const text = contextToText(ctx);
    expect(text).toContain('canvas 800x400');
    expect(text).toMatch(/"path 2" svg-path .*tags=.*wheel/);
  });
});

describe('execute', () => {
  it('resolves targets by name, group, tag and selection', () => {
    const doc = carDoc();
    expect(resolveTarget(doc, 'body', [], []).map((l) => l.name)).toEqual(['body']);
    expect(resolveTarget(doc, 'car', [], [])).toHaveLength(3);
    expect(resolveTarget(doc, 'car wheels', [], []).map((l) => l.name)).toEqual(['path 2', 'path 3']);
    expect(resolveTarget(doc, 'the wheels', [], [])).toHaveLength(2);
    expect(resolveTarget(doc, 'selected', [doc.layers[2].id], []).map((l) => l.name)).toEqual(['path 3']);
    expect(resolveTarget(doc, 'banana', [], [])).toEqual([]);
  });

  it('creates and animates a star (one undoable document change)', () => {
    const doc = createDocument(500, 500);
    const plan = parsePlan(FEW_SHOTS[0].answer).plan;
    const r = executePlan(doc, plan.actions);
    expect(r.errors).toEqual([]);
    const star = r.doc.layers[0] as ShapeLayer;
    expect(star).toMatchObject({ shape: 'star', fill: '#ffff00', name: 'Star' });
    expect(star.x + star.width / 2).toBe(250);
    expect(star.animation.preset).toBe('spin');
    expect(star.keyframes.scale?.map((k) => k.value)).toEqual([1, 1.2, 1, 1.2, 1]);
    expect(r.touched).toEqual([star.id]);
    expect(doc.layers).toHaveLength(0); // input untouched
  });

  it('spins the wheels and drives the car across, keeping part offsets', () => {
    const doc = { ...carDoc(), duration: 4 };
    const r = executePlan(doc, parsePlan(FEW_SHOTS[1].answer).plan.actions);
    expect(r.errors).toEqual([]);
    const [body, w1, w2] = r.doc.layers;
    expect(w1.animation.preset).toBe('spin');
    expect(w2.animation.preset).toBe('spin');
    expect(body.animation.preset).toBe('none');
    for (const l of r.doc.layers) expect(l.keyframes.x?.length).toBe(2);
    // Same distance between the wheels at start and end.
    const at = (t: number) => r.doc.layers.map((l) => resolveLayer(l, t).x);
    const [b0, a0, c0] = at(0);
    const [b1, a1, c1] = at(4);
    expect(c0 - a0).toBe(c1 - a1);
    expect(a0 - b0).toBe(a1 - b1);
    expect(b0 + 400).toBeLessThan(0); // starts off-screen left
    expect(b1).toBeGreaterThan(800); // ends off-screen right
  });

  it('keyframes use centre coordinates and absolute times', () => {
    let doc = createDocument(400, 400);
    const sq = { ...createShapeLayer(doc, 'rect', { name: 'Box', width: 100, height: 100 }), startTime: 1, endTime: 3 };
    doc = { ...doc, layers: [sq] };
    const r = executePlan(doc, [ActionSchema.parse({ action: 'keyframes', target: 'Box', property: 'x', frames: [{ time: 1, value: 200 }, { time: 2, value: 300 }] })]);
    expect(r.doc.layers[0].keyframes.x?.map((k) => [k.time, k.value])).toEqual([
      [0, 150],
      [1, 250],
    ]);
  });

  it('reports unknown targets without dropping the rest', () => {
    const r = executePlan(createDocument(), [ActionSchema.parse({ action: 'delete', target: 'ghost' }), ActionSchema.parse({ action: 'canvas', background: 'navy' })]);
    expect(r.errors[0]).toMatch(/ghost/);
    expect(r.doc.background).toMatchObject({ type: 'color', color: '#000080' });
  });

  it('position words map to centre points', () => {
    expect(resolvePosition('top-left', { width: 1000, height: 500 }, 10, 10)).toEqual({ x: 180, y: 90 });
    expect(resolvePosition('offscreen-left', { width: 1000, height: 500 }, 100, 10).x).toBe(-60);
  });
});

describe('rules fallback', () => {
  it('handles a create + effects request', () => {
    const doc = createDocument(500, 500);
    const actions = rulePlan('Add a yellow star in the center and make it spin and pulse', doc, []);
    expect(actions[0]).toMatchObject({ action: 'create_shape', shape: 'star', color: 'yellow', at: 'center' });
    expect(actions.map((a) => a.action)).toEqual(['create_shape', 'animate', 'keyframes']);
    const r = executePlan(doc, actions);
    expect(r.doc.layers[0].animation.preset).toBe('spin');
    expect(r.doc.layers[0].keyframes.scale).toBeDefined();
  });

  it('spins wheels and moves the car', () => {
    const doc = carDoc();
    const actions = rulePlan('Rotate the wheels of my uploaded SVG car and move it from left to right', doc, []);
    const r = executePlan(doc, actions);
    expect(r.errors).toEqual([]);
    expect(r.doc.layers.filter((l) => l.animation.preset === 'spin').map((l) => l.name)).toEqual(['path 2', 'path 3']);
    expect(r.doc.layers.every((l) => l.keyframes.x?.length === 2)).toBe(true);
  });

  it('is used when the model returns nothing or skips something the request adds', () => {
    const doc = createDocument();
    const model = [ActionSchema.parse({ action: 'canvas', duration: 2 })];
    expect(choosePlan(model, 'make the canvas 2 seconds long', doc, []).source).toBe('model');
    expect(choosePlan(model, 'add a star', doc, []).source).toBe('rules');
    expect(choosePlan([], 'add a red circle at the top', doc, []).source).toBe('rules');
    expect(choosePlan([], 'hello there', doc, []).source).toBe('none');
  });
});

describe('model mistakes seen with SmolLM2', () => {
  it('drops a placeholder value instead of the whole action', () => {
    const r = parsePlan('{"reply":"ok","actions":[{"action":"create_shape","shape":"star","color":"yellow","size":"medium","at":P,"name":"Star"},{"action":"animate","target":"Star","effect":"spin"}]}');
    expect(r.plan.actions).toEqual([
      { action: 'create_shape', shape: 'star', color: 'yellow', size: 'medium', name: 'Star' },
      { action: 'animate', target: 'Star', effect: 'spin' },
    ]);
    expect(r.warnings[0]).toMatch(/"at"/);
  });

  it('does not touch colons inside strings while repairing', () => {
    expect(JSON.parse(repairJson('{"reply":"note: done, ok", a: 1,}'))).toEqual({ reply: 'note: done, ok', a: 1 });
  });

  it('swaps an effect the user did not ask for', () => {
    const plan = [ActionSchema.parse({ action: 'create_shape', shape: 'circle', name: 'Ball', at: 'top-left' }), ActionSchema.parse({ action: 'animate', target: 'Ball', effect: 'spin' })];
    const out = choosePlan(plan, 'add a small blue circle at the top left that bounces', createDocument(), []);
    expect(out.actions[1]).toEqual({ action: 'animate', target: 'Ball', effect: 'bounce' });
    const anim = plan.slice(1);
    expect(choosePlan(anim, 'make the ball spin', createDocument(), []).actions).toEqual(anim);
  });

  it('keeps the requested position, colour and count when the model copies an example', () => {
    // Real SmolLM2 output for 'add "70% Off" at the center and make it wigle'.
    const copied = [ActionSchema.parse({ action: 'create_text', text: '70% Off', color: 'blue', size: 'large', at: 'bottom', name: '70% Off!' })];
    expect(choosePlan(copied, 'add "70% Off" at the center and make it wigle', createDocument(), []).actions).toEqual([
      { action: 'create_text', text: '70% Off', color: 'blue', size: 'large', at: 'center', name: '70% Off!' },
      { action: 'animate', target: '70% Off!', effect: 'wiggle' },
    ]);
    const extra = [ActionSchema.parse({ action: 'create_shape', shape: 'circle', at: 'center', name: 'Bounce!' }), ...copied];
    expect(choosePlan(extra, 'add "70% Off" at the center and make it wigle', createDocument(), []).source).toBe('rules');
    const three = [1, 2, 3].map((i) => ActionSchema.parse({ action: 'create_shape', shape: 'star', name: `Star ${i}` }));
    expect(choosePlan(three, 'add three stars', createDocument(), []).actions).toHaveLength(3);
    const red = [ActionSchema.parse({ action: 'create_shape', shape: 'circle', color: 'blue', at: 'top', name: 'Ball' })];
    expect(choosePlan(red, 'add a red square at the top left', createDocument(), []).actions[0]).toMatchObject({ shape: 'rect', color: 'red', at: 'top-left' });
  });
});

describe('rambling output', () => {
  it('collects separate action objects after the reply and drops repeats', () => {
    const text = '{"reply":"Added it."}\n{"action":"create_shape","shape":"circle","at":"top-left","name":"Blue"}\n{"action":"animate","target":"Blue","effect":"bounce"}\n{"action":"create_shape","shape":"circle","at":"top-left","name":"Blue"}';
    const r = parsePlan(text);
    expect(r.plan.reply).toBe('Added it.');
    expect(r.plan.actions.map((a) => a.action)).toEqual(['create_shape', 'animate']);
  });
});

describe('text requests', () => {
  const center = (doc: GifDocument, i: number) => ({ x: doc.layers[i].x + doc.layers[i].width / 2, y: doc.layers[i].y + doc.layers[i].height / 2 });

  it('fixes misspelt effect words but not real words or quoted text', () => {
    expect(fixTypos('add "70% Off" at the center and make it wigle')).toBe('add "70% Off" at the center and make it wiggle');
    expect(fixTypos('make it bounse and pluse')).toBe('make it bounce and pulse');
    expect(fixTypos('add a shape that will rotat')).toBe('add a shape that will rotate');
    expect(fixTypos('add "Wigle Wobel"')).toBe('add "Wigle Wobel"');
    expect(fixTypos("it's a flat blind")).toBe("it's a flat blind");
  });

  it('masks quoted text so it cannot split clauses or add effects', () => {
    expect(maskQuotes('add "Spin to Win!" and \'Sale\', it\'s fine')).toEqual({ masked: 'add "#q0" and "#q1", it\'s fine', quotes: ['Spin to Win!', 'Sale'] });
  });

  it('rules add quoted text at the center and wiggle it (typo included)', () => {
    const doc = createDocument(500, 500);
    const actions = rulePlan('add "70% Off" at the center and make it wigle', doc, []);
    expect(actions).toEqual([
      { action: 'create_text', text: '70% Off', name: '70% Off', at: 'center' },
      { action: 'animate', target: '70% Off', effect: 'wiggle' },
    ]);
    const r = executePlan(doc, actions);
    expect(r.errors).toEqual([]);
    expect(r.doc.layers[0]).toMatchObject({ type: 'text', text: '70% Off', animation: { preset: 'wiggle' } });
    expect(center(r.doc, 0).x).toBeCloseTo(250, 0);
  });

  it('rules read curly quotes, single quotes and unquoted "the text …"', () => {
    const doc = createDocument(500, 500);
    expect(rulePlan('Put “Spin to Win!” at the top in red', doc, [])).toEqual([{ action: 'create_text', text: 'Spin to Win!', name: 'Spin to Win!', color: 'red', at: 'top' }]);
    expect(rulePlan("write 'New!' at the bottom and make it pulse", doc, []).map((a) => a.action)).toEqual(['create_text', 'animate']);
    expect(rulePlan('add the text Big Sale at the top', doc, [])[0]).toMatchObject({ action: 'create_text', text: 'Big Sale', at: 'top' });
  });

  it('rules edit an existing text layer named in quotes', () => {
    const doc = executePlan(createDocument(), [ActionSchema.parse({ action: 'create_text', text: 'Sale' })]).doc;
    expect(rulePlan('make "Sale" red', doc, [])).toEqual([{ action: 'update', target: 'Sale', color: 'red' }]);
  });

  it('uses the rules when the model turns quoted text into a shape', () => {
    const model = [ActionSchema.parse({ action: 'create_shape', shape: 'rect', name: 'Off' }), ActionSchema.parse({ action: 'animate', target: 'Off', effect: 'spin' })];
    const out = choosePlan(model, 'add "70% Off" at the center and make it wigle', createDocument(), []);
    expect(out.source).toBe('rules');
    expect(out.actions[0]).toMatchObject({ action: 'create_text', text: '70% Off' });
  });

  it('restores the exact text and a forgotten effect in the model plan', () => {
    const model = [ActionSchema.parse({ action: 'create_text', text: '70 Off', at: 'center' })];
    const out = choosePlan(model, 'add "70% Off" at the center and make it wigle', createDocument(), []);
    expect(out.source).toBe('model');
    expect(out.actions).toEqual([
      { action: 'create_text', text: '70% Off', name: '70 Off', at: 'center' },
      { action: 'animate', target: '70 Off', effect: 'wiggle' },
    ]);
    const r = executePlan(createDocument(), out.actions);
    expect(r.errors).toEqual([]);
    expect(r.doc.layers[0]).toMatchObject({ text: '70% Off', animation: { preset: 'wiggle' } });
  });

  it('accepts size words for text', () => {
    const doc = createDocument(500, 500);
    const r = executePlan(doc, [ActionSchema.parse({ action: 'create_text', text: 'Big', size: 'large' })]);
    expect(r.doc.layers[0]).toMatchObject({ fontSize: 80 });
  });
});

describe('icons, line drawing and the animation priority', () => {
  const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" color="currentColor"><g fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20L12 4L20 20Z"/><circle cx="12" cy="15" r="2"/></g></svg>';
  const icons = { bell: ICON, rocket: ICON };

  it('normalises icon actions, draw effects, swing and draw keyframes', () => {
    expect(ActionSchema.parse(normalizeActionShape({ action: 'add_icon', name: 'rocket' }))).toEqual({ action: 'create_icon', icon: 'rocket', name: 'rocket' });
    expect(EffectSchema.parse('draw')).toBe('drawOn');
    expect(EffectSchema.parse('erase')).toBe('drawOff');
    expect(EffectSchema.parse('swing')).toBe('wiggle');
    expect(ActionSchema.parse({ action: 'keyframes', target: 'A', property: 'draw', frames: [{ time: 0, value: 0 }] })).toMatchObject({ property: 'drawEnd' });
    expect(iconKey('Shopping Cart icon')).toBe('shopping-cart');
  });

  it('creates an icon as a named group at the requested place and colour', () => {
    const doc = createDocument(600, 400);
    const r = executePlan(doc, [ActionSchema.parse({ action: 'create_icon', icon: 'bell', color: 'red', at: 'left', name: 'Bell' })], [], { icons });
    expect(r.errors).toEqual([]);
    expect(r.doc.layers).toHaveLength(2);
    expect(r.doc.groups.map((g) => g.name)).toEqual(['Bell']);
    expect(r.doc.layers.every((l) => l.type === 'shape' && l.stroke === '#ff0000' && l.strokeEnabled)).toBe(true);
    const box = unionRects(r.doc.layers.map((l) => layerAABB(l)))!;
    expect(box.x + box.width / 2).toBeCloseTo(600 * 0.18, -1);
    expect(executePlan(doc, [ActionSchema.parse({ action: 'create_icon', icon: 'unicorn' })], [], { icons }).errors[0]).toMatch(/No icon found/);
  });

  it('draws icons on part by part, and keyframed drawing gives filled shapes an outline', () => {
    const doc = createDocument(600, 400);
    const r = executePlan(doc, [ActionSchema.parse({ action: 'create_icon', icon: 'bell', name: 'Bell' }), ActionSchema.parse({ action: 'animate', target: 'Bell', effect: 'drawOn' })], [], { icons });
    expect(r.errors).toEqual([]);
    const starts = r.doc.layers.map((l) => (l.keyframes.drawEnd ?? [])[0]?.time);
    expect(starts).toEqual([0, 0.1]);
    expect(r.doc.layers.every((l) => l.animation.preset === 'none')).toBe(true);

    const box = executePlan(doc, [ActionSchema.parse({ action: 'create_shape', shape: 'rect', name: 'Box' }), ActionSchema.parse({ action: 'keyframes', target: 'Box', property: 'draw', frames: [{ time: 0, value: 0 }, { time: 2, value: 100 }] })]);
    expect(box.doc.layers[0]).toMatchObject({ strokeEnabled: true, drawFill: true });
    expect(box.doc.layers[0].keyframes.drawEnd?.map((k) => k.value)).toEqual([0, 1]);
    const text = executePlan(doc, [ActionSchema.parse({ action: 'create_text', text: 'Hi' }), ActionSchema.parse({ action: 'animate', target: 'Hi', effect: 'drawOn' })]);
    expect(text.errors[0]).toMatch(/Only shapes and icons/);
  });

  it('rules: icons, drawing words and swing as the wiggle preset', () => {
    const doc = createDocument(600, 400);
    expect(rulePlan('add a red rocket icon at the top that draws itself and swings', doc, [])).toEqual([
      { action: 'create_icon', icon: 'rocket', name: 'Rocket', color: 'red', at: 'top' },
      { action: 'animate', target: 'Rocket', effect: 'drawOn' },
      { action: 'animate', target: 'Rocket', effect: 'wiggle' },
    ]);
    expect(rulePlan('add an icon of a shopping cart', doc, [])[0]).toMatchObject({ action: 'create_icon', icon: 'shopping cart' });
    // "rocket" is not "rock".
    expect(rulePlan('add a rocket icon', doc, [])).toHaveLength(1);
  });

  it('adds requested effects the model forgot, and keeps the model plan when it created the same icon', () => {
    const model = [ActionSchema.parse({ action: 'create_icon', icon: 'bell', at: 'center', name: 'Bell' })];
    const out = choosePlan(model, 'add a bell icon on the left that draws itself and wiggles', createDocument(), []);
    expect(out.source).toBe('model');
    expect(out.actions).toEqual([
      { action: 'create_icon', icon: 'bell', at: 'left', name: 'Bell' },
      { action: 'animate', target: 'Bell', effect: 'drawOn' },
      { action: 'animate', target: 'Bell', effect: 'wiggle' },
    ]);
    const partial = [...model, ActionSchema.parse({ action: 'animate', target: 'Bell', effect: 'wiggle' })];
    expect(choosePlan(partial, 'add a bell icon that wiggles and draws itself', createDocument(), []).actions.map((a) => (a.action === 'animate' ? a.effect : a.action))).toEqual(['create_icon', 'wiggle', 'drawOn']);
  });

  it('every few-shot answer parses cleanly and applies without errors', () => {
    for (const s of FEW_SHOTS) {
      const p = parsePlan(s.answer);
      expect(p.warnings).toEqual([]);
      const doc = s.context.includes('"Title"') ? executePlan(createDocument(600, 300), [ActionSchema.parse({ action: 'create_text', text: 'Hello', name: 'Title' })]).doc : createDocument(600, 400);
      if (s.context.includes('"body"')) continue; // the car scene is covered above
      expect(executePlan(doc, p.plan.actions, [], { icons }).errors).toEqual([]);
    }
    expect(SYSTEM_PROMPT).toMatch(/If an effect matches the request/);
    expect(SYSTEM_PROMPT).toMatch(/create_icon/);
  });
});

describe('real-model mistakes (SmolLM2, 4 few-shots)', () => {
  it('drops keyframes copied from the examples that the request never asked for', () => {
    const copied = [
      ActionSchema.parse({ action: 'create_shape', shape: 'star', color: 'yellow', at: 'center', name: 'Star' }),
      ActionSchema.parse({ action: 'animate', target: 'Star', effect: 'spin' }),
      ActionSchema.parse({ action: 'keyframes', target: 'Star', property: 'scale', frames: [{ time: 0, value: 1 }, { time: 0.5, value: 1.5 }], repeat: 'loop' }),
    ];
    expect(choosePlan(copied, 'Add a yellow star in the center and make it spin', createDocument(), []).actions.map((a) => a.action)).toEqual(['create_shape', 'animate']);
    expect(dropUnaskedKeyframes(copied, 'make the star grow to 2x and back')).toHaveLength(3);
    expect(dropUnaskedKeyframes(copied, 'make the star pulse')).toHaveLength(3);
  });

  it('only shows the model reply as an explanation when it returned no actions on purpose', async () => {
    const doc = createDocument();
    const lied = await applyModelOutput('{"reply":"Added background music.","actions":[{"action":"create_audio","source":"x.mp3"}]}', 'add background music', doc, []);
    expect(lied).toMatchObject({ source: 'none', declined: false });
    const honest = await applyModelOutput(`{"reply":"I can't add sound.","actions":[]}`, 'add background music', doc, []);
    expect(honest).toMatchObject({ source: 'none', declined: true, reply: "I can't add sound." });
  });
});

describe('fine-tuned model quirks', () => {
  it('accepts top-level keys in any case ("Actions")', () => {
    const r = parsePlan('{"reply":"Added a rocket icon.","Actions":[{"action":"create_icon","icon":"rocket","at":"left","name":"Rocket"},{"action":"animate","target":"Rocket","effect":"drawOn"}]}');
    expect(r.plan.actions.map((a) => a.action)).toEqual(['create_icon', 'animate']);
    expect(r.warnings).toEqual([]);
  });
});

describe('general wording (vocabulary.ts)', () => {
  const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" color="currentColor"><path fill="currentColor" d="M12 2L20 20H4Z"/><path fill="currentColor" d="M11 20h2v3h-2z"/></svg>';
  const TREE = 'draw a tree at the center with no fill, only stokes. Then animate the stroke';

  it('reads "draw a tree … no fill, only stokes … animate the stroke" without the model', () => {
    const doc = createDocument(500, 500);
    expect(fixTypos(TREE)).toContain('only strokes');
    const { actions, source } = choosePlan([], TREE, doc, []);
    expect(source).toBe('rules');
    expect(actions).toEqual([
      { action: 'create_icon', icon: 'tree', name: 'Tree', at: 'center', outline: true },
      { action: 'animate', target: 'Tree', effect: 'drawOn' },
    ]);
    const r = executePlan(doc, actions, [], { icons: { tree: ICON } });
    expect(r.errors).toEqual([]);
    for (const l of r.doc.layers) {
      if (l.type !== 'shape') throw new Error('expected shapes');
      expect(l).toMatchObject({ fillEnabled: false, strokeEnabled: true, stroke: '#111827', drawFill: false });
      expect(l.keyframes.drawEnd?.length).toBe(2);
    }
  });

  it('understands other everyday phrasing', () => {
    const doc = createDocument(500, 500);
    const plan = (r: string) => rulePlan(r, doc, []);
    expect(plan('draw a house in the middle and make it sketch itself')).toEqual([
      { action: 'create_icon', icon: 'house', name: 'House', at: 'center' },
      { action: 'animate', target: 'House', effect: 'drawOn' },
    ]);
    expect(plan('add a hollow red circle at the top and make it spin')[0]).toMatchObject({ action: 'create_shape', shape: 'circle', color: 'red', at: 'top', outline: true });
    expect(plan('I want a heart in the center that beats').map((a) => (a.action === 'animate' ? a.effect : a.action))).toEqual(['create_shape', 'pulse']);
    expect(plan('draw a sun in the top right corner, rotate it anticlockwise')).toMatchObject([{ icon: 'sun', at: 'top-right' }, { effect: 'spinReverse' }]);
    expect(plan('make a star with just the outline and animate the outline')).toMatchObject([{ shape: 'star', outline: true }, { effect: 'drawOn' }]);
    expect(plan('add a circle and make it bob')[1]).toMatchObject({ effect: 'float' });
    // Effect / outline phrases never create a line, and things the editor can't add stay a refusal.
    expect(plan('draw a star and draw the lines').filter((a) => a.action === 'create_shape')).toHaveLength(1);
    expect(plan('add background music')).toEqual([]);
  });

  it('turns model answers with an unknown shape or fill:"none" into an outlined icon', () => {
    expect(ActionSchema.parse(normalizeActionShape({ action: 'create_shape', shape: 'tree', fill: 'none', stroke: 'green', at: 'center' }))).toEqual({ action: 'create_icon', icon: 'tree', color: 'green', at: 'center', outline: true });
    expect(ActionSchema.parse(normalizeActionShape({ action: 'update', target: 'Star', style: 'outline' }))).toEqual({ action: 'update', target: 'Star', outline: true });
    expect(ActionSchema.parse(normalizeActionShape({ action: 'create_shape', shape: 'circle', fill: 'red' }))).toEqual({ action: 'create_shape', shape: 'circle', color: 'red' });
    expect(EffectSchema.parse('stroke')).toBe('drawOn');
    expect(EffectSchema.parse('Spinning')).toBe('spin');
    expect(EffectSchema.parse('fade-in')).toBe('fadeIn');
  });

  it('update outline on / off keeps the colour readable', () => {
    let doc = createDocument(400, 400);
    doc = { ...doc, layers: [createShapeLayer(doc, 'star', { name: 'Star', fill: '#ff0000' })] };
    const off = executePlan(doc, [ActionSchema.parse({ action: 'update', target: 'Star', outline: true })]).doc;
    expect(off.layers[0]).toMatchObject({ fillEnabled: false, strokeEnabled: true, stroke: '#ff0000' });
    const on = executePlan(off, [ActionSchema.parse({ action: 'update', target: 'Star', outline: false, color: 'blue' })]).doc;
    expect(on.layers[0]).toMatchObject({ fillEnabled: true, fill: '#0000ff' });
  });
});
