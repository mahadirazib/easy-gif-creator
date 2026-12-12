/**
 * Minimal GIF89a structure parser. Used to verify exports (dimensions, frame
 * count, delays, loop count) without decoding pixels.
 */

export interface GifFrameInfo {
  left: number;
  top: number;
  width: number;
  height: number;
  delayCs: number;
  transparent: boolean;
  hasLocalPalette: boolean;
  /** FNV-1a hash of the frame's palette + compressed data — differs when frames differ. */
  hash: number;
}

export interface GifInfo {
  version: string;
  width: number;
  height: number;
  frameCount: number;
  /** null = no NETSCAPE extension (plays once); 0 = forever; N = extra repeats. */
  loopCount: number | null;
  totalDurationCs: number;
  frames: GifFrameInfo[];
}

export function inspectGif(bytes: Uint8Array): GifInfo {
  const sig = String.fromCharCode(...bytes.subarray(0, 6));
  if (sig !== 'GIF89a' && sig !== 'GIF87a') throw new Error(`Not a GIF (signature ${JSON.stringify(sig)})`);
  let p = 6;
  const u16 = (o: number) => bytes[o] | (bytes[o + 1] << 8);
  const width = u16(p);
  const height = u16(p + 2);
  const packed = bytes[p + 4];
  p += 7;
  if (packed & 0x80) p += 3 * (1 << ((packed & 7) + 1));

  const frames: GifFrameInfo[] = [];
  let loopCount: number | null = null;
  let pendingDelay = 0;
  let pendingTransparent = false;

  const skipSubBlocks = (hash?: { h: number }) => {
    while (p < bytes.length) {
      const size = bytes[p++];
      if (size === 0) return;
      if (hash) for (let i = 0; i < size; i++) hash.h = fnv(hash.h, bytes[p + i]);
      p += size;
    }
    throw new Error('Unexpected end of GIF data');
  };

  for (;;) {
    if (p >= bytes.length) throw new Error('GIF is missing its trailer');
    const block = bytes[p++];
    if (block === 0x3b) break;
    if (block === 0x21) {
      const label = bytes[p++];
      if (label === 0xf9) {
        const size = bytes[p];
        const flags = bytes[p + 1];
        pendingDelay = u16(p + 2);
        pendingTransparent = (flags & 1) === 1;
        p += 1 + size;
        skipSubBlocks();
      } else if (label === 0xff) {
        const size = bytes[p];
        const id = String.fromCharCode(...bytes.subarray(p + 1, p + 1 + size));
        p += 1 + size;
        if (id.startsWith('NETSCAPE2.0') && bytes[p] >= 3 && bytes[p + 1] === 1) {
          loopCount = u16(p + 2);
        }
        skipSubBlocks();
      } else {
        skipSubBlocks();
      }
    } else if (block === 0x2c) {
      const left = u16(p);
      const top = u16(p + 2);
      const w = u16(p + 4);
      const h = u16(p + 6);
      const flags = bytes[p + 8];
      p += 9;
      const hash = { h: 0x811c9dc5 };
      const hasLocalPalette = (flags & 0x80) !== 0;
      if (hasLocalPalette) {
        const len = 3 * (1 << ((flags & 7) + 1));
        for (let i = 0; i < len; i++) hash.h = fnv(hash.h, bytes[p + i]);
        p += len;
      }
      p += 1; // LZW minimum code size
      skipSubBlocks(hash);
      frames.push({ left, top, width: w, height: h, delayCs: pendingDelay, transparent: pendingTransparent, hasLocalPalette, hash: hash.h >>> 0 });
      pendingDelay = 0;
      pendingTransparent = false;
    } else {
      throw new Error(`Unknown GIF block 0x${block.toString(16)} at ${p - 1}`);
    }
  }

  return {
    version: sig,
    width,
    height,
    frameCount: frames.length,
    loopCount,
    totalDurationCs: frames.reduce((s, f) => s + f.delayCs, 0),
    frames,
  };
}

function fnv(h: number, byte: number): number {
  return Math.imul(h ^ byte, 0x01000193);
}
