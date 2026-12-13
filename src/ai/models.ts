/**
 * Model choices. Default: SmolLM2-360M-Instruct (Apache-2.0), ~270 MB on WebGPU
 * (q4f16) or ~365 MB on WASM (q8). Its ONNX weights are published by Hugging
 * Face, and the browser caches them, so later sessions start offline.
 *
 * A custom (e.g. LoRA-merged) model can be used instead: a Hugging Face repo id
 * with an onnx/ folder, or files you host next to the app under
 * public/models/<id>/ (see ai-training/README.md).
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
    id: 'HuggingFaceTB/SmolLM2-360M-Instruct',
    label: 'SmolLM2 360M (recommended)',
    size: { webgpu: '≈270 MB', wasm: '≈365 MB' },
    // WASM: q8 decodes fastest on CPU. (q4 would allow the prompt-prefix cache,
    // see ai.worker.ts, but its 4-bit matmuls are slower on CPU overall.)
    dtype: { webgpu: 'q4f16', wasm: 'q8' },
    fewShots: 3,
    note: 'Smallest model that follows the JSON format reliably with examples.',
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
