import { describe, expect, it } from 'vitest';
import { groupKeepsRatio, modsFor, resizeLayer, resizeRect, resizeScaled, scaleLayerToGroup } from './transform';
import { createDocument, createImageLayer, createShapeLayer, createTextLayer } from './factory';
import { boxCenter, layerAABB, scaledBox, unionRects } from './geometry';
import type { Layer } from '../types/document';

const doc = createDocument(500, 500);
const rect = createShapeLayer(doc, 'rect', { x: 100, y: 100, width: 100, height: 50 }); // centre (150,125)
const box = (l: Layer, p: Partial<Layer>) => ({ ...l, ...p }) as Layer;

describe('resizeRect', () => {
  const r = { x: 0, y: 0, width: 100, height: 50 };
  it('anchors the opposite side by default', () => {
    expect(resizeRect(r, 'se', { x: 150, y: 80 }, modsFor(false, false))).toEqual({ x: 0, y: 0, width: 150, height: 80 });
    expect(resizeRect(r, 'nw', { x: -50, y: -10 }, modsFor(false, false))).toEqual({ x: -50, y: -10, width: 150, height: 60 });
  });
  it('Alt grows both ways around the centre', () => {
    // Dragging the east edge 25px out grows 25px on each side.
    expect(resizeRect(r, 'e', { x: 125, y: 0 }, modsFor(false, true))).toEqual({ x: -25, y: 0, width: 150, height: 50 });
    expect(resizeRect(r, 'se', { x: 110, y: 60 }, modsFor(false, true))).toEqual({ x: -10, y: -10, width: 120, height: 70 });
    // Shrinking works the same way.
    expect(resizeRect(r, 'w', { x: 20, y: 0 }, modsFor(false, true))).toEqual({ x: 20, y: 0, width: 60, height: 50 });
  });
  it('Shift+Alt keeps the ratio around the centre', () => {
    const out = resizeRect(r, 'se', { x: 150, y: 30 }, modsFor(true, true));
    expect(out.width / out.height).toBeCloseTo(2);
    expect(out.x + out.width / 2).toBeCloseTo(50);
    expect(out.y + out.height / 2).toBeCloseTo(25);
    expect(out.width).toBeCloseTo(200); // east moved 100 from the centre → width 200
  });
  it('Shift on an edge scales the other axis proportionally, centred on it', () => {
    const out = resizeRect(r, 'e', { x: 200, y: 0 }, modsFor(true, false));
    expect(out).toEqual({ x: 0, y: -25, width: 200, height: 100 });
  });
  it('never collapses below the minimum size, even when dragged past the centre', () => {
    const out = resizeRect(r, 'se', { x: -500, y: -500 }, modsFor(true, true));
    expect(out.width).toBeGreaterThanOrEqual(4);
    expect(out.height).toBeGreaterThanOrEqual(4);
  });
});

describe('resizeLayer with modifiers', () => {
  it('Alt keeps a shape centred', () => {
    const p = resizeLayer(rect, 'se', { x: 230, y: 150 }, modsFor(false, true));
    expect(boxCenter(box(rect, p))).toEqual({ x: 150, y: 125 });
    expect(p).toMatchObject({ width: 160, height: 50 });
  });
  it('Alt keeps a rotated shape centred', () => {
    const rotated = { ...rect, rotation: 40 };
    const p = resizeLayer(rotated, 'e', { x: 260, y: 200 }, modsFor(false, true));
    const c = boxCenter(box(rotated, p));
    expect(c.x).toBeCloseTo(150, 1);
    expect(c.y).toBeCloseTo(125, 1);
  });
  it('images keep their ratio on corners, also with Shift (Shift never frees the ratio)', () => {
    const img = createImageLayer(doc, 'data:x', 200, 100, { x: 0, y: 0, width: 200, height: 100 });
    for (const shift of [false, true]) {
      const p = resizeLayer(img, 'se', { x: 300, y: 300 }, modsFor(shift, false));
      expect(p.width! / p.height!).toBeCloseTo(2);
    }
    // Edges still stretch freely.
    expect(resizeLayer(img, 'e', { x: 300, y: 50 }, modsFor(false, false))).toMatchObject({ width: 300, height: 100 });
  });
  it('text scales its font around the centre with Alt', () => {
    const t = createTextLayer(doc, 'Hello', { x: 100, y: 100 });
    const c0 = boxCenter(t);
    const p = resizeLayer(t, 'se', { x: t.x + t.width * 1.5, y: t.y + t.height * 1.5 }, modsFor(false, true)) as Partial<typeof t>;
    expect(p.fontSize).toBeGreaterThan(t.fontSize * 1.5);
    const c1 = boxCenter(box(t, p));
    expect(c1.x).toBeCloseTo(c0.x, 1);
    expect(c1.y).toBeCloseTo(c0.y, 1);
  });
  it('static scale: Alt keeps the on-screen centre', () => {
    const scaled = { ...rect, scale: 2 };
    const p = resizeScaled(scaled, 'e', { x: 280, y: 125 }, modsFor(false, true));
    expect(boxCenter(box(scaled, p))).toEqual({ x: 150, y: 125 });
    expect(scaledBox(box(scaled, p), 2).width).toBeCloseTo(260); // on-screen east edge at 280
  });
});

describe('group scaling', () => {
  const a = createShapeLayer(doc, 'rect', { x: 0, y: 0, width: 100, height: 100 });
  const b = createShapeLayer(doc, 'circle', { x: 200, y: 100, width: 50, height: 50 });
  const bounds = unionRects([a, b].map(layerAABB))!; // 0,0 → 250,150

  it('scales sizes and spacing together', () => {
    const to = resizeRect(bounds, 'se', { x: 500, y: 300 }, modsFor(false, false)); // ×2
    expect(scaleLayerToGroup(a, bounds, to)).toEqual({ x: 0, y: 0, width: 200, height: 200 });
    expect(scaleLayerToGroup(b, bounds, to)).toEqual({ x: 400, y: 200, width: 100, height: 100 });
  });

  it('Alt scales the whole group around its centre', () => {
    const to = resizeRect(bounds, 'e', { x: 375, y: 75 }, modsFor(false, true)); // width ×2 around x=125
    expect(to).toEqual({ x: -125, y: 0, width: 500, height: 150 });
    expect(scaleLayerToGroup(a, bounds, to)).toEqual({ x: -125, y: 0, width: 200, height: 100 });
    const union = unionRects([box(a, scaleLayerToGroup(a, bounds, to)), box(b, scaleLayerToGroup(b, bounds, to))].map(layerAABB))!;
    expect(union.x + union.width / 2).toBeCloseTo(125);
  });

  it('rotated members keep their rotation and scale along their own axes', () => {
    const r = { ...a, rotation: 90 };
    const p = scaleLayerToGroup(r, { x: 0, y: 0, width: 100, height: 100 }, { x: 0, y: 0, width: 200, height: 100 }); // stretch x only
    // Local width runs vertically when rotated 90°, so it stays; local height runs horizontally, so it doubles.
    expect(p.width).toBeCloseTo(100);
    expect(p.height).toBeCloseTo(200);
  });

  it('text members scale their font; mixed groups keep ratio by default', () => {
    const t = createTextLayer(doc, 'Hi', { x: 0, y: 0 });
    const from = layerAABB(t);
    const to = { x: 0, y: 0, width: from.width * 2, height: from.height * 2 };
    expect((scaleLayerToGroup(t, from, to) as { fontSize: number }).fontSize).toBeCloseTo(t.fontSize * 2, 0);
    expect(groupKeepsRatio([a, b])).toBe(false);
    expect(groupKeepsRatio([a, t])).toBe(true);
  });

  it('uses the on-screen box of layers with a static scale', () => {
    const s = { ...a, scale: 0.5 }; // on screen: 25,25 → 75,75
    const from = layerAABB(scaledBox(s, 0.5));
    const p = scaleLayerToGroup(s, from, { x: 25, y: 25, width: 100, height: 100 }); // ×2 anchored top-left
    expect(scaledBox(box(s, p), 0.5)).toMatchObject({ x: 25, y: 25, width: 100, height: 100 });
  });
});
