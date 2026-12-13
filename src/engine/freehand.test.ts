import { describe, expect, it } from 'vitest';
import { createDocument } from './factory';
import { dedupe, freehandLayer, simplifyStroke, strokeSegments } from './freehand';
import { flattenShape } from './strokeDraw';
import { getParsedPath } from './pathData';

/** A wobbly hand-drawn arc: samples every ~1 px with ±0.4 px jitter. */
const arc = () =>
  Array.from({ length: 200 }, (_, i) => {
    const a = (i / 199) * Math.PI;
    return { x: 100 + Math.cos(a) * 60 + (i % 2 ? 0.4 : -0.4), y: 200 - Math.sin(a) * 60 };
  });

describe('pen strokes', () => {
  it('drops jitter and keeps far fewer points the smoother it is', () => {
    expect(dedupe([{ x: 0, y: 0 }, { x: 0.2, y: 0 }, { x: 5, y: 0 }])).toHaveLength(2);
    const raw = simplifyStroke(arc(), 0).length;
    const smooth = simplifyStroke(arc(), 1).length;
    expect(raw).toBeLessThan(200);
    expect(smooth).toBeLessThan(raw);
    expect(smooth).toBeGreaterThanOrEqual(4);
  });

  it('uses straight lines at 0% smoothing and a curve through every point otherwise', () => {
    const pts = [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }];
    expect(strokeSegments(pts, 0).map((s) => s[0])).toEqual(['M', 'L', 'L']);
    const curve = strokeSegments(pts, 0.5);
    expect(curve.map((s) => s[0])).toEqual(['M', 'C', 'C']);
    expect(curve[1].slice(5)).toEqual([10, 10]);
  });

  it('becomes an outline-only path layer whose box hugs the stroke', () => {
    const doc = createDocument(400, 400);
    const l = freehandLayer(doc, arc(), { color: '#ff0000', width: 8, smoothing: 0.5 }, 'Drawing 1')!;
    expect(l).toMatchObject({ type: 'shape', shape: 'path', name: 'Drawing 1', fillEnabled: false, strokeEnabled: true, stroke: '#ff0000', strokeWidth: 8 });
    const b = getParsedPath(l.pathData)!.bounds;
    expect(l.x).toBeCloseTo(b.x - 4, 1);
    expect(l.width).toBeCloseTo(b.width + 8, 1);
    expect(l.x).toBeGreaterThan(30);
    expect(l.x + l.width).toBeLessThan(170);
    // It can be drawn on like any outline: one open sub-path about half a circle long.
    const subs = flattenShape(l, l.width, l.height, l.strokeWidth / 2);
    expect(subs).toHaveLength(1);
    expect(subs[0].closed).toBe(false);
    expect(subs[0].length).toBeGreaterThan(Math.PI * 60 * 0.9);
  });

  it('ignores a click without movement', () => {
    expect(freehandLayer(createDocument(), [{ x: 5, y: 5 }, { x: 5.1, y: 5 }], { color: '#000', width: 4, smoothing: 0.5 })).toBeNull();
  });
});
