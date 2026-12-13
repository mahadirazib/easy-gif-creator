/** Messages between the main thread and src/workers/ai.worker.ts. */
import type { ChatMessage } from './prompt';

export type AiWorkerRequest =
  | { type: 'load'; model: string; dtype: { webgpu: string; wasm: string }; device: 'auto' | 'wasm'; local: boolean; localPath: string }
  | { type: 'generate'; id: string; messages: ChatMessage[]; maxTokens: number; stopAtJsonEnd: boolean }
  | { type: 'abort' }
  | { type: 'unload' };

export type AiWorkerResponse =
  | { type: 'progress'; loaded: number; total: number; file: string }
  | { type: 'status'; text: string }
  | { type: 'ready'; device: string; dtype: string }
  | { type: 'token'; id: string; text: string }
  | { type: 'done'; id: string; text: string; ms: number }
  | { type: 'unloaded' }
  | { type: 'error'; id?: string; message: string };
