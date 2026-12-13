/// <reference lib="webworker" />
/**
 * The on-device language model. Lives only while "Enable AI" is on: the main
 * thread creates this worker on enable and calls worker.terminate() on disable,
 * which frees the whole WASM / WebGPU heap at once. Transformers.js is imported
 * only here, so it's a separate chunk that is never downloaded while AI is off.
 */
import { AutoModelForCausalLM, AutoTokenizer, InterruptableStoppingCriteria, TextStreamer, env, type PreTrainedModel, type PreTrainedTokenizer, type ProgressInfo } from '@huggingface/transformers';
import type { AiWorkerRequest, AiWorkerResponse } from '../ai/protocol';

declare const self: DedicatedWorkerGlobalScope;

let tokenizer: PreTrainedTokenizer | null = null;
let model: PreTrainedModel | null = null;
const stopper = new InterruptableStoppingCriteria();

const post = (msg: AiWorkerResponse) => self.postMessage(msg);

async function hasWebGpu(): Promise<{ ok: boolean; f16: boolean }> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  if (!gpu) return { ok: false, f16: false };
  try {
    const adapter = await gpu.requestAdapter();
    return { ok: !!adapter, f16: !!adapter?.features.has('shader-f16') };
  } catch {
    return { ok: false, f16: false };
  }
}

async function load(req: Extract<AiWorkerRequest, { type: 'load' }>) {
  // Model files: from the Hugging Face hub, or from /models/<id>/ next to the app.
  env.allowLocalModels = req.local;
  env.allowRemoteModels = !req.local;
  if (req.local) env.localModelPath = req.localPath;
  env.useBrowserCache = true;
  // Multi-threaded WASM needs SharedArrayBuffer, i.e. a cross-origin isolated page (COOP + COEP headers).
  const wasm = env.backends.onnx.wasm;
  if (wasm) wasm.numThreads = self.crossOriginIsolated ? Math.min(8, Math.max(1, (navigator.hardwareConcurrency || 4) - 1)) : 1;

  const gpu = req.device === 'wasm' ? { ok: false, f16: false } : await hasWebGpu();
  const device = gpu.ok ? 'webgpu' : 'wasm';
  let dtype: string = gpu.ok ? req.dtype.webgpu : req.dtype.wasm;
  if (device === 'webgpu' && dtype === 'q4f16' && !gpu.f16) dtype = 'q4';

  // Aggregate byte progress across files.
  const files = new Map<string, { loaded: number; total: number }>();
  const progress_callback = (p: ProgressInfo) => {
    if (p.status === 'progress' && 'file' in p) {
      files.set(p.file, { loaded: p.loaded, total: p.total });
      let loaded = 0;
      let total = 0;
      for (const f of files.values()) {
        loaded += f.loaded;
        total += f.total;
      }
      post({ type: 'progress', loaded, total, file: p.file });
    } else if (p.status === 'done' && 'file' in p) {
      const f = files.get(p.file);
      if (f) f.loaded = f.total;
    }
  };

  tokenizer = await AutoTokenizer.from_pretrained(req.model, { progress_callback });
  model = await AutoModelForCausalLM.from_pretrained(req.model, { dtype: dtype as 'q8', device, progress_callback });
  post({ type: 'status', text: 'Warming up…' });
  // A one-token run compiles the shaders / kernels so the first real request is fast.
  const warm = tokenizer('a');
  await model.generate({ ...warm, max_new_tokens: 1 });
  post({ type: 'ready', device: device === 'wasm' ? `wasm ×${wasm?.numThreads ?? 1}` : device, dtype });
}

async function generate(req: Extract<AiWorkerRequest, { type: 'generate' }>) {
  if (!model || !tokenizer) throw new Error('Model not loaded');
  stopper.reset();
  const inputs = tokenizer.apply_chat_template(req.messages, { add_generation_prompt: true, return_dict: true }) as Record<string, unknown>;
  let text = '';
  // Stop as soon as the top-level JSON object closes: the answer is complete,
  // and small models tend to ramble (or repeat) afterwards.
  let depth = 0;
  let opened = false;
  let inString = false;
  let escaped = false;
  const streamer = new TextStreamer(tokenizer, {
    skip_prompt: true,
    skip_special_tokens: true,
    callback_function: (chunk: string) => {
      text += chunk;
      post({ type: 'token', id: req.id, text: chunk });
      for (const c of chunk) {
        if (inString) {
          if (escaped) escaped = false;
          else if (c === '\\') escaped = true;
          else if (c === '"') inString = false;
        } else if (c === '"') inString = true;
        else if (c === '{' || c === '[') {
          depth++;
          opened = true;
        } else if (c === '}' || c === ']') {
          depth--;
          if (opened && depth <= 0 && req.stopAtJsonEnd) stopper.interrupt();
        }
      }
    },
  });
  const started = performance.now();
  await model.generate({ ...inputs, max_new_tokens: req.maxTokens, do_sample: false, repetition_penalty: 1.05, streamer, stopping_criteria: [stopper] });
  post({ type: 'done', id: req.id, text, ms: Math.round(performance.now() - started) });
}

self.onmessage = async (e: MessageEvent<AiWorkerRequest>) => {
  const req = e.data;
  try {
    if (req.type === 'load') await load(req);
    else if (req.type === 'generate') await generate(req);
    else if (req.type === 'abort') stopper.interrupt();
    else if (req.type === 'unload') {
      await model?.dispose();
      model = null;
      tokenizer = null;
      post({ type: 'unloaded' });
    }
  } catch (err) {
    post({ type: 'error', id: 'id' in req ? req.id : undefined, message: err instanceof Error ? err.message : String(err) });
  }
};
