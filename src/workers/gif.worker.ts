/// <reference lib="webworker" />
import { GifBuilder, type GifBuilderOptions } from '../lib/gifBuilder';

export type WorkerRequest =
  | { type: 'start'; options: GifBuilderOptions }
  | { type: 'frame'; data: ArrayBuffer; delayCs: number }
  | { type: 'finish' };

export type WorkerResponse =
  | { type: 'encoded'; count: number }
  | { type: 'done'; bytes: ArrayBuffer }
  | { type: 'error'; message: string };

let builder: GifBuilder | null = null;
const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'start') {
      builder = new GifBuilder(msg.options);
    } else if (msg.type === 'frame') {
      if (!builder) throw new Error('Encoder not started');
      builder.addFrame(new Uint8Array(msg.data), msg.delayCs);
      ctx.postMessage({ type: 'encoded', count: builder.frameCount } satisfies WorkerResponse);
    } else if (msg.type === 'finish') {
      if (!builder) throw new Error('Encoder not started');
      const bytes = builder.finish();
      const out = bytes.slice().buffer;
      builder = null;
      ctx.postMessage({ type: 'done', bytes: out } satisfies WorkerResponse, [out]);
    }
  } catch (err) {
    builder = null;
    ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) } satisfies WorkerResponse);
  }
};
