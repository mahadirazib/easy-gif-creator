/**
 * Minimal ISO-BMFF / QuickTime writer for a single video track. Produces:
 *  - `.mp4` with H.264 samples (from WebCodecs `VideoEncoder`, `avcC` config), and
 *  - `.mov` with PNG samples (QuickTime "png " codec, 32-bit depth → keeps alpha).
 * Layout: ftyp · mdat (all samples, one chunk) · moov. No dependencies, so it
 * runs anywhere (main thread, worker, unit tests).
 */

export type Container = 'mp4' | 'mov';

export interface MuxSample {
  data: Uint8Array;
  /** In `timescale` ticks. */
  duration: number;
  /** Sync sample (key frame). PNG frames are all key frames. */
  key: boolean;
}

export interface MuxOptions {
  container: Container;
  width: number;
  height: number;
  /** Ticks per second for sample durations. */
  timescale: number;
  codec: { kind: 'avc'; avcC: Uint8Array } | { kind: 'png' };
}

const enc = new TextEncoder();

function u16(n: number): number[] {
  return [(n >>> 8) & 0xff, n & 0xff];
}
function u32(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}
function fourcc(s: string): number[] {
  return [...enc.encode(s.padEnd(4, ' ').slice(0, 4))];
}

type Part = Uint8Array | number[];

function concat(parts: Part[]): Uint8Array {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function box(type: string, ...parts: Part[]): Uint8Array {
  const body = concat(parts);
  return concat([u32(body.length + 8), fourcc(type), body]);
}

function fullBox(type: string, version: number, flags: number, ...parts: Part[]): Uint8Array {
  return box(type, [version, (flags >> 16) & 0xff, (flags >> 8) & 0xff, flags & 0xff], ...parts);
}

const MATRIX = [...u32(0x00010000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x00010000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x40000000)];

function sampleEntry(o: MuxOptions): Uint8Array {
  const png = o.codec.kind === 'png';
  const name = png ? 'PNG' : 'AVC Coding';
  const compressor = new Array(32).fill(0);
  compressor[0] = name.length;
  enc.encode(name).forEach((b, i) => (compressor[i + 1] = b));
  const fields: Part[] = [
    new Array(6).fill(0),
    u16(1), // data reference index
    u16(0),
    u16(0), // version / revision
    png ? fourcc('appl') : u32(0), // vendor
    u32(0), // temporal quality
    u32(png ? 1024 : 0), // spatial quality (lossless for PNG)
    u16(o.width),
    u16(o.height),
    u32(0x00480000), // 72 dpi
    u32(0x00480000),
    u32(0),
    u16(1), // frames per sample
    compressor,
    u16(png ? 32 : 24), // depth: 32 = with alpha
    u16(0xffff), // colour table id: none
  ];
  if (o.codec.kind === 'avc') fields.push(box('avcC', o.codec.avcC));
  return box(png ? 'png ' : 'avc1', ...fields);
}

/** Run-length encoded sample durations. */
function sttsEntries(samples: MuxSample[]): number[] {
  const runs: [number, number][] = [];
  for (const s of samples) {
    const last = runs[runs.length - 1];
    if (last && last[1] === s.duration) last[0]++;
    else runs.push([1, s.duration]);
  }
  return [...u32(runs.length), ...runs.flatMap(([n, d]) => [...u32(n), ...u32(d)])];
}

export function muxVideo(o: MuxOptions, samples: MuxSample[]): Uint8Array {
  if (samples.length === 0) throw new Error('No frames to write.');
  const mov = o.container === 'mov';
  const ftyp = mov ? box('ftyp', fourcc('qt  '), u32(0x20050300), fourcc('qt  ')) : box('ftyp', fourcc('isom'), u32(0x200), fourcc('isom'), fourcc('iso2'), fourcc('avc1'), fourcc('mp41'));
  const dataSize = samples.reduce((n, s) => n + s.data.length, 0);
  if (dataSize + 8 > 0xffffffff) throw new Error('The video is too large (over 4 GB). Try a smaller size or frame rate.');
  const mdatHeader = concat([u32(dataSize + 8), fourcc('mdat')]);
  const dataOffset = ftyp.length + mdatHeader.length;

  const mediaDuration = samples.reduce((n, s) => n + s.duration, 0);
  const movieScale = 1000;
  const movieDuration = Math.round((mediaDuration / o.timescale) * movieScale);
  const allKey = samples.every((s) => s.key);

  const stbl = box(
    'stbl',
    fullBox('stsd', 0, 0, u32(1), sampleEntry(o)),
    fullBox('stts', 0, 0, sttsEntries(samples)),
    ...(allKey ? [] : [fullBox('stss', 0, 0, u32(samples.filter((s) => s.key).length), ...samples.flatMap((s, i) => (s.key ? [u32(i + 1)] : [])))]),
    fullBox('stsc', 0, 0, u32(1), u32(1), u32(samples.length), u32(1)),
    fullBox('stsz', 0, 0, u32(0), u32(samples.length), ...samples.map((s) => u32(s.data.length))),
    fullBox('stco', 0, 0, u32(1), u32(dataOffset)),
  );
  const minf = box(
    'minf',
    fullBox('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0)),
    box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))),
    stbl,
  );
  const mdia = box(
    'mdia',
    fullBox('mdhd', 0, 0, u32(0), u32(0), u32(o.timescale), u32(mediaDuration), u16(0x55c4) /* 'und' */, u16(0)),
    fullBox('hdlr', 0, 0, mov ? fourcc('mhlr') : u32(0), fourcc('vide'), new Array(12).fill(0), [...enc.encode('VideoHandler'), 0]),
    minf,
  );
  const tkhd = fullBox(
    'tkhd',
    0,
    3, // enabled | in movie
    u32(0),
    u32(0),
    u32(1), // track id
    u32(0),
    u32(movieDuration),
    new Array(8).fill(0),
    u16(0),
    u16(0),
    u16(0),
    u16(0),
    MATRIX,
    u32(o.width * 0x10000),
    u32(o.height * 0x10000),
  );
  const mvhd = fullBox('mvhd', 0, 0, u32(0), u32(0), u32(movieScale), u32(movieDuration), u32(0x00010000), u16(0x0100), new Array(10).fill(0), MATRIX, new Array(24).fill(0), u32(2));
  const moov = box('moov', mvhd, box('trak', tkhd, mdia));

  const out = new Uint8Array(dataOffset + dataSize + moov.length);
  out.set(ftyp, 0);
  out.set(mdatHeader, ftyp.length);
  let o2 = dataOffset;
  for (const s of samples) {
    out.set(s.data, o2);
    o2 += s.data.length;
  }
  out.set(moov, o2);
  return out;
}

// ---- reading (used by tests to verify exports) -------------------------------------------------

export interface BoxInfo {
  type: string;
  start: number;
  size: number;
  /** Offset of the payload (after the 8-byte header). */
  body: number;
}

export function readBoxes(bytes: Uint8Array, start = 0, end = bytes.length): BoxInfo[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: BoxInfo[] = [];
  let o = start;
  while (o + 8 <= end) {
    const size = view.getUint32(o);
    const type = String.fromCharCode(bytes[o + 4], bytes[o + 5], bytes[o + 6], bytes[o + 7]);
    if (size < 8 || o + size > end) break;
    out.push({ type, start: o, size, body: o + 8 });
    o += size;
  }
  return out;
}

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'dinf']);
const FULL_HEADERS: Record<string, number> = { stsd: 8 }; // version/flags + entry count before child boxes

/** Finds the first box at a path like 'moov/trak/mdia/minf/stbl/stsz'. */
export function findBox(bytes: Uint8Array, path: string): BoxInfo | null {
  let scope = { start: 0, end: bytes.length };
  let found: BoxInfo | null = null;
  for (const type of path.split('/')) {
    found = readBoxes(bytes, scope.start, scope.end).find((b) => b.type === type) ?? null;
    if (!found) return null;
    const skip = CONTAINERS.has(type) ? 0 : (FULL_HEADERS[type] ?? 0);
    scope = { start: found.body + skip, end: found.start + found.size };
  }
  return found;
}

export interface VideoSummary {
  brand: string;
  codec: string;
  width: number;
  height: number;
  timescale: number;
  duration: number;
  sampleCount: number;
  keyFrames: number;
  /** Raw bytes of each sample (from stco/stsz; single chunk). */
  samples: Uint8Array[];
}

/** Parses what `muxVideo` writes (single track, single chunk). */
export function inspectVideo(bytes: Uint8Array): VideoSummary {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const need = (p: string) => {
    const b = findBox(bytes, p);
    if (!b) throw new Error(`Missing ${p}`);
    return b;
  };
  const ftyp = need('ftyp');
  const brand = String.fromCharCode(...bytes.slice(ftyp.body, ftyp.body + 4));
  const stbl = 'moov/trak/mdia/minf/stbl';
  const stsd = need(`${stbl}/stsd`);
  const entry = readBoxes(bytes, stsd.body + 8, stsd.start + stsd.size)[0];
  const mdhd = need('moov/trak/mdia/mdhd');
  const stsz = need(`${stbl}/stsz`);
  const count = view.getUint32(stsz.body + 8);
  const sizes = Array.from({ length: count }, (_, i) => view.getUint32(stsz.body + 12 + i * 4));
  const offset = view.getUint32(need(`${stbl}/stco`).body + 8);
  const stss = findBox(bytes, `${stbl}/stss`);
  const samples: Uint8Array[] = [];
  let o = offset;
  for (const s of sizes) {
    samples.push(bytes.slice(o, o + s));
    o += s;
  }
  return {
    brand,
    codec: entry.type,
    width: view.getUint16(entry.body + 24),
    height: view.getUint16(entry.body + 26),
    timescale: view.getUint32(mdhd.body + 12),
    duration: view.getUint32(mdhd.body + 16),
    sampleCount: count,
    keyFrames: stss ? view.getUint32(stss.body + 4) : count,
    samples,
  };
}
