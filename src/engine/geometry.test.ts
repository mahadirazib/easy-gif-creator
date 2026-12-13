import { describe, expect, it } from 'vitest';
import { boxCorners, layerAABB, pointInBox, unionRects } from './geometry';
import { snapRect } from './snapping';
import { frameCount, frameTimes, snapToFrame } from './renderer';
import { resizeLayer as resize, type ResizeHandle } from './transform';
import type { Layer } from '../types/document';
import type { Point } from './geometry';

const resizeLayer = (l: Layer, h: ResizeHandle, p: Point, shift: boolean, alt = false) => resize(l, h, p, { keepRatio: shift, fromCenter: alt });
import { createDocument, createShapeLayer } from './factory';

describe('geometry', () => {
  it('rotated AABB of a 90° box swaps dimensions', () => {
    const r = layerAABB({ x: 0, y: 0, width: 200, height: 100, rotation: 90 });
    expect(r.width).toBeCloseTo(100);
    expect(r.height).toBeCloseTo(200);
    expect(r.x).toBeCloseTo(50);
    expect(r.y).toBeCloseTo(-50);
  });

  it('point-in-box respects rotation', () => {
    const b = { x: 0, y: 0, width: 200, height: 20, rotation: 90 };
    expect(pointInBox({ x: 100, y: 10 }, b)).toBe(true);
    expect(pointInBox({ x: 10, y: 10 }, b)).toBe(false);
    expect(pointInBox({ x: 100, y: -80 }, b)).toBe(true);
  });

  it('corners stay on the box when unrotated', () => {
    expect(boxCorners({ x: 1, y: 2, width: 3, height: 4, rotation: 0 })).toEqual([
      { x: 1, y: 2 },
      { x: 4, y: 2 },
      { x: 4, y: 6 },
      { x: 1, y: 6 },
    ]);
  });

  it('unions rects', () => {
    expect(unionRects([])).toBeNull();
    expect(unionRects([{ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: 5, width: 5, height: 20 }])).toEqual({ x: 0, y: 0, width: 25, height: 25 });
  });
});

describe('snapRect', () => {
  it('snaps a rect centre to the canvas centre', () => {
    const r = snapRect({ x: 197, y: 203, width: 100, height: 100 }, [], { width: 500, height: 500 }, 6);
    expect(r.dx).toBe(3);
    expect(r.dy).toBe(-3);
    expect(r.guides.length).toBeGreaterThanOrEqual(2);
  });

  it('snaps to other layers and ignores far targets', () => {
    const r = snapRect({ x: 104, y: 400, width: 50, height: 50 }, [{ x: 100, y: 0, width: 80, height: 80 }], { width: 1000, height: 1000 }, 6);
    expect(r.dx).toBe(-4);
    expect(r.dy).toBe(0);
  });
});

describe('frames', () => {
  it('computes frame counts and times', () => {
    expect(frameCount(3, 15)).toBe(45);
    expect(frameCount(2.5, 24)).toBe(60);
    const times = frameTimes(1, 10);
    expect(times).toHaveLength(10);
    expect(times[9]).toBeCloseTo(0.9);
  });

  it('snaps time to frame starts within range', () => {
    expect(snapToFrame(0.149, 10, 3)).toBeCloseTo(0.1);
    expect(snapToFrame(-1, 10, 3)).toBe(0);
    expect(snapToFrame(10, 10, 3)).toBeCloseTo(2.9);
  });
});

describe('resizeLayer', () => {
  const doc = createDocument(500, 500);
  const base = createShapeLayer(doc, 'rect', { x: 100, y: 100, width: 100, height: 50 });

  it('resizes from the south-east corner keeping the top-left anchored', () => {
    const p = resizeLayer(base, 'se', { x: 250, y: 200 }, false);
    expect(p).toMatchObject({ x: 100, y: 100, width: 150, height: 100 });
  });

  it('resizes from the west edge keeping the right edge anchored', () => {
    const p = resizeLayer(base, 'w', { x: 50, y: 0 }, false);
    expect(p.x).toBe(50);
    expect(p.width).toBe(150);
    expect(p.height).toBe(50);
  });

  it('shift keeps aspect ratio on corners', () => {
    const p = resizeLayer(base, 'se', { x: 300, y: 120 }, true);
    expect(p.width! / p.height!).toBeCloseTo(2);
  });

  it('enforces a minimum size', () => {
    const p = resizeLayer(base, 'se', { x: 0, y: 0 }, false);
    expect(p.width).toBeGreaterThanOrEqual(4);
    expect(p.height).toBeGreaterThanOrEqual(4);
  });

  it('keeps the opposite corner fixed for rotated layers', () => {
    const rotated = { ...base, rotation: 30 };
    const anchorBefore = boxCorners(rotated)[0]; // nw corner stays fixed when dragging se
    const patch = resizeLayer(rotated, 'se', { x: 260, y: 230 }, false);
    const anchorAfter = boxCorners({ ...rotated, ...patch } as typeof rotated)[0];
    expect(anchorAfter.x).toBeCloseTo(anchorBefore.x, 1);
    expect(anchorAfter.y).toBeCloseTo(anchorBefore.y, 1);
  });
});
