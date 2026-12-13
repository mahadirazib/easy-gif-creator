/**
 * SVG path data → a small normalised form (absolute M / L / C / Z only), plus
 * affine transforms, exact bounds and serialisation. Used to turn uploaded SVG
 * artwork into editable "custom path" shape layers. Pure code: runs in the
 * editor, the export worker and unit tests alike.
 */

export type Seg = ['M', number, number] | ['L', number, number] | ['C', number, number, number, number, number, number] | ['Z'];

/** 2D affine matrix [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f (same as SVG / DOMMatrix). */
export type Matrix = [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

// ---- parsing ------------------------------------------------------------------------

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const PARAMS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

class Reader {
  i = 0;
  constructor(readonly s: string) {}
  skip(): void {
    while (this.i < this.s.length && /[\s,]/.test(this.s[this.i])) this.i++;
  }
  done(): boolean {
    this.skip();
    return this.i >= this.s.length;
  }
  command(): string | null {
    this.skip();
    const ch = this.s[this.i];
    if (ch && PARAMS[ch.toUpperCase()] !== undefined) {
      this.i++;
      return ch;
    }
    return null;
  }
  hasNumber(): boolean {
    this.skip();
    NUMBER.lastIndex = this.i;
    return NUMBER.test(this.s);
  }
  number(): number | null {
    this.skip();
    NUMBER.lastIndex = this.i;
    const m = NUMBER.exec(this.s);
    if (!m) return null;
    this.i = NUMBER.lastIndex;
    return Number(m[0]);
  }
  /** Arc flags may be written without separators ("a1 1 0 01 5 5"). */
  flag(): number | null {
    this.skip();
    const ch = this.s[this.i];
    if (ch !== '0' && ch !== '1') return null;
    this.i++;
    return ch === '1' ? 1 : 0;
  }
}

/**
 * Parses SVG path data into absolute M/L/C/Z segments. Quadratic curves and arcs
 * become cubics. Like browsers, it renders everything up to the first error.
 */
export function parsePath(d: string): Seg[] {
  const out: Seg[] = [];
  const r = new Reader(d);
  let cx = 0;
  let cy = 0; // current point
  let sx = 0;
  let sy = 0; // sub-path start
  let lastCtrl: [number, number] | null = null; // for S
  let lastQuad: [number, number] | null = null; // for T
  let cmd: string | null = null;

  while (!r.done()) {
    const next = r.command();
    if (next) cmd = next;
    else if (!cmd || cmd === 'Z' || cmd === 'z') break; // numbers with no command
    if (!cmd) break;
    const upper: string = cmd.toUpperCase();
    const rel: boolean = cmd !== upper;

    if (upper === 'Z') {
      out.push(['Z']);
      cx = sx;
      cy = sy;
      lastCtrl = lastQuad = null;
      continue;
    }
    // Read one parameter group (commands repeat implicitly while numbers follow).
    let first = true;
    while (first || r.hasNumber()) {
      first = false;
      const p: number[] = [];
      for (let k = 0; k < PARAMS[upper]; k++) {
        const v = upper === 'A' && (k === 3 || k === 4) ? r.flag() : r.number();
        if (v === null || !Number.isFinite(v)) return out;
        p.push(v);
      }
      const ox = rel ? cx : 0;
      const oy = rel ? cy : 0;
      switch (upper) {
        case 'M': {
          cx = p[0] + ox;
          cy = p[1] + oy;
          sx = cx;
          sy = cy;
          out.push(['M', cx, cy]);
          // Further pairs after a moveto are linetos.
          cmd = rel ? 'l' : 'L';
          lastCtrl = lastQuad = null;
          break;
        }
        case 'L':
          cx = p[0] + ox;
          cy = p[1] + oy;
          out.push(['L', cx, cy]);
          lastCtrl = lastQuad = null;
          break;
        case 'H':
          cx = p[0] + ox;
          out.push(['L', cx, cy]);
          lastCtrl = lastQuad = null;
          break;
        case 'V':
          cy = p[0] + oy;
          out.push(['L', cx, cy]);
          lastCtrl = lastQuad = null;
          break;
        case 'C': {
          const [x1, y1, x2, y2, x, y] = [p[0] + ox, p[1] + oy, p[2] + ox, p[3] + oy, p[4] + ox, p[5] + oy];
          out.push(['C', x1, y1, x2, y2, x, y]);
          lastCtrl = [x2, y2];
          lastQuad = null;
          cx = x;
          cy = y;
          break;
        }
        case 'S': {
          const x1 = lastCtrl ? 2 * cx - lastCtrl[0] : cx;
          const y1 = lastCtrl ? 2 * cy - lastCtrl[1] : cy;
          const [x2, y2, x, y] = [p[0] + ox, p[1] + oy, p[2] + ox, p[3] + oy];
          out.push(['C', x1, y1, x2, y2, x, y]);
          lastCtrl = [x2, y2];
          lastQuad = null;
          cx = x;
          cy = y;
          break;
        }
        case 'Q': {
          const [qx, qy, x, y] = [p[0] + ox, p[1] + oy, p[2] + ox, p[3] + oy];
          out.push(quadToCubic(cx, cy, qx, qy, x, y));
          lastQuad = [qx, qy];
          lastCtrl = null;
          cx = x;
          cy = y;
          break;
        }
        case 'T': {
          const qx: number = lastQuad ? 2 * cx - lastQuad[0] : cx;
          const qy: number = lastQuad ? 2 * cy - lastQuad[1] : cy;
          const [x, y] = [p[0] + ox, p[1] + oy];
          out.push(quadToCubic(cx, cy, qx, qy, x, y));
          lastQuad = [qx, qy];
          lastCtrl = null;
          cx = x;
          cy = y;
          break;
        }
        case 'A': {
          const [x, y] = [p[5] + ox, p[6] + oy];
          out.push(...arcToCubics(cx, cy, p[0], p[1], p[2], p[3], p[4], x, y));
          lastCtrl = lastQuad = null;
          cx = x;
          cy = y;
          break;
        }
      }
      if (upper === 'M') break; // re-enter the loop so the implicit lineto is handled as 'L'
    }
  }
  return out;
}

function quadToCubic(x0: number, y0: number, qx: number, qy: number, x: number, y: number): Seg {
  return ['C', x0 + (2 / 3) * (qx - x0), y0 + (2 / 3) * (qy - y0), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y];
}

/** Elliptical arc (SVG endpoint form) → cubic Béziers, ≤ 90° each (SVG spec, appendix B.2.4). */
export function arcToCubics(x1: number, y1: number, rxIn: number, ryIn: number, angleDeg: number, largeArc: number, sweep: number, x2: number, y2: number): Seg[] {
  if (x1 === x2 && y1 === y2) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return [['L', x2, y2]];
  const phi = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  // Scale up radii that are too small to reach.
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let coef = Math.sqrt(Math.max(0, num / den));
  if (largeArc === sweep) coef = -coef;
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;

  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;

  const n = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
  const step = delta / n;
  const k = (4 / 3) * Math.tan(step / 4);
  const point = (t: number) => {
    const ex = rx * Math.cos(t);
    const ey = ry * Math.sin(t);
    return [cx + cos * ex - sin * ey, cy + sin * ex + cos * ey];
  };
  const deriv = (t: number) => {
    const ex = -rx * Math.sin(t);
    const ey = ry * Math.cos(t);
    return [cos * ex - sin * ey, sin * ex + cos * ey];
  };
  const out: Seg[] = [];
  let t = theta1;
  for (let i = 0; i < n; i++) {
    const t2 = t + step;
    const [ax, ay] = point(t);
    const [bx, by] = i === n - 1 ? [x2, y2] : point(t2);
    const [dax, day] = deriv(t);
    const [dbx, dby] = deriv(t2);
    out.push(['C', ax + k * dax, ay + k * day, bx - k * dbx, by - k * dby, bx, by]);
    t = t2;
  }
  return out;
}

// ---- matrices ---------------------------------------------------------------------------

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function applyMatrix(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** How much the matrix scales lengths on average (for stroke widths, font sizes). */
export function matrixScale(m: Matrix): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

/** Parses an SVG `transform` attribute (matrix, translate, scale, rotate, skewX, skewY). */
export function parseTransform(s: string | null | undefined): Matrix {
  let m: Matrix = IDENTITY;
  if (!s) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(s))) {
    const args = (match[2].match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? []).map(Number);
    let t: Matrix | null = null;
    switch (match[1]) {
      case 'matrix':
        if (args.length >= 6) t = [args[0], args[1], args[2], args[3], args[4], args[5]];
        break;
      case 'translate':
        t = [1, 0, 0, 1, args[0] ?? 0, args[1] ?? 0];
        break;
      case 'scale':
        t = [args[0] ?? 1, 0, 0, args[1] ?? args[0] ?? 1, 0, 0];
        break;
      case 'rotate': {
        const a = ((args[0] ?? 0) * Math.PI) / 180;
        const r: Matrix = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
        if (args.length >= 3) t = multiply(multiply([1, 0, 0, 1, args[1], args[2]], r), [1, 0, 0, 1, -args[1], -args[2]]);
        else t = r;
        break;
      }
      case 'skewX':
        t = [1, 0, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case 'skewY':
        t = [1, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
    }
    if (t && t.every(Number.isFinite)) m = multiply(m, t);
  }
  return m;
}

export function transformPath(segs: Seg[], m: Matrix): Seg[] {
  return segs.map((s): Seg => {
    switch (s[0]) {
      case 'M':
      case 'L': {
        const [x, y] = applyMatrix(m, s[1], s[2]);
        return [s[0], x, y];
      }
      case 'C': {
        const [x1, y1] = applyMatrix(m, s[1], s[2]);
        const [x2, y2] = applyMatrix(m, s[3], s[4]);
        const [x, y] = applyMatrix(m, s[5], s[6]);
        return ['C', x1, y1, x2, y2, x, y];
      }
      default:
        return s;
    }
  });
}

// ---- bounds -----------------------------------------------------------------------------

/** Values of t in (0,1) where a cubic's coordinate has a local extremum. */
function cubicExtrema(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  const out: number[] = [];
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) out.push(-c / b);
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      out.push((-b + sq) / (2 * a), (-b - sq) / (2 * a));
    }
  }
  return out.filter((t) => t > 0 && t < 1);
}

function cubicAt(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

/** Exact bounding box of the drawn outline (curve extrema, not control points). */
export function pathBounds(segs: Seg[]): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let drawn = false;
  for (const s of segs) {
    switch (s[0]) {
      case 'M':
        cx = sx = s[1];
        cy = sy = s[2];
        break;
      case 'L':
        add(cx, cy);
        add(s[1], s[2]);
        cx = s[1];
        cy = s[2];
        drawn = true;
        break;
      case 'C': {
        add(cx, cy);
        add(s[5], s[6]);
        for (const t of cubicExtrema(cx, s[1], s[3], s[5])) add(cubicAt(cx, s[1], s[3], s[5], t), cubicAt(cy, s[2], s[4], s[6], t));
        for (const t of cubicExtrema(cy, s[2], s[4], s[6])) add(cubicAt(cx, s[1], s[3], s[5], t), cubicAt(cy, s[2], s[4], s[6], t));
        cx = s[5];
        cy = s[6];
        drawn = true;
        break;
      }
      case 'Z':
        cx = sx;
        cy = sy;
        break;
    }
  }
  if (!drawn || !Number.isFinite(minX)) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

// ---- serialisation & cache ------------------------------------------------------------------

function fmt(n: number): string {
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
}

/** Absolute path data, translated by (dx, dy), coordinates rounded to 0.01. */
export function serializePath(segs: Seg[], dx = 0, dy = 0): string {
  const parts: string[] = [];
  for (const s of segs) {
    if (s[0] === 'Z') parts.push('Z');
    else if (s[0] === 'C') parts.push(`C${fmt(s[1] + dx)} ${fmt(s[2] + dy)} ${fmt(s[3] + dx)} ${fmt(s[4] + dy)} ${fmt(s[5] + dx)} ${fmt(s[6] + dy)}`);
    else parts.push(`${s[0]}${fmt(s[1] + dx)} ${fmt(s[2] + dy)}`);
  }
  return parts.join('');
}

export interface ParsedPath {
  segs: Seg[];
  bounds: Bounds;
}

const cache = new Map<string, ParsedPath | null>();

/** Parsed + measured path data, memoised (paths are re-drawn every frame). */
export function getParsedPath(d: string): ParsedPath | null {
  let hit = cache.get(d);
  if (hit !== undefined) return hit;
  const segs = parsePath(d);
  const bounds = pathBounds(segs);
  hit = bounds ? { segs, bounds } : null;
  if (cache.size > 2000) cache.clear();
  cache.set(d, hit);
  return hit;
}

type Tracer = { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; bezierCurveTo(a: number, b: number, c: number, d: number, e: number, f: number): void; closePath(): void };

/** Traces path data scaled into the box [-hw, hw] × [-hh, hh]. */
export function tracePathData(ctx: Tracer, d: string, hw: number, hh: number): void {
  const p = getParsedPath(d);
  if (!p) return;
  const { x: bx, y: by, width: bw, height: bh } = p.bounds;
  // A flat path (e.g. a horizontal line) keeps its zero extent centred.
  const sx = bw > 1e-9 ? (2 * hw) / bw : 0;
  const sy = bh > 1e-9 ? (2 * hh) / bh : 0;
  const X = (x: number) => (bw > 1e-9 ? -hw + (x - bx) * sx : 0);
  const Y = (y: number) => (bh > 1e-9 ? -hh + (y - by) * sy : 0);
  for (const s of p.segs) {
    if (s[0] === 'M') ctx.moveTo(X(s[1]), Y(s[2]));
    else if (s[0] === 'L') ctx.lineTo(X(s[1]), Y(s[2]));
    else if (s[0] === 'C') ctx.bezierCurveTo(X(s[1]), Y(s[2]), X(s[3]), Y(s[4]), X(s[5]), Y(s[6]));
    else ctx.closePath();
  }
}
