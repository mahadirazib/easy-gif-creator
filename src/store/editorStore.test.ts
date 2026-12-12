import { beforeEach, describe, expect, it } from 'vitest';
import { useEditor } from './editorStore';
import { createShapeLayer, createTextLayer, defaultBackground } from '../engine/factory';
import { layerAABB } from '../engine/geometry';

const s = () => useEditor.getState();

beforeEach(() => {
  s().newDocument(500, 500, defaultBackground());
});

function addCircle(partial = {}) {
  const l = createShapeLayer(s().doc, 'circle', partial);
  s().addLayer(l);
  return l.id;
}

describe('editor store', () => {
  it('adds and selects layers', () => {
    const id = addCircle();
    expect(s().doc.layers).toHaveLength(1);
    expect(s().selectedIds).toEqual([id]);
    expect(s().dirty).toBe(true);
  });

  it('reorders layers with z-order actions', () => {
    const a = addCircle();
    const b = addCircle();
    const c = addCircle();
    const order = () => s().doc.layers.map((l) => l.id);
    s().bringToFront(a);
    expect(order()).toEqual([b, c, a]);
    s().sendToBack(a);
    expect(order()).toEqual([a, b, c]);
    s().bringForward(a);
    expect(order()).toEqual([b, a, c]);
    s().sendBackward(c);
    expect(order()).toEqual([b, c, a]);
    s().moveLayerTo(b, 2);
    expect(order()).toEqual([c, a, b]);
  });

  it('aligns a single layer to the canvas', () => {
    const id = addCircle({ x: 10, y: 20, width: 100, height: 100 });
    s().select([id]);
    s().align('centerH');
    s().align('middleV');
    const l = s().doc.layers[0];
    expect(l.x).toBe(200);
    expect(l.y).toBe(200);
    s().align('right');
    s().align('bottom');
    expect(s().doc.layers[0].x).toBe(400);
    expect(s().doc.layers[0].y).toBe(400);
    s().align('left');
    s().align('top');
    expect(s().doc.layers[0].x).toBe(0);
    expect(s().doc.layers[0].y).toBe(0);
  });

  it('centres text inside a circle when both are selected', () => {
    const circle = addCircle({ x: 100, y: 120, width: 300, height: 300 });
    const text = createTextLayer(s().doc, '75% OFF', { x: 5, y: 5 });
    s().addLayer(text);
    s().select([circle, text.id]);
    s().align('centerH');
    s().align('middleV');
    const c = s().doc.layers.find((l) => l.id === circle)!;
    const t = s().doc.layers.find((l) => l.id === text.id)!;
    expect(c.x).toBe(100); // the bigger shape doesn't move
    expect(t.x + t.width / 2).toBeCloseTo(c.x + c.width / 2, 1);
    expect(t.y + t.height / 2).toBeCloseTo(c.y + c.height / 2, 1);
  });

  it('aligns rotated layers by their visual bounds', () => {
    const id = addCircle({ x: 0, y: 0, width: 200, height: 100, rotation: 90 });
    s().select([id]);
    s().align('left');
    expect(layerAABB(s().doc.layers[0]).x).toBeCloseTo(0);
  });

  it('undo / redo restores document snapshots', () => {
    const id = addCircle();
    s().updateLayer(id, { x: 42 }, 'k1');
    expect(s().doc.layers[0].x).toBe(42);
    s().undo();
    expect(s().doc.layers[0].x).not.toBe(42);
    s().redo();
    expect(s().doc.layers[0].x).toBe(42);
    s().undo();
    s().undo();
    expect(s().doc.layers).toHaveLength(0);
    expect(s().selectedIds).toEqual([]);
  });

  it('coalesces rapid edits with the same history key', () => {
    const id = addCircle();
    const before = s().history.past.length;
    s().updateLayer(id, { x: 1 }, 'same');
    s().updateLayer(id, { x: 2 }, 'same');
    s().updateLayer(id, { x: 3 }, 'same');
    expect(s().history.past.length).toBe(before + 1);
  });

  it('duplicates above the original with a new id and name', () => {
    const id = addCircle();
    addCircle();
    s().duplicateLayers([id]);
    const layers = s().doc.layers;
    expect(layers).toHaveLength(3);
    expect(layers[1].name).toMatch(/copy/);
    expect(layers[1].id).not.toBe(id);
    expect(s().selectedIds).toEqual([layers[1].id]);
  });

  it('removes layers and clears selection', () => {
    const id = addCircle();
    s().removeLayers([id]);
    expect(s().doc.layers).toHaveLength(0);
    expect(s().selectedIds).toEqual([]);
  });

  it('extends full-length layers when duration grows and clamps others', () => {
    const full = addCircle();
    const partial = addCircle({ startTime: 0.5, endTime: 2 });
    s().setDuration(6);
    expect(s().doc.layers.find((l) => l.id === full)!.endTime).toBe(6);
    expect(s().doc.layers.find((l) => l.id === partial)!.endTime).toBe(2);
    s().setDuration(1);
    const p = s().doc.layers.find((l) => l.id === partial)!;
    expect(p.endTime).toBe(1);
    expect(p.startTime).toBeLessThan(p.endTime);
  });

  it('re-measures text and keeps its centre when content changes', () => {
    const text = createTextLayer(s().doc, 'Hi');
    s().addLayer(text);
    const cx = text.x + text.width / 2;
    s().updateLayer(text.id, { text: 'A much longer line of text' });
    const t = s().doc.layers[0];
    expect(t.width).toBeGreaterThan(text.width);
    expect(t.x + t.width / 2).toBeCloseTo(cx, 0);
  });

  it('snaps playhead to frames and plays from 0 when parked at the end', () => {
    s().setTime(1.234);
    expect(s().currentTime).toBeCloseTo(18 / 15);
    s().setTime(99);
    expect(s().currentTime).toBeCloseTo(44 / 15);
    s().play();
    expect(s().currentTime).toBe(0);
    s().stop();
    expect(s().isPlaying).toBe(false);
  });
});
