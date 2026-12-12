import type { GifDocument } from '../types/document';
import { documentImageSources, frameTimes, renderFrame } from '../engine/renderer';
import { preloadImages } from '../engine/imageCache';
import { GifBuilder, frameDelaysCs, type GifBuilderOptions, type GifQuality } from './gifBuilder';
import type { WorkerRequest, WorkerResponse } from '../workers/gif.worker';

export interface ExportOptions {
  fps: number;
  quality: GifQuality;
  /** 0 = forever, N = play N times. */
  loopCount: number;
  /** Output scale relative to document size. */
  scale: number;
  signal?: AbortSignal;
  onProgress?: (p: ExportProgress) => void;
}

export interface ExportProgress {
  phase: 'preparing' | 'rendering' | 'finalizing' | 'done';
  rendered: number;
  encoded: number;
  total: number;
  /** 0..1 */
  ratio: number;
}

export class ExportCancelled extends Error {
  constructor() {
    super('Export cancelled');
  }
}

interface EncoderBackend {
  start(options: GifBuilderOptions): void;
  addFrame(data: Uint8ClampedArray, delayCs: number): void;
  finish(): Promise<Uint8Array>;
  onEncoded(cb: (count: number) => void): void;
  dispose(): void;
}

function createWorkerBackend(): EncoderBackend | null {
  if (typeof Worker === 'undefined') return null;
  let worker: Worker;
  try {
    worker = new Worker(new URL('../workers/gif.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
  let encodedCb: (n: number) => void = () => undefined;
  let resolveDone: ((b: Uint8Array) => void) | null = null;
  let rejectDone: ((e: Error) => void) | null = null;
  let failure: Error | null = null;
  worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
    const msg = e.data;
    if (msg.type === 'encoded') encodedCb(msg.count);
    else if (msg.type === 'done') resolveDone?.(new Uint8Array(msg.bytes));
    else if (msg.type === 'error') {
      failure = new Error(msg.message);
      rejectDone?.(failure);
    }
  };
  worker.onerror = (e) => {
    failure = new Error(e.message || 'GIF worker failed');
    rejectDone?.(failure);
  };
  const post = (m: WorkerRequest, transfer: Transferable[] = []) => worker.postMessage(m, transfer);
  return {
    start: (options) => post({ type: 'start', options }),
    addFrame: (data, delayCs) => {
      if (failure) throw failure;
      const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
      post({ type: 'frame', data: buf, delayCs }, [buf]);
    },
    finish: () =>
      new Promise<Uint8Array>((resolve, reject) => {
        if (failure) return reject(failure);
        resolveDone = resolve;
        rejectDone = reject;
        post({ type: 'finish' });
      }),
    onEncoded: (cb) => {
      encodedCb = cb;
    },
    dispose: () => worker.terminate(),
  };
}

function createInlineBackend(): EncoderBackend {
  let builder: GifBuilder | null = null;
  let encodedCb: (n: number) => void = () => undefined;
  return {
    start: (options) => {
      builder = new GifBuilder(options);
    },
    addFrame: (data, delayCs) => {
      builder!.addFrame(data, delayCs);
      encodedCb(builder!.frameCount);
    },
    finish: async () => builder!.finish(),
    onEncoded: (cb) => {
      encodedCb = cb;
    },
    dispose: () => {
      builder = null;
    },
  };
}

const nextTick = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * Renders every frame with the same renderer as the editor and encodes it to an
 * animated GIF. Encoding runs in a Web Worker (falls back to the main thread).
 */
export async function exportGif(doc: GifDocument, opts: ExportOptions): Promise<Blob> {
  const { signal, onProgress } = opts;
  const width = Math.max(1, Math.round(doc.width * opts.scale));
  const height = Math.max(1, Math.round(doc.height * opts.scale));
  const times = frameTimes(doc.duration, opts.fps);
  const delays = frameDelaysCs(times.length, opts.fps);
  const total = times.length;
  let rendered = 0;
  let encoded = 0;
  const report = (phase: ExportProgress['phase']) =>
    onProgress?.({ phase, rendered, encoded, total, ratio: phase === 'done' ? 1 : (rendered * 0.35 + encoded * 0.65) / total });

  report('preparing');
  await preloadImages(documentImageSources(doc));
  if (signal?.aborted) throw new ExportCancelled();

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D is not available in this browser.');

  const backend = createWorkerBackend() ?? createInlineBackend();
  backend.onEncoded((n) => {
    encoded = n;
    report('rendering');
  });
  const abort = () => backend.dispose();
  signal?.addEventListener('abort', abort, { once: true });

  try {
    backend.start({
      width,
      height,
      quality: opts.quality,
      loopCount: opts.loopCount,
      transparent: doc.background.type === 'transparent',
    });
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new ExportCancelled();
      renderFrame(ctx, doc, times[i], { scale: opts.scale });
      const data = ctx.getImageData(0, 0, width, height).data;
      backend.addFrame(data, delays[i]);
      rendered = i + 1;
      report('rendering');
      await nextTick();
    }
    report('finalizing');
    const bytes = await backend.finish();
    if (signal?.aborted) throw new ExportCancelled();
    encoded = total;
    report('done');
    return new Blob([bytes as BlobPart], { type: 'image/gif' });
  } catch (err) {
    if (signal?.aborted) throw new ExportCancelled();
    throw err;
  } finally {
    signal?.removeEventListener('abort', abort);
    backend.dispose();
  }
}
