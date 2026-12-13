import { describe, expect, it } from 'vitest';
import { arcToCubics, getParsedPath, multiply, parsePath, parseTransform, pathBounds, serializePath, tracePathData, transformPath, type Seg } from './pathData';

const close = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

describe('parsePath', () => {
  it('handles absolute and relative commands with implicit repeats', () => {
    expect(parsePath('M10 10 l5 0 5 5 H0 v-5 z')).toEqual([
      ['M', 10, 10],
      ['L', 15, 10],
      ['L', 20, 15],
      ['L', 0, 15],
      ['L', 0, 10],
      ['Z'],
    ]);
  });

  it('treats extra moveto pairs as linetos and parses compact numbers', () => {
    expect(parsePath('m1-2 3.5.5-1e1,0')).toEqual([
      ['M', 1, -2],
      ['L', 4.5, -1.5],
      ['L', -5.5, -1.5],
    ]);
  });

  it('converts quadratic and smooth curves to cubics', () => {
    const segs = parsePath('M0 0 Q 10 10 20 0 T 40 0');
    expect(segs.map((s) => s[0])).toEqual(['M', 'C', 'C']);
    const [, x1, y1, x2, y2, x, y] = segs[1] as Extract<Seg, ['C', ...number[]]>;
    expect([x1, y1, x2, y2, x, y].map((n) => Math.round(n * 1000) / 1000)).toEqual([6.667, 6.667, 13.333, 6.667, 20, 0]);
    // T reflects the previous control point → curve dips below the axis.
    expect((segs[2] as number[])[2]).toBeLessThan(0);
    expect(parsePath('M0 0 C0 10 10 10 10 0 S20 -10 20 0')[2]).toEqual(['C', 10, -10, 20, -10, 20, 0]);
  });

  it('parses arcs with packed flags', () => {
    const segs = parsePath('M0 0a5 5 0 105 5');
    expect(segs[0]).toEqual(['M', 0, 0]);
    expect(segs.length).toBeGreaterThan(2); // large arc → several cubic pieces
    const end = segs[segs.length - 1] as number[];
    expect(close(end[5], 5) && close(end[6], 5)).toBe(true);
  });

  it('stops at the first error like browsers do', () => {
    expect(parsePath('M0 0 L10 10 L oops 5')).toEqual([
      ['M', 0, 0],
      ['L', 10, 10],
    ]);
    expect(parsePath('')).toEqual([]);
  });
});

describe('arcs and bounds', () => {
  it('a full circle from two arcs has exact bounds', () => {
    const b = pathBounds(parsePath('M-10 0A10 10 0 1 0 10 0A10 10 0 1 0 -10 0Z'))!;
    expect(close(b.x, -10, 1e-3) && close(b.y, -10, 1e-3) && close(b.width, 20, 1e-3) && close(b.height, 20, 1e-3)).toBe(true);
  });

  it('cubic bounds use curve extrema, not control points', () => {
    const b = pathBounds(parsePath('M0 0 C0 100 100 100 100 0'))!;
    expect(b.height).toBeCloseTo(75, 5); // control points reach 100; the curve only 75
    expect(b.width).toBe(100);
  });

  it('a zero-radius arc becomes a line', () => {
    expect(arcToCubics(0, 0, 0, 5, 0, 0, 1, 10, 0)).toEqual([['L', 10, 0]]);
  });

  it('returns null for a path that draws nothing', () => {
    expect(pathBounds(parsePath('M5 5'))).toBeNull();
  });
});

describe('transforms', () => {
  it('parses transform lists in order', () => {
    const m = parseTransform('translate(10 20) scale(2)');
    expect(m).toEqual([2, 0, 0, 2, 10, 20]);
    const r = parseTransform('rotate(90 10 10)');
    const p = transformPath([['M', 20, 10]], r)[0] as number[];
    expect(close(p[1], 10) && close(p[2], 20)).toBe(true);
    expect(multiply([1, 0, 0, 1, 5, 5], [2, 0, 0, 2, 0, 0])).toEqual([2, 0, 0, 2, 5, 5]);
  });
});

describe('serialise + trace', () => {
  it('round-trips through the normalised form', () => {
    const d = serializePath(parsePath('M10 10 L20 10 L20 30 Z'), -10, -10);
    expect(d).toBe('M0 0L10 0L10 20Z');
    expect(getParsedPath(d)!.bounds).toEqual({ x: 0, y: 0, width: 10, height: 20 });
  });

  it('scales the outline into the layer box', () => {
    const calls: string[] = [];
    const rec = {
      moveTo: (x: number, y: number) => calls.push(`M${x},${y}`),
      lineTo: (x: number, y: number) => calls.push(`L${x},${y}`),
      bezierCurveTo: () => calls.push('C'),
      closePath: () => calls.push('Z'),
    };
    tracePathData(rec, 'M0 0L10 0L10 20Z', 50, 100);
    expect(calls).toEqual(['M-50,-100', 'L50,-100', 'L50,100', 'Z']);
  });
});
