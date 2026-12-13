/**
 * Video export. Frames come from the same `renderFrame` as the preview and the GIF.
 *  - MP4: H.264 via the browser's WebCodecs `VideoEncoder`. No alpha channel in
 *    H.264, so transparent areas are flattened onto a matte colour.
 *  - MOV: QuickTime with the PNG codec — lossless and keeps full transparency
 *    (opens in After Effects, Premiere, DaVinci Resolve, Final Cut, ffmpeg…).
 * Both are written by our own muxer (lib/isoMuxer.ts).
 */
import type { GifDocument } from '../types/document';
import { documentImageSources, frameTimes, renderFrame } from '../engine/renderer';
import { preloadImages } from '../engine/imageCache';
import { muxVideo, type MuxSample } from './isoMuxer';
import { ExportCancelled, type ExportProgress } from './exportGif';

export type VideoFormat = 'mp4' | 'mov';
export type VideoQuality = 'low' | 'medium' | 'high';

export const VIDEO_QUALITY_LABELS: Record<VideoQuality, string> = {
  low: 'Low (smallest file)',
  medium: 'Medium',
  high: 'High (best quality)',
};

/** Approximate bits per pixel per frame for H.264. */
const BITS_PER_PIXEL: Record<VideoQuality, number> = { low: 0.06, medium: 0.12, high: 0.25 };

export interface VideoExportOptions {
  format: VideoFormat;
  fps: number;
  scale: number;
  /** MP4 only. */
  quality?: VideoQuality;
  /** MP4 only: colour shown where the animation is transparent. */
  matte?: string;
  signal?: AbortSignal;
  onProgress?: (p: ExportProgress) => void;
}

export const VIDEO_MIME: Record<VideoFormat, string> = { mp4: 'video/mp4', mov: 'video/quicktime' };

/** Output size: H.264 (4:2:0) needs even dimensions. */
export function videoSize(doc: Pick<GifDocument, 'width' | 'height'>, scale: number, format: VideoFormat): { width: number; height: number } {
  let width = Math.max(1, Math.round(doc.width * scale));
  let height = Math.max(1, Math.round(doc.height * scale));
  if (format === 'mp4') {
    width += width % 2;
    height += height % 2;
  }
  return { width, height };
}

/** Smallest H.264 level whose frame-size limit fits (macroblocks per frame). */
function levelFor(width: number, height: number): string {
  const mbs = Math.ceil(width / 16) * Math.ceil(height / 16);
  if (mbs <= 3600) return '1f'; // 3.1
  if (mbs <= 8192) return '28'; // 4.0
  if (mbs <= 22080) return '32'; // 5.0
  if (mbs <= 36864) return '33'; // 5.1
  return '3c'; // 6.0
}

/** A supported H.264 codec string for this size, or null when the browser can't encode MP4. */
export async function findMp4Codec(width: number, height: number, fps: number): Promise<string | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  const level = levelFor(width, height);
  for (const profile of ['6400', '4d00', '42e0', '4200']) {
    const codec = `avc1.${profile}${level}`;
    try {
      const { supported } = await VideoEncoder.isConfigSupported({ codec, width, height, framerate: fps, bitrate: 1_000_000, avc: { format: 'avc' } });
      if (supported) return codec;
    } catch {
      // try the next profile
    }
  }
  return null;
}

const nextTick = () => new Promise<void>((r) => setTimeout(r, 0));

export async function exportVideo(doc: GifDocument, opts: VideoExportOptions): Promise<Blob> {
  const { signal, onProgress, fps, format } = opts;
  const { width, height } = videoSize(doc, opts.scale, format);
  const times = frameTimes(doc.duration, fps);
  const total = times.length;
  let rendered = 0;
  let encoded = 0;
  const report = (phase: ExportProgress['phase']) => onProgress?.({ phase, rendered, encoded, total, ratio: phase === 'done' ? 1 : (rendered * 0.4 + encoded * 0.6) / total });

  report('preparing');
  await preloadImages(documentImageSources(doc));
  if (signal?.aborted) throw new ExportCancelled();

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available in this browser.');
  const matte = opts.matte ?? (doc.background.type === 'transparent' ? '#ffffff' : doc.background.color);
  const draw = (i: number) => {
    renderFrame(ctx, doc, times[i], { scale: opts.scale });
    if (format === 'mp4') {
      // H.264 has no alpha: put the matte behind anything transparent (incl. the even-size padding).
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = matte;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  };

  // Durations in a timescale that represents every frame exactly.
  const timescale = Math.round(fps) * 1000;
  const frameTicks = Math.round(timescale / fps);
  const samples: MuxSample[] = [];

  if (format === 'mov') {
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new ExportCancelled();
      draw(i);
      rendered = i + 1;
      report('rendering');
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
      if (!blob) throw new Error('Could not encode a PNG frame.');
      samples.push({ data: new Uint8Array(await blob.arrayBuffer()), duration: frameTicks, key: true });
      encoded = i + 1;
      report('rendering');
    }
    report('finalizing');
    const bytes = muxVideo({ container: 'mov', width, height, timescale, codec: { kind: 'png' } }, samples);
    report('done');
    return new Blob([bytes as BlobPart], { type: VIDEO_MIME.mov });
  }

  const codec = await findMp4Codec(width, height, fps);
  if (!codec) throw new Error('This browser cannot encode MP4 (H.264) video. Try Chrome, Edge or Safari — or export a GIF / MOV instead.');
  let avcC: Uint8Array | null = null;
  let failure: Error | null = null;
  const chunks: MuxSample[] = [];
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const desc = meta?.decoderConfig?.description;
      if (desc && !avcC) avcC = desc instanceof ArrayBuffer ? new Uint8Array(desc.slice(0)) : new Uint8Array((desc as ArrayBufferView).buffer.slice((desc as ArrayBufferView).byteOffset, (desc as ArrayBufferView).byteOffset + (desc as ArrayBufferView).byteLength));
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ data, duration: frameTicks, key: chunk.type === 'key' });
      encoded = chunks.length;
      report('rendering');
    },
    error: (e) => {
      failure = e instanceof Error ? e : new Error(String(e));
    },
  });
  const pixels = width * height;
  encoder.configure({
    codec,
    width,
    height,
    framerate: fps,
    bitrate: Math.max(200_000, Math.round(pixels * fps * BITS_PER_PIXEL[opts.quality ?? 'high'])),
    avc: { format: 'avc' },
  });
  try {
    const usPerFrame = 1_000_000 / fps;
    const keyEvery = Math.max(1, Math.round(fps * 2));
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new ExportCancelled();
      if (failure) throw failure;
      draw(i);
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * usPerFrame), duration: Math.round(usPerFrame), alpha: 'discard' });
      encoder.encode(frame, { keyFrame: i % keyEvery === 0 });
      frame.close();
      rendered = i + 1;
      report('rendering');
      // Back-pressure: don't let the encoder queue grow without bound.
      while (encoder.encodeQueueSize > 4) await nextTick();
      await nextTick();
    }
    report('finalizing');
    await encoder.flush();
    if (failure) throw failure;
    if (signal?.aborted) throw new ExportCancelled();
    if (!avcC) throw new Error('The video encoder did not provide its configuration.');
    const bytes = muxVideo({ container: 'mp4', width, height, timescale, codec: { kind: 'avc', avcC } }, chunks);
    report('done');
    return new Blob([bytes as BlobPart], { type: VIDEO_MIME.mp4 });
  } catch (err) {
    if (signal?.aborted) throw new ExportCancelled();
    throw err;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}
