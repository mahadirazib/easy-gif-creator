import { describe, expect, it } from 'vitest';
import { GifBuilder, frameDelaysCs, loopCountToRepeat } from './gifBuilder';
import { inspectGif } from './gifInspect';

function solidFrame(w: number, h: number, rgba: [number, number, number, number]): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return data;
}

function gradientFrame(w: number, h: number, shift: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = (x * 8 + shift) % 256;
      data[i + 1] = (y * 8) % 256;
      data[i + 2] = shift % 256;
      data[i + 3] = 255;
    }
  return data;
}

describe('frameDelaysCs', () => {
  it('keeps total duration exact for fractional delays', () => {
    const d = frameDelaysCs(90, 30); // 3s at 30fps
    expect(d.reduce((a, b) => a + b, 0)).toBe(300);
    expect(new Set(d)).toEqual(new Set([3, 4]));
  });
  it('handles integer delays', () => {
    expect(frameDelaysCs(10, 10)).toEqual(Array(10).fill(10));
  });
  it('24fps sums correctly', () => {
    expect(frameDelaysCs(48, 24).reduce((a, b) => a + b, 0)).toBe(200);
  });
});

describe('loopCountToRepeat', () => {
  it('maps play counts to NETSCAPE repeat values', () => {
    expect(loopCountToRepeat(0)).toBe(0);
    expect(loopCountToRepeat(1)).toBe(-1);
    expect(loopCountToRepeat(3)).toBe(2);
  });
});

describe('GifBuilder', () => {
  it('produces a valid looping animated GIF', () => {
    const b = new GifBuilder({ width: 32, height: 24, quality: 'high', loopCount: 0, transparent: false });
    for (let i = 0; i < 5; i++) b.addFrame(gradientFrame(32, 24, i * 40), 7);
    const bytes = b.finish();
    const info = inspectGif(bytes);
    expect(info.version).toBe('GIF89a');
    expect(info.width).toBe(32);
    expect(info.height).toBe(24);
    expect(info.frameCount).toBe(5);
    expect(info.loopCount).toBe(0);
    expect(info.frames.every((f) => f.delayCs === 7)).toBe(true);
    expect(info.frames.every((f) => f.width === 32 && f.height === 24)).toBe(true);
    expect(new Set(info.frames.map((f) => f.hash)).size).toBe(5);
    expect(bytes[bytes.length - 1]).toBe(0x3b);
  });

  it('omits the loop extension when playing once and encodes repeat counts', () => {
    const once = new GifBuilder({ width: 4, height: 4, quality: 'low', loopCount: 1, transparent: false });
    once.addFrame(solidFrame(4, 4, [255, 0, 0, 255]), 10);
    once.addFrame(solidFrame(4, 4, [0, 0, 255, 255]), 10);
    expect(inspectGif(once.finish()).loopCount).toBeNull();

    const thrice = new GifBuilder({ width: 4, height: 4, quality: 'low', loopCount: 3, transparent: false });
    thrice.addFrame(solidFrame(4, 4, [255, 0, 0, 255]), 10);
    expect(inspectGif(thrice.finish()).loopCount).toBe(2);
  });

  it('marks transparency when requested', () => {
    const b = new GifBuilder({ width: 8, height: 8, quality: 'best', loopCount: 0, transparent: true });
    const frame = solidFrame(8, 8, [0, 0, 0, 0]);
    frame.set([255, 0, 0, 255], 0);
    b.addFrame(frame, 10);
    b.addFrame(solidFrame(8, 8, [0, 0, 0, 0]), 10); // fully transparent frame
    const info = inspectGif(b.finish());
    expect(info.frameCount).toBe(2);
    expect(info.frames.every((f) => f.transparent)).toBe(true);
  });

  it('rejects frames with the wrong size', () => {
    const b = new GifBuilder({ width: 4, height: 4, quality: 'high', loopCount: 0, transparent: false });
    expect(() => b.addFrame(new Uint8ClampedArray(10), 10)).toThrow();
  });

  it('accepts subarray views with a byte offset', () => {
    const big = new Uint8ClampedArray(4 * 4 * 4 + 8);
    const view = big.subarray(8);
    const b = new GifBuilder({ width: 4, height: 4, quality: 'high', loopCount: 0, transparent: false });
    b.addFrame(view, 10);
    expect(inspectGif(b.finish()).frameCount).toBe(1);
  });
});

describe('inspectGif', () => {
  it('rejects non-GIF data', () => {
    expect(() => inspectGif(new Uint8Array([1, 2, 3, 4, 5, 6, 7]))).toThrow(/Not a GIF/);
  });
});
