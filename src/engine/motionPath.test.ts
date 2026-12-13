import { describe, expect, it } from 'vitest';
import { createDocument, createShapeLayer } from './factory';
import { hasMotionPath, motionPosition, pathPoints, rawPosition, rdp, simplifyMotionPath, splinePosition } from './motionPath';
import { resolveLayer } from './keyframes';
import type { Keyframe, ShapeLayer } from '../types/document';

const kf = (time: number, value: number, easing: Keyframe['easing'] = 'linear'): Keyframe => ({ id: `k${time}-${value}`, time, value, easing });

/** An L-shaped path: (0,0) → (100,0) → (100,100) at t = 0, 1, 2. */
function lPath(smoothing = 0): ShapeLayer {
  const doc = createDocument();
  return {
    ...createShapeLayer(doc, 'rect'),
    startTime: 0,
    endTime: 3,
    motionSmoothing: smoothing,
    keyframes: { x: [kf(0, 0), kf(1, 100), kf(2, 100)], y: [kf(0, 0), kf(1, 0), kf(2, 100)] },
  };
}

describe('motion path', () => {
  it('needs both axes keyframed', () => {
    expect(hasMotionPath(lPath())).toBe(true);
    const onlyX = { ...lPath(), keyframes: { x: lPath().keyframes.x } };
    expect(hasMotionPath(onlyX)).toBe(false);
  });

  it('raw interpolation goes straight along each segment', () => {
    expect(rawPosition(lPath(), 0.5)).toEqual({ x: 50, y: 0 });
    expect(resolveLayer(lPath(), 1.5)).toMatchObject({ x: 100, y: 50 });
  });

  it('the smooth spline passes through every keyframe but rounds the corner', () => {
    const l = lPath(1);
    for (const p of pathPoints(l)) expect(splinePosition(l, p.time)).toEqual({ x: p.x, y: p.y });
    const mid = splinePosition(l, 0.5);
    expect(mid.y).toBeLessThan(0); // bulges outward instead of following y = 0
    const after = splinePosition(l, 1.5);
    expect(after.x).toBeGreaterThan(100);
  });

  it('smoothing blends between raw and spline and drives resolveLayer', () => {
    const raw = rawPosition(lPath(), 0.5);
    const smooth = splinePosition(lPath(1), 0.5);
    const half = motionPosition(lPath(0.5), 0.5);
    expect(half.y).toBeCloseTo((raw.y + smooth.y) / 2, 6);
    expect(resolveLayer(lPath(1), 0.5).y).toBeCloseTo(smooth.y, 6);
    // Off: identical to raw.
    expect(resolveLayer(lPath(0), 0.5).y).toBe(0);
  });

  it('hold easing keeps the point still on the smooth path too', () => {
    const l = { ...lPath(1), keyframes: { x: [kf(0, 0, 'hold'), kf(1, 100)], y: [kf(0, 0, 'hold'), kf(1, 50)] } };
    expect(splinePosition(l, 0.9)).toEqual({ x: 0, y: 0 });
  });

  it('simplify drops keyframes that lie on a straight line and aligns X / Y', () => {
    const l = {
      ...lPath(),
      keyframes: {
        x: [kf(0, 0), kf(0.5, 50), kf(1, 100), kf(2, 100)],
        y: [kf(0, 0), kf(0.5, 1), kf(1, 0), kf(1.5, 50), kf(2, 100)],
      },
    };
    const out = simplifyMotionPath(l, 3)!;
    expect(out.x.map((k) => k.time)).toEqual([0, 1, 2]);
    expect(out.y.map((k) => k.time)).toEqual([0, 1, 2]);
    expect(out.x.map((k) => k.value)).toEqual([0, 100, 100]);
    // Nothing left to remove.
    expect(simplifyMotionPath({ ...l, keyframes: out }, 3)).toBeNull();
  });

  it('rdp keeps the corners', () => {
    const pts = [0, 1, 2, 3, 4].map((i) => ({ time: i, x: i * 10, y: i === 4 ? 40 : 0 }));
    expect(rdp(pts, 1)).toEqual([0, 3, 4]);
  });
});
