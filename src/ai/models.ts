/**
 * Model choices. Default: our fine-tuned SmolLM2-360M (LoRA-merged, trained with
 * ai-training/ on the app's own action schema), served with the app from
 * public/models/easy-motion-lora/ (~270 MB on WebGPU as q4f16, ~365 MB on WASM
 * as q8). It needs no few-shot examples, so prompts are short and answers fast.
 * The base models are downloaded from Hugging Face. The browser caches whichever
 * model is used, so it's downloaded once.
 *
 * Ids starting with "/" are files next to the app (public/models/<name>/);
 * anything else is a Hugging Face repo id.
 */
export interface AiModelInfo {
  id: string;
  label: string;
  /** Approx. download per device. */
  size: { webgpu: string; wasm: string };
  /** dtype per device. */
  dtype: { webgpu: 'q4f16' | 'q4' | 'fp16'; wasm: 'q8' | 'q4' | 'int8' };
  /** How many few-shot examples to send (fine-tuned models need none). */
  fewShots: number;
  note: string;
}

export const AI_MODELS: AiModelInfo[] = [
  {
    id: '/models/easy-motion-lora',
    label: 'Easy Motion AI (fine-tuned, recommended)',
    size: { webgpu: '≈270 MB', wasm: '≈365 MB' },
    dtype: { webgpu: 'q4f16', wasm: 'q8' },
    // Trained on system prompt + request only, so it gets exactly that.
    fewShots: 0,
    note: 'SmolLM2 360M fine-tuned on this editor: follows the format without examples, so it answers faster and more accurately.',
  },
  {
    id: 'HuggingFaceTB/SmolLM2-360M-Instruct',
    label: 'SmolLM2 360M (base model)',
    size: { webgpu: '≈270 MB', wasm: '≈365 MB' },
    // WASM: q8 decodes fastest on CPU. (q4 would allow the prompt-prefix cache,
    // see ai.worker.ts, but its 4-bit matmuls are slower on CPU overall.)
    dtype: { webgpu: 'q4f16', wasm: 'q8' },
    fewShots: 3,
    note: 'The untuned base model, guided by examples in every prompt (slower, less accurate).',
  },
  {
    id: 'onnx-community/Qwen2.5-0.5B-Instruct',
    label: 'Qwen2.5 0.5B (better, larger)',
    size: { webgpu: '≈480 MB', wasm: '≈510 MB' },
    dtype: { webgpu: 'q4f16', wasm: 'q8' },
    fewShots: 4,
    note: 'Understands longer requests better. Above the 350 MB budget.',
  },
];

export const DEFAULT_MODEL = AI_MODELS[0];

export const CUSTOM_MODEL_KEY = 'easy-motion-creator:ai-model';

export function customModelInfo(id: string): AiModelInfo {
  return {
    id,
    label: `Custom: ${id}`,
    size: { webgpu: '?', wasm: '?' },
    dtype: { webgpu: 'q4f16', wasm: 'q8' },
    fewShots: 1,
    note: 'Your own fine-tuned / LoRA-merged ONNX model.',
  };
}

export function modelById(id: string): AiModelInfo {
  return AI_MODELS.find((m) => m.id === id) ?? customModelInfo(id);
}
