import { GIFEncoder, applyPalette, quantize, type ColorFormat, type Encoder, type Palette } from 'gifenc';

export type GifQuality = 'low' | 'medium' | 'high' | 'best';

export const QUALITY_SETTINGS: Record<GifQuality, { colors: number; format: ColorFormat; label: string }> = {
  low: { colors: 64, format: 'rgb444', label: 'Low (smaller file)' },
  medium: { colors: 128, format: 'rgb444', label: 'Medium' },
  high: { colors: 256, format: 'rgb565', label: 'High' },
  best: { colors: 256, format: 'rgb565', label: 'Best' },
};

export interface GifBuilderOptions {
  width: number;
  height: number;
  quality: GifQuality;
  /** 0 = loop forever, N = play N times in total. */
  loopCount: number;
  /** Encode alpha < 128 as GIF transparency. */
  transparent: boolean;
}

/** GIF delays are in centiseconds; distribute rounding so the total duration stays exact. */
export function frameDelaysCs(count: number, fps: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    out.push(Math.max(2, Math.round(((i + 1) * 100) / fps) - Math.round((i * 100) / fps)));
  }
  return out;
}

/** Maps "play N times" onto the NETSCAPE2.0 repeat field gifenc expects (-1 = no extension). */
export function loopCountToRepeat(loopCount: number): number {
  if (loopCount <= 0) return 0;
  if (loopCount === 1) return -1;
  return Math.min(65535, loopCount - 1);
}

/**
 * Incremental GIF builder: feed RGBA frames one by one, then call finish().
 * Each frame gets its own optimised palette for the best colour fidelity.
 */
export class GifBuilder {
  private readonly encoder: Encoder;
  private readonly opts: GifBuilderOptions;
  private frames = 0;

  constructor(opts: GifBuilderOptions) {
    this.opts = opts;
    this.encoder = GIFEncoder({ initialCapacity: opts.width * opts.height * 4 });
  }

  get frameCount(): number {
    return this.frames;
  }

  addFrame(rgba: Uint8Array | Uint8ClampedArray, delayCs: number): void {
    const { width, height, quality, transparent } = this.opts;
    if (rgba.length !== width * height * 4) {
      throw new Error(`Frame has ${rgba.length} bytes, expected ${width * height * 4}`);
    }
    const q = QUALITY_SETTINGS[quality];
    const pixels = new Uint8Array(rgba.buffer.slice(rgba.byteOffset, rgba.byteOffset + rgba.byteLength));

    let palette: Palette;
    let index: Uint8Array;
    let transparentIndex = -1;

    if (transparent) {
      const opaque = collectOpaque(pixels);
      palette = opaque.length > 0 ? quantize(opaque, q.colors - 1, { format: q.format }) : [[0, 0, 0]];
      index = applyPalette(pixels, palette, q.format);
      transparentIndex = palette.length;
      palette = [...palette, [0, 0, 0]];
      for (let i = 0, p = 3; i < index.length; i++, p += 4) {
        if (pixels[p] < 128) index[i] = transparentIndex;
      }
    } else {
      // Force opaque so alpha can never influence the palette.
      for (let p = 3; p < pixels.length; p += 4) pixels[p] = 255;
      palette = quantize(pixels, q.colors, { format: q.format });
      index = applyPalette(pixels, palette, q.format);
    }

    this.encoder.writeFrame(index, width, height, {
      palette,
      delay: delayCs * 10,
      repeat: this.frames === 0 ? loopCountToRepeat(this.opts.loopCount) : undefined,
      transparent: transparentIndex >= 0,
      transparentIndex: transparentIndex >= 0 ? transparentIndex : 0,
      // Restore to background between frames so transparent areas don't smear.
      dispose: transparent ? 2 : 1,
    });
    this.frames++;
  }

  finish(): Uint8Array {
    this.encoder.finish();
    return this.encoder.bytes();
  }
}

function collectOpaque(pixels: Uint8Array): Uint8Array {
  let n = 0;
  for (let p = 3; p < pixels.length; p += 4) if (pixels[p] >= 128) n++;
  const out = new Uint8Array(n * 4);
  for (let p = 0, o = 0; p < pixels.length; p += 4) {
    if (pixels[p + 3] >= 128) {
      out[o] = pixels[p];
      out[o + 1] = pixels[p + 1];
      out[o + 2] = pixels[p + 2];
      out[o + 3] = 255;
      o += 4;
    }
  }
  return out;
}
