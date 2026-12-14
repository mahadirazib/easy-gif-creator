import { describe, expect, it } from 'vitest';
import { createDocument } from './factory';
import { freehandLayer } from './freehand';
import { parsePath } from './pathData';
import {
  applySubPaths,
  convertNode,
  deleteNodes,
  fromSubPaths,
  hasHandles,
  insertNode,
  isSmooth,
  layerSubPaths,
  moveHandle,
  moveNodes,
  nearestSegment,
  nodeCount,
  removeNodes,
  toLocal,
  toSubPaths,
  toWorld,
  type SubPath,
} from './pathEdit';
import type { ShapeLayer } from '../types/document';

const close = (a: number, b: number, eps = 0.05) => expect(Math.abs(a - b)).toBeLessThan(eps);

/** World positions of every anchor. */
function anchors(layer: ShapeLayer) {
  return layerSubPaths(layer).flatMap((s) => s.nodes.map((n) => toWorld(layer, n)));
}

function stroke(): ShapeLayer {
  const doc = createDocument(400, 300);
  const pts = Array.from({ length: 60 }, (_, i) => ({ x: 50 + i * 4, y: 150 + Math.sin(i / 6) * 60 }));
  return freehandLayer(doc, pts, { color: '#000', width: 6, smoothing: 0.5 }, 'Drawing 1')!;
}

describe('path point editing', () => {
  it('turns segments into points and back without changing the path', () => {
    const open = parsePath('M0 0 C10 0 20 10 20 20 L40 20');
    const subs = toSubPaths(open);
    expect(subs).toHaveLength(1);
    expect(subs[0].nodes).toHaveLength(3);
    expect(fromSubPaths(subs)).toEqual(open);
    // A closed path that repeats its start point keeps one node there.
    const closed = toSubPaths(parsePath('M0 0 L10 0 L10 10 L0 10 L0 0 Z'));
    expect(closed[0]).toMatchObject({ closed: true });
    expect(closed[0].nodes).toHaveLength(4);
    expect(fromSubPaths(closed)).toEqual(parsePath('M0 0 L10 0 L10 10 L0 10 Z'));
    // Two sub-paths stay separate.
    expect(toSubPaths(parsePath('M0 0 L5 5 M10 10 L20 20'))).toHaveLength(2);
  });

  it('adds a point without changing the curve', () => {
    const subs = toSubPaths(parsePath('M0 0 C0 50 100 50 100 0'));
    const { subs: added, index } = insertNode(subs, 0, 0, 0.5);
    expect(index).toBe(1);
    expect(nodeCount(added)).toBe(3);
    expect(added[0].nodes[1]).toMatchObject({ x: 50, y: 37.5 });
    expect(isSmooth(added[0].nodes[1])).toBe(true);
    // Points along the old curve are still on the new one.
    for (const t of [0.1, 0.3, 0.7, 0.9]) {
      const u = 1 - t;
      const x = 3 * u * t * t * 100 + t * t * t * 100;
      const y = 3 * u * u * t * 50 + 3 * u * t * t * 50;
      expect(nearestSegment(added, { x, y }, 0.5)).not.toBeNull();
    }
    // On a straight side the new point is a plain corner.
    const line = insertNode(toSubPaths(parsePath('M0 0 L100 0')), 0, 0, 0.25).subs;
    expect(line[0].nodes[1]).toMatchObject({ x: 25, y: 0 });
    expect(hasHandles(line[0].nodes[1])).toBe(false);
  });

  it('removes a point but keeps the path joined, while Delete opens it', () => {
    const square = toSubPaths(parsePath('M0 0 L10 0 L10 10 L0 10 Z'));
    const removed = removeNodes(square, [1]);
    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatchObject({ closed: true });
    expect(removed[0].nodes.map((n) => [n.x, n.y])).toEqual([
      [0, 0],
      [10, 10],
      [0, 10],
    ]);
    // Delete on a closed path: it opens where the point was.
    const opened = deleteNodes(square, [1]);
    expect(opened).toHaveLength(1);
    expect(opened[0].closed).toBe(false);
    expect(opened[0].nodes.map((n) => [n.x, n.y])).toEqual([
      [10, 10],
      [0, 10],
      [0, 0],
    ]);
    // Delete in the middle of an open path splits it in two.
    const zig = toSubPaths(parsePath('M0 0 L10 0 L20 0 L30 0 L40 0'));
    expect(deleteNodes(zig, [2]).map((s) => s.nodes.length)).toEqual([2, 2]);
    // Sub-paths with fewer than two points disappear; nothing left = no path.
    expect(deleteNodes(zig, [1, 3])).toEqual([]);
  });

  it('converts corners and smooth points, and smooth handles turn together', () => {
    const subs = toSubPaths(parsePath('M0 0 L50 50 L100 0'));
    const smooth = convertNode(subs, 1);
    const n = smooth[0].nodes[1];
    expect(isSmooth(n)).toBe(true);
    close(n.inY, 50);
    close(n.outY, 50);
    expect(n.inX).toBeLessThan(50);
    expect(n.outX).toBeGreaterThan(50);
    // Dragging one handle swings the other (opposite direction, own length).
    const turned = moveHandle(smooth, 1, 'out', 50, 0)[0].nodes[1];
    close(turned.inX, 50);
    expect(turned.inY).toBeGreaterThan(50);
    // Alt: only the dragged handle moves.
    const broken = moveHandle(smooth, 1, 'out', 50, 0, true)[0].nodes[1];
    expect(broken.inX).toBeCloseTo(n.inX);
    expect(broken.inY).toBeCloseTo(n.inY);
    // Converting again makes a corner.
    expect(hasHandles(convertNode(smooth, 1)[0].nodes[1])).toBe(false);
  });

  it('keeps untouched points where they are on the canvas, even rotated and scaled', () => {
    const base: ShapeLayer = { ...stroke(), rotation: 30, scale: 1.5 };
    const before = anchors(base);
    // Re-applying the same points changes nothing visible.
    const same = applySubPaths(base, base, layerSubPaths(base))!;
    anchors(same).forEach((p, i) => {
      close(p.x, before[i].x);
      close(p.y, before[i].y);
    });
    // Drag the first point 40 px right on the canvas: only it moves (by exactly that much).
    const subs = layerSubPaths(base);
    const a = toLocal(base, before[0]);
    const b = toLocal(base, { x: before[0].x + 40, y: before[0].y });
    const moved = applySubPaths(base, base, moveNodes(subs, [0], b.x - a.x, b.y - a.y))!;
    const after = anchors(moved);
    close(after[0].x, before[0].x + 40);
    close(after[0].y, before[0].y);
    for (let i = 1; i < before.length; i++) {
      close(after[i].x, before[i].x);
      close(after[i].y, before[i].y);
    }
  });

  it('shifts keyframed X / Y tracks instead of writing a keyframe', () => {
    const layer = stroke();
    const keyed: ShapeLayer = {
      ...layer,
      keyframes: {
        x: [
          { id: 'a', time: 0, value: layer.x, easing: 'linear' },
          { id: 'b', time: 1, value: layer.x + 100, easing: 'linear' },
        ],
      },
    };
    const subs: SubPath[] = layerSubPaths(keyed);
    const grown = moveNodes(subs, [0], -50, 0); // first point (the left end) moves left → box grows left
    const next = applySubPaths(keyed, keyed, grown)!;
    expect(next.keyframes.x).toHaveLength(2);
    const dx = (next.keyframes.x![0].value as number) - layer.x;
    expect(dx).toBeLessThan(-40);
    expect((next.keyframes.x![1].value as number) - (layer.x + 100)).toBeCloseTo(dx, 1);
    expect(applySubPaths(keyed, keyed, [])).toBeNull();
  });
});
