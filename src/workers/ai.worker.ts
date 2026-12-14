/// <reference lib="webworker" />
/**
 * The on-device language model. Lives only while "Enable AI" is on: the main
 * thread creates this worker on enable and calls worker.terminate() on disable,
 * which frees the whole WASM / WebGPU heap at once. Transformers.js is imported
 * only here, so it's a separate chunk that is never downloaded while AI is off.
 */
import { AutoModelForCausalLM, AutoTokenizer, DynamicCache, InterruptableStoppingCriteria, Tensor, TextStreamer, env, type PreTrainedModel, type PreTrainedTokenizer, type ProgressInfo } from '@huggingface/transformers';
import type { AiWorkerRequest, AiWorkerResponse } from '../ai/protocol';

declare const self: DedicatedWorkerGlobalScope;

let tokenizer: PreTrainedTokenizer | null = null;
let model: PreTrainedModel | null = null;
const stopper = new InterruptableStoppingCriteria();
let device: 'webgpu' | 'wasm' = 'wasm';
let dtypeInUse = 'q8';
/**
 * KV cache of the static prompt prefix (system prompt + few-shot examples),
 * computed once and reused for every request. That skips most of the prompt
 * processing, which dominates latency on CPU. WASM only: on WebGPU the library
 * frees replaced cache buffers, and prompt processing is fast there anyway.
 * Not with dynamically quantised int8 models either: their activation scales
 * depend on the whole input, so a split prompt gives (slightly) different
 * answers. Weight-only formats (q4, fp16, fp32) are exact.
 */
let prefix: { key: string; ids: bigint[]; cache: Record<string, Tensor> } | null = null;

const toIds = (t: Tensor): bigint[] => Array.from(t.data as BigInt64Array);

async function prefixCache(messages: AiChat, count: number): Promise<typeof prefix> {
  if (device !== 'wasm' || /^(q8|int8|uint8)$/.test(dtypeInUse) || count <= 0 || count > messages.length) return null;
  const key = JSON.stringify(messages.slice(0, count));
  if (prefix?.key === key) return prefix;
  const enc = tokenizer!.apply_chat_template(messages.slice(0, count), { add_generation_prompt: false, return_dict: true }) as { input_ids: Tensor; attention_mask: Tensor };
  // One forward pass over the prefix (max_new_tokens: 1 → no second step, so the cache covers exactly the prefix).
  const out = (await model!.generate({ ...enc, max_new_tokens: 1, do_sample: false, return_dict_in_generate: true })) as { past_key_values: DynamicCache };
  prefix = { key, ids: toIds(enc.input_ids), cache: { ...(out.past_key_values as unknown as Record<string, Tensor>) } };
  return prefix;
}

type AiChat = Extract<AiWorkerRequest, { type: 'generate' }>['messages'];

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
  device = gpu.ok ? 'webgpu' : 'wasm';
  prefix = null;
  let dtype: string = gpu.ok ? req.dtype.webgpu : req.dtype.wasm;
  if (device === 'webgpu' && dtype === 'q4f16' && !gpu.f16) dtype = 'q4';
  dtypeInUse = dtype;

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
  // Newer exports keep the chat format in chat_template.jinja, which Transformers.js doesn't read; and a
  // tokenizer_config.json cached by the browser before the template was added has none either. Load it directly.
  if (!tokenizer.chat_template) {
    const url = req.local ? `${req.localPath}${req.model}/chat_template.jinja` : `https://huggingface.co/${req.model}/resolve/main/chat_template.jinja`;
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) tokenizer.chat_template = await res.text();
    } catch {
      // Leave it unset: generation then reports the missing template.
    }
  }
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
  const inputs = tokenizer.apply_chat_template(req.messages, { add_generation_prompt: true, return_dict: true }) as { input_ids: Tensor; attention_mask: Tensor };
  let past: DynamicCache | undefined;
  try {
    const pre = await prefixCache(req.messages, req.staticPrefix);
    if (pre) {
      const ids = toIds(inputs.input_ids);
      // Only valid if the prompt really starts with the cached tokens.
      if (ids.length > pre.ids.length && pre.ids.every((v, i) => ids[i] === v)) past = new DynamicCache({ ...pre.cache });
    }
  } catch {
    prefix = null; // fall back to a full pass
  }
  let text = '';
  // Stop as soon as the top-level JSON object closes: the answer is complete,
  // and small models tend to ramble (or repeat) afterwards.
  let depth = 0;
  let opened = false;
  let closed = 0;
  let inString = false;
  let escaped = false;
  const streamer = new TextStreamer(tokenizer, {
    skip_prompt: true,
    skip_special_tokens: true,
    callback_function: (chunk: string) => {
      text += chunk;
      post({ type: 'token', id: req.id, text: chunk });
      // Small models sometimes loop, repeating actions until the token limit (minutes on CPU).
      // Stop once an action repeats or there are far more actions than any request needs;
      // the parser closes the truncated JSON and drops the repeats.
      if (req.stopAtJsonEnd && chunk.includes('}')) {
        const objs = text.match(/\{"action"[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g) ?? [];
        // Loops vary a little (a new position each time) but reuse the name of something already created.
        const made = objs.filter((o) => o.startsWith('{"action":"create')).map((o) => /"name":"([^"]*)"/.exec(o)?.[1] ?? o);
        if (objs.length > 10 || new Set(objs).size < objs.length || new Set(made).size < made.length) stopper.interrupt();
      }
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
          if (opened && depth <= 0) {
            closed++;
            // A reply-only object ({"reply":"…"}) is often followed by the actions as separate objects: keep going for those.
            if (req.stopAtJsonEnd && (text.includes('"actions"') || closed >= 8)) stopper.interrupt();
          }
        }
      }
    },
  });
  const started = performance.now();
  await model.generate({ ...inputs, ...(past ? { past_key_values: past } : {}), max_new_tokens: req.maxTokens, do_sample: false, repetition_penalty: 1.05, streamer, stopping_criteria: [stopper] });
  post({ type: 'done', id: req.id, text, ms: Math.round(performance.now() - started) });
}

async function handle(req: AiWorkerRequest) {
  try {
    if (req.type === 'load') await load(req);
    else if (req.type === 'prime') {
      const t0 = performance.now();
      post({ type: 'status', text: 'Preparing the prompt…' });
      const pre = await prefixCache(req.messages, req.messages.length).catch(() => null);
      post({ type: 'primed', ms: Math.round(performance.now() - t0), cached: !!pre });
    }
    else if (req.type === 'generate') await generate(req);
    else if (req.type === 'abort') stopper.interrupt();
    else if (req.type === 'unload') {
      await model?.dispose();
      model = null;
      tokenizer = null;
      prefix = null;
      post({ type: 'unloaded' });
    }
  } catch (err) {
    post({ type: 'error', id: 'id' in req ? req.id : undefined, message: err instanceof Error ? err.message : String(err) });
  }
}

// One job at a time (the model isn't re-entrant); 'abort' must bypass the queue.
let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<AiWorkerRequest>) => {
  const req = e.data;
  if (req.type === 'abort') {
    stopper.interrupt();
    return;
  }
  queue = queue.then(() => handle(req));
};
