import { describe, expect, it } from 'vitest';
import { findBox, inspectVideo, muxVideo, readBoxes } from './isoMuxer';
import { videoSize } from './exportVideo';

const sample = (n: number, fill: number, key = true) => ({ data: new Uint8Array(n).fill(fill), duration: 1000, key });

describe('muxVideo', () => {
  it('writes a QuickTime PNG movie that reads back sample by sample', () => {
    const bytes = muxVideo({ container: 'mov', width: 320, height: 240, timescale: 15000, codec: { kind: 'png' } }, [sample(10, 1), sample(20, 2), sample(5, 3)]);
    expect(readBoxes(bytes).map((b) => b.type)).toEqual(['ftyp', 'mdat', 'moov']);
    const v = inspectVideo(bytes);
    expect(v).toMatchObject({ brand: 'qt  ', codec: 'png ', width: 320, height: 240, timescale: 15000, duration: 3000, sampleCount: 3, keyFrames: 3 });
    expect(v.samples.map((s) => [s.length, s[0]])).toEqual([
      [10, 1],
      [20, 2],
      [5, 3],
    ]);
    // 32-bit depth = alpha channel.
    const stsd = findBox(bytes, 'moov/trak/mdia/minf/stbl/stsd')!;
    const entry = stsd.body + 8 + 8;
    expect((bytes[entry + 74] << 8) | bytes[entry + 75]).toBe(32);
  });

  it('writes an MP4 with avcC, sync-sample table and exact duration', () => {
    const avcC = new Uint8Array([1, 0x64, 0, 0x28, 0xff]);
    const bytes = muxVideo({ container: 'mp4', width: 500, height: 500, timescale: 30000, codec: { kind: 'avc', avcC } }, [sample(100, 9), sample(30, 8, false), sample(30, 7, false), sample(90, 6)]);
    const v = inspectVideo(bytes);
    expect(v).toMatchObject({ brand: 'isom', codec: 'avc1', width: 500, height: 500, duration: 4000, sampleCount: 4, keyFrames: 2 });
    expect(findBox(bytes, 'moov/trak/mdia/minf/stbl/stss')).not.toBeNull();
    // mvhd duration in ms: 4000 / 30000 s.
    const mvhd = findBox(bytes, 'moov/mvhd')!;
    expect(new DataView(bytes.buffer).getUint32(mvhd.body + 16)).toBe(133);
  });

  it('refuses an empty video', () => {
    expect(() => muxVideo({ container: 'mov', width: 1, height: 1, timescale: 1, codec: { kind: 'png' } }, [])).toThrow();
  });
});

describe('videoSize', () => {
  it('rounds MP4 to even dimensions only', () => {
    expect(videoSize({ width: 301, height: 151 }, 1, 'mp4')).toEqual({ width: 302, height: 152 });
    expect(videoSize({ width: 301, height: 151 }, 1, 'mov')).toEqual({ width: 301, height: 151 });
    expect(videoSize({ width: 500, height: 500 }, 0.5, 'mp4')).toEqual({ width: 250, height: 250 });
  });
});
