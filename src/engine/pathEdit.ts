/**
 * Point editing for 'path' shapes (pen strokes, imported SVG parts, icons),
 * like the Direct Selection / Add / Delete / Convert Anchor Point tools in
 * Illustrator and Photoshop.
 *
 * A path is edited as sub-paths of anchor nodes, each with an in and an out
 * Bézier handle (a handle sitting on its anchor = a straight side). Edits work
 * in layer-local pixels (origin = box centre, before rotation and scale); after
 * every edit the layer box is refitted around the new outline so the points
 * that didn't move stay exactly where they were on the canvas.
 *
 * Pure code (no DOM), unit-tested in pathEdit.test.ts.
 */
import type { Keyframe, Layer, ShapeLayer } from '../types/document';
import { DEG, type Point } from './geometry';
import { getParsedPath, pathBounds, serializePath, type Seg } from './pathData';
import { shapeInset } from './shapes';

export interface PathNode {
  x: number;
  y: number;
  inX: number;
  inY: number;
  outX: number;
  outY: number;
}

export interface SubPath {
  nodes: PathNode[];
  closed: boolean;
}

/** Direct selection (drag points and handles), add point, remove point, convert corner ↔ smooth. */
export type PathEditMode = 'direct' | 'add' | 'remove' | 'convert';

export const PATH_EDIT_MODE_LABELS: Record<PathEditMode, string> = {
  direct: 'Select points',
  add: 'Add point',
  remove: 'Remove point',
  convert: 'Corner / smooth',
};

const EPS = 1e-6;
const node = (x: number, y: number): PathNode => ({ x, y, inX: x, inY: y, outX: x, outY: y });
const same = (ax: number, ay: number, bx: number, by: number) => Math.abs(ax - bx) < 1e-4 && Math.abs(ay - by) < 1e-4;

export function cloneSubs(subs: SubPath[]): SubPath[] {
  return subs.map((s) => ({ closed: s.closed, nodes: s.nodes.map((n) => ({ ...n })) }));
}

// ---- segments ↔ nodes -----------------------------------------------------------------

/** Absolute M/L/C/Z segments → editable sub-paths. A closing point that repeats the start is merged into it. */
export function toSubPaths(segs: Seg[]): SubPath[] {
  const subs: SubPath[] = [];
  let cur: SubPath | null = null;
  let restart: Point = { x: 0, y: 0 };
  for (const s of segs) {
    if (s[0] === 'M') {
      cur = { nodes: [node(s[1], s[2])], closed: false };
      subs.push(cur);
    } else if (s[0] === 'L' || s[0] === 'C') {
      if (!cur) {
        cur = { nodes: [node(restart.x, restart.y)], closed: false };
        subs.push(cur);
      }
      const prev = cur.nodes[cur.nodes.length - 1];
      const n = s[0] === 'L' ? node(s[1], s[2]) : node(s[5], s[6]);
      if (s[0] === 'C') {
        prev.outX = s[1];
        prev.outY = s[2];
        n.inX = s[3];
        n.inY = s[4];
      }
      cur.nodes.push(n);
    } else if (cur) {
      cur.closed = true;
      const first = cur.nodes[0];
      const last = cur.nodes[cur.nodes.length - 1];
      if (cur.nodes.length > 2 && same(first.x, first.y, last.x, last.y)) {
        first.inX = last.inX;
        first.inY = last.inY;
        cur.nodes.pop();
      }
      restart = { x: first.x, y: first.y };
      cur = null;
    }
  }
  return subs.filter((s) => s.nodes.length >= 2);
}

/** True when the side between a and b has no curve (both facing handles sit on their anchors). */
export function isStraight(a: PathNode, b: PathNode): boolean {
  return same(a.outX, a.outY, a.x, a.y) && same(b.inX, b.inY, b.x, b.y);
}

export function fromSubPaths(subs: SubPath[]): Seg[] {
  const out: Seg[] = [];
  const side = (a: PathNode, b: PathNode): Seg => (isStraight(a, b) ? ['L', b.x, b.y] : ['C', a.outX, a.outY, b.inX, b.inY, b.x, b.y]);
  for (const sp of subs) {
    const ns = sp.nodes;
    if (ns.length < 2) continue;
    out.push(['M', ns[0].x, ns[0].y]);
    for (let i = 1; i < ns.length; i++) out.push(side(ns[i - 1], ns[i]));
    if (sp.closed) {
      const a = ns[ns.length - 1];
      // A straight closing side is just Z; a curved one is drawn back to the start first.
      if (!isStraight(a, ns[0])) out.push(side(a, ns[0]));
      out.push(['Z']);
    }
  }
  return out;
}

// ---- node indices ----------------------------------------------------------------------

export interface NodeRef {
  sub: number;
  i: number;
}

export function nodeCount(subs: SubPath[]): number {
  return subs.reduce((n, s) => n + s.nodes.length, 0);
}

/** Flat index (as used for the selection) → sub-path and position. */
export function refOf(subs: SubPath[], index: number): NodeRef | null {
  let k = index;
  for (let s = 0; s < subs.length; s++) {
    if (k < subs[s].nodes.length) return { sub: s, i: k };
    k -= subs[s].nodes.length;
  }
  return null;
}

export function indexOf(subs: SubPath[], sub: number, i: number): number {
  let k = 0;
  for (let s = 0; s < sub; s++) k += subs[s].nodes.length;
  return k + i;
}

export function nodeAt(subs: SubPath[], index: number): PathNode | null {
  const r = refOf(subs, index);
  return r ? subs[r.sub].nodes[r.i] : null;
}

/** Neighbouring anchors of a node (null at the ends of an open path). */
export function neighbours(subs: SubPath[], index: number): { prev: number | null; next: number | null } {
  const r = refOf(subs, index);
  if (!r) return { prev: null, next: null };
  const sp = subs[r.sub];
  const n = sp.nodes.length;
  const prev = r.i > 0 ? r.i - 1 : sp.closed ? n - 1 : null;
  const next = r.i < n - 1 ? r.i + 1 : sp.closed ? 0 : null;
  return { prev: prev === null ? null : indexOf(subs, r.sub, prev), next: next === null ? null : indexOf(subs, r.sub, next) };
}

// ---- edits (all return new sub-paths) ------------------------------------------------------

/** Moves anchors together with their handles. */
export function moveNodes(subs: SubPath[], indices: number[], dx: number, dy: number): SubPath[] {
  const out = cloneSubs(subs);
  for (const idx of new Set(indices)) {
    const n = nodeAt(out, idx);
    if (!n) continue;
    n.x += dx;
    n.y += dy;
    n.inX += dx;
    n.inY += dy;
    n.outX += dx;
    n.outY += dy;
  }
  return out;
}

export function hasHandles(n: PathNode): boolean {
  return !same(n.inX, n.inY, n.x, n.y) || !same(n.outX, n.outY, n.x, n.y);
}

/** A smooth point: both handles out and pointing in opposite directions (they move together). */
export function isSmooth(n: PathNode): boolean {
  const ax = n.inX - n.x;
  const ay = n.inY - n.y;
  const bx = n.outX - n.x;
  const by = n.outY - n.y;
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < EPS || lb < EPS) return false;
  return (ax * bx + ay * by) / (la * lb) < -0.985; // within ~10° of opposite
}

/**
 * Drags one handle to (x, y). On a smooth point the other handle turns with it
 * (keeping its own length) unless `independent` (Alt), which makes a corner.
 */
export function moveHandle(subs: SubPath[], index: number, side: 'in' | 'out', x: number, y: number, independent = false): SubPath[] {
  const out = cloneSubs(subs);
  const n = nodeAt(out, index);
  if (!n) return out;
  const smooth = !independent && isSmooth(n);
  if (side === 'in') {
    n.inX = x;
    n.inY = y;
  } else {
    n.outX = x;
    n.outY = y;
  }
  if (smooth) {
    const [ox, oy] = side === 'in' ? [n.outX, n.outY] : [n.inX, n.inY];
    const len = Math.hypot(ox - n.x, oy - n.y);
    const dx = x - n.x;
    const dy = y - n.y;
    const d = Math.hypot(dx, dy);
    if (d > EPS) {
      const mx = n.x - (dx / d) * len;
      const my = n.y - (dy / d) * len;
      if (side === 'in') {
        n.outX = mx;
        n.outY = my;
      } else {
        n.inX = mx;
        n.inY = my;
      }
    }
  }
  return out;
}

/** Pulls symmetric handles out of an anchor (Convert tool drag): the out handle follows the pointer. */
export function pullHandles(subs: SubPath[], index: number, x: number, y: number): SubPath[] {
  const out = cloneSubs(subs);
  const n = nodeAt(out, index);
  if (!n) return out;
  n.outX = x;
  n.outY = y;
  n.inX = 2 * n.x - x;
  n.inY = 2 * n.y - y;
  return out;
}

/** Corner ↔ smooth. A corner gets handles along the line between its neighbours, a third of the way to each. */
export function convertNode(subs: SubPath[], index: number): SubPath[] {
  const out = cloneSubs(subs);
  const n = nodeAt(out, index);
  if (!n) return out;
  if (hasHandles(n)) {
    n.inX = n.outX = n.x;
    n.inY = n.outY = n.y;
    return out;
  }
  const { prev, next } = neighbours(out, index);
  const p = prev === null ? null : nodeAt(out, prev);
  const q = next === null ? null : nodeAt(out, next);
  const a = p ?? n;
  const b = q ?? n;
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  let d = Math.hypot(dx, dy);
  if (d < EPS) {
    dx = 1;
    dy = 0;
    d = 1;
  }
  const ux = dx / d;
  const uy = dy / d;
  const lin = p ? Math.hypot(n.x - p.x, n.y - p.y) / 3 : 0;
  const lout = q ? Math.hypot(q.x - n.x, q.y - n.y) / 3 : 0;
  n.inX = n.x - ux * lin;
  n.inY = n.y - uy * lin;
  n.outX = n.x + ux * lout;
  n.outY = n.y + uy * lout;
  return out;
}

function lerp(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/**
 * Adds an anchor on side `seg` (from node seg to the next one) at parameter t
 * without changing the outline (de Casteljau split). Returns the new paths and
 * the new node's flat index.
 */
export function insertNode(subs: SubPath[], sub: number, seg: number, t: number): { subs: SubPath[]; index: number } {
  const out = cloneSubs(subs);
  const sp = out[sub];
  const n = sp.nodes.length;
  const a = sp.nodes[seg];
  const b = sp.nodes[(seg + 1) % n];
  let m: PathNode;
  if (isStraight(a, b)) {
    const p = lerp(a, b, t);
    m = node(p.x, p.y);
  } else {
    const p0 = { x: a.x, y: a.y };
    const p1 = { x: a.outX, y: a.outY };
    const p2 = { x: b.inX, y: b.inY };
    const p3 = { x: b.x, y: b.y };
    const q0 = lerp(p0, p1, t);
    const q1 = lerp(p1, p2, t);
    const q2 = lerp(p2, p3, t);
    const r0 = lerp(q0, q1, t);
    const r1 = lerp(q1, q2, t);
    const s = lerp(r0, r1, t);
    a.outX = q0.x;
    a.outY = q0.y;
    b.inX = q2.x;
    b.inY = q2.y;
    m = { x: s.x, y: s.y, inX: r0.x, inY: r0.y, outX: r1.x, outY: r1.y };
  }
  sp.nodes.splice(seg + 1, 0, m);
  return { subs: out, index: indexOf(out, sub, seg + 1) };
}

/** Removes anchors but keeps the path joined (the neighbours are connected directly). */
export function removeNodes(subs: SubPath[], indices: number[]): SubPath[] {
  const drop = new Set(indices);
  let k = 0;
  const out: SubPath[] = [];
  for (const sp of subs) {
    const nodes = sp.nodes.filter(() => !drop.has(k++)).map((n) => ({ ...n }));
    // Two points can't enclose anything: a closed path that shrinks to two opens up.
    if (nodes.length >= 2) out.push({ closed: sp.closed && nodes.length >= 3, nodes });
  }
  return out;
}

/** Deletes anchors and the sides touching them, so the path opens or splits there (like Delete in Illustrator). */
export function deleteNodes(subs: SubPath[], indices: number[]): SubPath[] {
  const drop = new Set(indices);
  let k = 0;
  const out: SubPath[] = [];
  for (const sp of subs) {
    const keep = sp.nodes.map(() => !drop.has(k++));
    if (keep.every(Boolean)) {
      out.push({ closed: sp.closed, nodes: sp.nodes.map((n) => ({ ...n })) });
      continue;
    }
    const n = sp.nodes.length;
    // On a closed path, start the walk just after a deleted node so a run can wrap around the end.
    const start = sp.closed ? (keep.indexOf(false) + 1) % n : 0;
    let run: PathNode[] = [];
    const flush = () => {
      if (run.length >= 2) out.push({ closed: false, nodes: run });
      run = [];
    };
    for (let j = 0; j < n; j++) {
      const i = (start + j) % n;
      if (keep[i]) run.push({ ...sp.nodes[i] });
      else flush();
    }
    flush();
  }
  return out;
}

// ---- hit testing ---------------------------------------------------------------------------

function cubic(a: PathNode, b: PathNode, t: number): Point {
  const u = 1 - t;
  const w0 = u * u * u;
  const w1 = 3 * u * u * t;
  const w2 = 3 * u * t * t;
  const w3 = t * t * t;
  return { x: w0 * a.x + w1 * a.outX + w2 * b.inX + w3 * b.x, y: w0 * a.y + w1 * a.outY + w2 * b.inY + w3 * b.y };
}

export interface SegmentHit {
  sub: number;
  /** Side index: from node `seg` to the next node. */
  seg: number;
  t: number;
  x: number;
  y: number;
  dist: number;
}

/** The closest point on any side within `tolerance` (local px), or null. */
export function nearestSegment(subs: SubPath[], p: Point, tolerance: number): SegmentHit | null {
  let best: SegmentHit | null = null;
  subs.forEach((sp, s) => {
    const n = sp.nodes.length;
    const sides = sp.closed ? n : n - 1;
    for (let i = 0; i < sides; i++) {
      const a = sp.nodes[i];
      const b = sp.nodes[(i + 1) % n];
      const at = (t: number) => cubic(a, b, t);
      const dist = (t: number) => {
        const q = at(t);
        return Math.hypot(q.x - p.x, q.y - p.y);
      };
      const N = 48;
      let bt = 0;
      let bd = Infinity;
      for (let j = 0; j <= N; j++) {
        const d = dist(j / N);
        if (d < bd) {
          bd = d;
          bt = j / N;
        }
      }
      // Refine around the best sample.
      let lo = Math.max(0, bt - 1 / N);
      let hi = Math.min(1, bt + 1 / N);
      for (let r = 0; r < 24; r++) {
        const m1 = lo + (hi - lo) / 3;
        const m2 = hi - (hi - lo) / 3;
        if (dist(m1) < dist(m2)) hi = m2;
        else lo = m1;
      }
      const t = (lo + hi) / 2;
      const d = dist(t);
      if (d <= tolerance && (!best || d < best.dist)) {
        const q = at(t);
        best = { sub: s, seg: i, t, x: q.x, y: q.y, dist: d };
      }
    }
  });
  return best;
}

// ---- layer ↔ local coordinates ---------------------------------------------------------------

type Placement = Pick<Layer, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'scale'>;

/** Layer-local point → document point (the layer's rotation and scale about its centre). */
export function toWorld(l: Placement, p: Point): Point {
  const r = l.rotation * DEG;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const x = p.x * l.scale;
  const y = p.y * l.scale;
  return { x: l.x + l.width / 2 + x * cos - y * sin, y: l.y + l.height / 2 + x * sin + y * cos };
}

export function toLocal(l: Placement, p: Point): Point {
  const r = -l.rotation * DEG;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const dx = p.x - (l.x + l.width / 2);
  const dy = p.y - (l.y + l.height / 2);
  const s = l.scale || 1;
  return { x: (dx * cos - dy * sin) / s, y: (dx * sin + dy * cos) / s };
}

/** The outline exactly as drawn, in layer-local pixels (same mapping as tracePathData). */
export function localSegs(layer: ShapeLayer): Seg[] {
  const p = getParsedPath(layer.pathData);
  if (!p) return [];
  const inset = shapeInset(layer);
  const hw = Math.max(0.5, layer.width / 2 - inset);
  const hh = Math.max(0.5, layer.height / 2 - inset);
  const { x: bx, y: by, width: bw, height: bh } = p.bounds;
  const X = (x: number) => (bw > 1e-9 ? -hw + (x - bx) * ((2 * hw) / bw) : 0);
  const Y = (y: number) => (bh > 1e-9 ? -hh + (y - by) * ((2 * hh) / bh) : 0);
  return p.segs.map((s): Seg => {
    if (s[0] === 'M' || s[0] === 'L') return [s[0], X(s[1]), Y(s[2])];
    if (s[0] === 'C') return ['C', X(s[1]), Y(s[2]), X(s[3]), Y(s[4]), X(s[5]), Y(s[6])];
    return s;
  });
}

export function layerSubPaths(layer: ShapeLayer): SubPath[] {
  return toSubPaths(localSegs(layer));
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Writes edited local sub-paths back into the layer. `placed` is the layer as
 * shown at the playhead (keyframed position, rotation, scale) that the local
 * coordinates refer to. The box is refitted around the new outline; keyframed
 * X / Y tracks shift with it so the motion is unchanged. Returns null when no
 * drawable side is left.
 */
export function applySubPaths(raw: ShapeLayer, placed: ShapeLayer, subs: SubPath[]): ShapeLayer | null {
  const segs = fromSubPaths(subs);
  const b = pathBounds(segs);
  if (!b) return null;
  const inset = shapeInset(placed); // the inset the local coordinates were measured with
  const width = round2(Math.max(1, b.width + 2 * inset));
  const height = round2(Math.max(1, b.height + 2 * inset));
  const lc = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const c = toWorld(placed, lc);
  const dx = c.x - width / 2 - placed.x;
  const dy = c.y - height / 2 - placed.y;
  const shift = (track: Keyframe[] | undefined, d: number) => track?.map((k) => ({ ...k, value: round2((k.value as number) + d) }));
  const keyframes = { ...raw.keyframes };
  if (raw.keyframes.x?.length) keyframes.x = shift(raw.keyframes.x, dx);
  if (raw.keyframes.y?.length) keyframes.y = shift(raw.keyframes.y, dy);
  return {
    ...raw,
    shape: 'path',
    pathData: serializePath(segs, -lc.x, -lc.y),
    x: round2(raw.x + dx),
    y: round2(raw.y + dy),
    width,
    height,
    keyframes,
  };
}
