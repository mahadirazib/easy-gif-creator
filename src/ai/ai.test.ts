import { describe, expect, it } from 'vitest';
import { createDocument, createShapeLayer } from '../engine/factory';
import { groupLayers } from '../engine/groups';
import { resolveLayer } from '../engine/keyframes';
import type { GifDocument, ShapeLayer } from '../types/document';
import { buildContext, contextToText, geometryTags, pathFillRatio } from './context';
import { executePlan, resolvePosition, resolveTarget } from './execute';
import { extractJson, parsePlan, repairJson } from './parse';
import { buildMessages, FEW_SHOTS, SYSTEM_PROMPT } from './prompt';
import { choosePlan, rulePlan } from './rules';
import { ActionSchema } from './schema';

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

  it('is only used when the model returns nothing', () => {
    const doc = createDocument();
    const model = [ActionSchema.parse({ action: 'canvas', duration: 2 })];
    expect(choosePlan(model, 'add a star', doc, []).source).toBe('model');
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
    const plan = [ActionSchema.parse({ action: 'animate', target: 'Ball', effect: 'spin' })];
    const out = choosePlan(plan, 'add a small blue circle at the top left that bounces', createDocument(), []);
    expect(out.actions).toEqual([{ action: 'animate', target: 'Ball', effect: 'bounce' }]);
    expect(choosePlan(plan, 'make the ball spin', createDocument(), []).actions).toEqual(plan);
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
