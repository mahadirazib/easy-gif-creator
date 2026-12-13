import { describe, expect, it } from 'vitest';
import { createDocument, createShapeLayer } from './factory';
import { resolveLayer } from './keyframes';
import { drawPresetPatch, fillReveal, flattenShape, isTrimmed, traceTrimmed } from './strokeDraw';
import { normalizeDocument } from '../lib/project';
import type { ShapeLayer } from '../types/document';

const shape = (patch: Partial<ShapeLayer> = {}) => ({ ...createShapeLayer(createDocument(400, 400), 'rect', { width: 100, height: 50 }), ...patch }) as ShapeLayer;

class Recorder {
  calls: [string, number, number][] = [];
  moveTo(x: number, y: number) {
    this.calls.push(['M', Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
  }
  lineTo(x: number, y: number) {
    this.calls.push(['L', Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
  }
}

describe('outline flattening', () => {
  it('measures rectangles, circles, rounded rectangles and open lines', () => {
    expect(flattenShape(shape(), 100, 50, 0)[0].length).toBeCloseTo(300, 5);
    const circle = flattenShape(shape({ shape: 'circle' }), 100, 100, 0);
    expect(circle[0].length).toBeCloseTo(Math.PI * 100, 0);
    // Corners of radius 10 shorten the perimeter by 8r - 2πr.
    expect(flattenShape(shape({ shape: 'roundRect', cornerRadius: 10 }), 100, 50, 0)[0].length).toBeCloseTo(300 - 80 + 20 * Math.PI, 0);
    const line = flattenShape(shape({ shape: 'line' }), 100, 50, 0);
    expect(line[0]).toMatchObject({ closed: false, length: 100 });
  });

  it('keeps every sub-path of an SVG path', () => {
    const subs = flattenShape(shape({ shape: 'path', pathData: 'M0 0L10 0M0 10L20 10' }), 20, 10, 0);
    expect(subs).toHaveLength(2);
  });
});

describe('trimming', () => {
  it('draws the same share of every sub-path', () => {
    const r = new Recorder();
    traceTrimmed(r, flattenShape(shape({ shape: 'path', pathData: 'M0 0L100 0M0 10L50 10' }), 100, 10, 0), 0, 0.5);
    expect(r.calls).toEqual([
      ['M', -50, -5],
      ['L', 0, -5],
      ['M', -50, 5],
      ['L', -25, 5],
    ]);
  });

  it('draws a middle stretch and nothing when start ≥ end', () => {
    const r = new Recorder();
    const line = flattenShape(shape({ shape: 'line' }), 100, 50, 0);
    traceTrimmed(r, line, 0.25, 0.75);
    expect(r.calls).toEqual([
      ['M', -25, 0],
      ['L', 25, 0],
    ]);
    const none = new Recorder();
    traceTrimmed(none, line, 0.6, 0.6);
    expect(none.calls).toEqual([]);
  });

  it('knows when an outline is trimmed and how much fill to reveal', () => {
    expect(isTrimmed(shape())).toBe(false);
    expect(isTrimmed(shape({ drawEnd: 0.5 }))).toBe(true);
    expect(fillReveal(shape({ drawEnd: 0.3 }))).toBe(1);
    expect(fillReveal(shape({ drawEnd: 0.3, drawFill: true }))).toBeCloseTo(0.3);
  });
});

describe('line drawing presets', () => {
  it('draw on keyframes Draw end from 0 to 1 and adds an outline to filled shapes', () => {
    const l = shape({ startTime: 0, endTime: 3 });
    const p = drawPresetPatch(l, 'drawOn', { duration: 1.5, delay: 0.5 });
    expect(p.keyframes?.drawEnd?.map((k) => [k.time, k.value])).toEqual([
      [0.5, 0],
      [2, 1],
    ]);
    expect(p).toMatchObject({ strokeEnabled: true, stroke: l.fill, drawFill: true, drawStart: 0 });
    expect('drawEnd' in p).toBe(false);
    const at = resolveLayer({ ...l, ...p } as ShapeLayer, 1.25);
    expect(at.drawEnd).toBeCloseTo(0.5, 1);
  });

  it('draw off erases before the end; draw on & off does both; clear removes everything', () => {
    const l = shape({ startTime: 0, endTime: 4, strokeEnabled: true });
    expect(drawPresetPatch(l, 'drawOff', { duration: 1 }).keyframes?.drawStart?.map((k) => [k.time, k.value])).toEqual([
      [3, 0],
      [4, 1],
    ]);
    const both = drawPresetPatch(l, 'drawOnOff', { duration: 1 });
    expect(both.keyframes?.drawEnd?.map((k) => k.time)).toEqual([0, 1]);
    expect(both.keyframes?.drawStart?.map((k) => k.time)).toEqual([3, 4]);
    expect(both.strokeEnabled).toBeUndefined();
    const cleared = drawPresetPatch({ ...l, ...both } as ShapeLayer, 'none', { duration: 1 });
    expect(cleared.keyframes?.drawStart).toBeUndefined();
    expect(cleared).toMatchObject({ drawStart: 0, drawEnd: 1, drawFill: false });
  });

  it('trace runs a quarter-length segment around the outline every lap', () => {
    const l = shape({ startTime: 0, endTime: 2, strokeEnabled: true });
    const p = drawPresetPatch(l, 'trace', { duration: 1 });
    const at = (t: number) => resolveLayer({ ...l, ...p } as ShapeLayer, t);
    expect(at(0)).toMatchObject({ drawStart: 0, drawEnd: 0.25 });
    expect(at(0.5).drawEnd - at(0.5).drawStart).toBeCloseTo(0.25);
    expect(at(1.5).drawStart).toBeCloseTo(0.375);
  });
});

describe('project files', () => {
  it('defaults the draw fields for old files and clamps bad values', () => {
    const doc = createDocument();
    const raw = JSON.parse(JSON.stringify({ ...doc, layers: [shape()] }));
    delete raw.layers[0].drawStart;
    delete raw.layers[0].drawEnd;
    raw.layers[0].drawFill = 'yes';
    const l = normalizeDocument(raw).layers[0] as ShapeLayer;
    expect(l).toMatchObject({ drawStart: 0, drawEnd: 1, drawFill: false });
    const raw2 = JSON.parse(JSON.stringify({ ...doc, layers: [shape({ drawEnd: 7 })] }));
    expect((normalizeDocument(raw2).layers[0] as ShapeLayer).drawEnd).toBe(1);
  });
});
