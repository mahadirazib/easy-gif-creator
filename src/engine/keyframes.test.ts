import { beforeEach, describe, expect, it } from 'vitest';
import { evaluateTrack, fadeFactor, keyframeAt, mixColor, parseColor, resolveLayer, upsertKeyframe } from './keyframes';
import { createDocument, createShapeLayer, createTextLayer, defaultBackground } from './factory';
import { useEditor, layerBoxAt } from '../store/editorStore';
import { parseProject, serializeProject } from '../lib/project';
import type { Keyframe } from '../types/document';

const kf = (time: number, value: number | string, easing: Keyframe['easing'] = 'linear'): Keyframe => ({ id: `k${time}`, time, value, easing });

describe('colour helpers', () => {
  it('parses hex, short hex, rgb and rgba', () => {
    expect(parseColor('#ff0000')).toEqual([255, 0, 0, 1]);
    expect(parseColor('#0f0')).toEqual([0, 255, 0, 1]);
    expect(parseColor('rgb(1, 2, 3)')).toEqual([1, 2, 3, 1]);
    expect(parseColor('rgba(0,0,0,0.5)')).toEqual([0, 0, 0, 0.5]);
  });
  it('mixes colours', () => {
    expect(mixColor('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixColor('#ff0000', '#0000ff', 0)).toBe('#ff0000');
    expect(mixColor('#ff0000', '#0000ff', 1)).toBe('#0000ff');
  });
});

describe('evaluateTrack', () => {
  const track = [kf(0, 0), kf(1, 100, 'easeIn'), kf(2, 50, 'hold'), kf(3, 0)];
  it('holds the first/last value outside the keyed range', () => {
    expect(evaluateTrack(track, -1)).toBe(0);
    expect(evaluateTrack(track, 5)).toBe(0);
  });
  it('interpolates with the easing of the left keyframe', () => {
    expect(evaluateTrack(track, 0.5)).toBe(50); // linear
    // easeIn from 100 → 50 starts slowly, so at the midpoint it's still closer to 100.
    expect(evaluateTrack(track, 1.5)).toBeGreaterThan(75);
    expect(evaluateTrack(track, 1.5)).toBeLessThan(100);
  });
  it('hold keeps the value until the next keyframe', () => {
    expect(evaluateTrack(track, 2.9)).toBe(50);
    expect(evaluateTrack(track, 3)).toBe(0);
  });
  it('interpolates colours', () => {
    expect(evaluateTrack([kf(0, '#000000'), kf(2, '#ffffff')], 1)).toBe('#808080');
  });
});

describe('resolveLayer / fadeFactor', () => {
  const doc = createDocument(500, 500);
  it('applies keyframes relative to the layer start', () => {
    const l = { ...createShapeLayer(doc, 'rect'), startTime: 1, keyframes: { fill: [kf(0, '#ff0000'), kf(1, '#0000ff')], x: [kf(0, 0), kf(2, 200)] } };
    const r = resolveLayer(l, 1.5);
    expect(r.fill).toBe('#800080');
    expect(r.x).toBe(50);
    const plain = { ...l, keyframes: {} };
    expect(resolveLayer(plain, 1.5)).toBe(plain); // nothing animated → same object, no copy
  });
  it('fades in and out independently of presets', () => {
    const l = { startTime: 1, endTime: 3, fadeIn: 0.5, fadeOut: 1 };
    expect(fadeFactor(l, 1)).toBe(0);
    expect(fadeFactor(l, 1.25)).toBe(0.5);
    expect(fadeFactor(l, 1.75)).toBe(1);
    expect(fadeFactor(l, 2.5)).toBe(0.5);
    expect(fadeFactor({ ...l, fadeIn: 0, fadeOut: 0 }, 1)).toBe(1);
  });
});

describe('upsertKeyframe / keyframeAt', () => {
  it('updates a keyframe on the same frame and inserts sorted otherwise', () => {
    let t = upsertKeyframe(undefined, 1, 10, 10);
    t = upsertKeyframe(t, 0, 5, 10);
    t = upsertKeyframe(t, 1.02, 99, 10); // same frame at 10fps
    expect(t.map((k) => [k.time, k.value])).toEqual([
      [0, 5],
      [1, 99],
    ]);
    expect(keyframeAt(t, 0.96, 10)?.value).toBe(99);
    expect(keyframeAt(t, 0.5, 10)).toBeUndefined();
  });
});

describe('store keyframe behaviour', () => {
  const s = () => useEditor.getState();
  beforeEach(() => s().newDocument(500, 500, defaultBackground()));

  it('edits to an animated property write keyframes at the playhead', () => {
    const l = createShapeLayer(s().doc, 'circle', { fill: '#ff0000' });
    s().addLayer(l);
    s().setTime(0);
    s().addKeyframe(l.id, 'fill'); // start animating fill at 0s with the current red
    s().setTime(2);
    s().updateLayer(l.id, { fill: '#0000ff' });
    const layer = s().doc.layers[0];
    expect(layer.keyframes.fill!.map((k) => [k.time, k.value])).toEqual([
      [0, '#ff0000'],
      [2, '#0000ff'],
    ]);
    expect((layer as typeof l).fill).toBe('#ff0000'); // static value untouched
    expect(resolveLayer(layer, 1)).toMatchObject({ fill: '#800080' });
  });

  it('non-animated properties stay static', () => {
    const l = createShapeLayer(s().doc, 'rect');
    s().addLayer(l);
    s().setTime(1);
    s().updateLayer(l.id, { x: 10 });
    expect(s().doc.layers[0].x).toBe(10);
    expect(s().doc.layers[0].keyframes).toEqual({});
  });

  it('nudge and align move keyframed positions at the playhead', () => {
    const l = createShapeLayer(s().doc, 'rect', { x: 0, y: 0, width: 100, height: 100 });
    s().addLayer(l);
    s().addKeyframe(l.id, 'x', 0, 0);
    s().addKeyframe(l.id, 'x', 2, 300);
    s().setTime(2);
    s().nudge(5, 0);
    expect(s().doc.layers[0].keyframes.x!.at(-1)!.value).toBe(305);
    s().align('left');
    expect(s().doc.layers[0].keyframes.x!.at(-1)!.value).toBe(0);
    expect(s().doc.layers[0].keyframes.x![0].value).toBe(0);
  });

  it('removing the last keyframe keeps the current value as static', () => {
    const l = createShapeLayer(s().doc, 'rect');
    s().addLayer(l);
    s().setTime(1);
    const id = s().addKeyframe(l.id, 'rotation', 1, 45)!;
    s().removeKeyframe(l.id, 'rotation', id);
    expect(s().doc.layers[0].rotation).toBe(45);
    expect(s().doc.layers[0].keyframes.rotation).toBeUndefined();
  });

  it('clearTrack stops animating and keeps the value at the playhead', () => {
    const l = createShapeLayer(s().doc, 'rect');
    s().addLayer(l);
    s().addKeyframe(l.id, 'opacity', 0, 0);
    s().addKeyframe(l.id, 'opacity', 2, 1);
    s().setTime(1);
    s().clearTrack(l.id, 'opacity');
    expect(s().doc.layers[0].opacity).toBeCloseTo(0.5);
    expect(s().doc.layers[0].keyframes).toEqual({});
  });

  it('keyframe time edits keep the track sorted, and undo restores', () => {
    const l = createShapeLayer(s().doc, 'rect');
    s().addLayer(l);
    const a = s().addKeyframe(l.id, 'x', 0, 0)!;
    s().addKeyframe(l.id, 'x', 1, 100);
    s().updateKeyframe(l.id, 'x', a, { time: 2 });
    expect(s().doc.layers[0].keyframes.x!.map((k) => k.value)).toEqual([100, 0]);
    s().undo();
    expect(s().doc.layers[0].keyframes.x!.map((k) => k.value)).toEqual([0, 100]);
  });

  it('static scale affects the on-screen box', () => {
    const l = createShapeLayer(s().doc, 'rect', { x: 100, y: 100, width: 100, height: 100, scale: 2 });
    expect(layerBoxAt(l, 0)).toMatchObject({ x: 50, y: 50, width: 200, height: 200 });
  });

  it('re-measuring keyframed text keeps keyframed positions centred', () => {
    const t = createTextLayer(s().doc, 'Hi');
    s().addLayer(t);
    s().addKeyframe(t.id, 'x', 0, 100);
    const before = s().doc.layers[0];
    s().updateLayer(t.id, { text: 'Hello there, much longer' });
    const after = s().doc.layers[0];
    const grow = after.width - before.width;
    expect(after.keyframes.x![0].value).toBeCloseTo(100 - grow / 2, 0);
  });
});

describe('project v2', () => {
  it('round-trips keyframes, scale and fades', () => {
    let doc = createDocument(300, 300);
    const l = createShapeLayer(doc, 'star', { scale: 1.5, fadeIn: 0.5, fadeOut: 0.25, keyframes: { fill: [kf(0, '#ff0000', 'hold'), kf(1, '#00ff00')] } });
    doc = { ...doc, layers: [l] };
    expect(parseProject(serializeProject(doc))).toEqual(doc);
  });

  it('migrates v1 Fade In / Fade Out presets to layer fades', () => {
    const v1 = {
      app: 'easy-motion-creator',
      version: 1,
      document: {
        width: 100,
        height: 100,
        layers: [
          { type: 'shape', id: 'a', animation: { preset: 'fadeIn', speed: 2 } },
          { type: 'shape', id: 'b', animation: { preset: 'fadeOut', speed: 0.5 } },
        ],
      },
    };
    const doc = parseProject(JSON.stringify(v1));
    expect(doc.layers[0]).toMatchObject({ fadeIn: 0.5, fadeOut: 0, scale: 1, keyframes: {} });
    expect(doc.layers[0].animation.preset).toBe('none');
    expect(doc.layers[1]).toMatchObject({ fadeIn: 0, fadeOut: 2 });
  });

  it('drops invalid keyframes and keyframes for props the layer type cannot animate', () => {
    const doc = parseProject(
      JSON.stringify({
        app: 'easy-motion-creator',
        version: 2,
        document: {
          width: 100,
          height: 100,
          layers: [
            {
              type: 'image',
              src: 'data:image/png;base64,AAAA',
              keyframes: { x: [{ time: 0, value: 1 }, { time: 'x', value: 2 }, { time: 1, value: 'bad' }], fill: [{ time: 0, value: '#fff' }] },
            },
          ],
        },
      }),
    );
    expect(doc.layers[0].keyframes.x).toHaveLength(1);
    expect(doc.layers[0].keyframes.fill).toBeUndefined();
  });
});
