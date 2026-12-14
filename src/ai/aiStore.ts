/**
 * AI assistant state: on/off, the worker's lifetime, download progress and the
 * chat. Kept apart from the editor store so the document model stays free of AI
 * concerns and undo/redo never touches chat state.
 *
 * Memory rule: while disabled there is no worker and Transformers.js is never
 * fetched (the worker is its own chunk). Disabling terminates the worker.
 */
import { create } from 'zustand';
import { useEditor } from '../store/editorStore';
import { AI_MODELS, CUSTOM_MODEL_KEY, DEFAULT_MODEL, modelById } from './models';
import type { ChatMessage } from './prompt';
import type { AiWorkerRequest, AiWorkerResponse } from './protocol';

const loadPipeline = () => import('./pipeline');

export type AiStatus = 'off' | 'loading' | 'ready' | 'thinking' | 'error';

export interface ChatEntry {
  id: number;
  role: 'user' | 'assistant' | 'system';
  text: string;
  /** Applied action summaries (assistant messages). */
  log?: string[];
  warnings?: string[];
  /** Raw model output, for the "show JSON" toggle. */
  raw?: string;
  source?: 'model' | 'rules' | 'none';
  ms?: number;
}

interface AiState {
  enabled: boolean;
  status: AiStatus;
  progress: { loaded: number; total: number } | null;
  statusText: string;
  device: string | null;
  modelId: string;
  error: string | null;
  messages: ChatEntry[];
  /** Streaming text of the current answer. */
  streaming: string;
  panelOpen: boolean;

  setEnabled: (on: boolean) => void;
  setModel: (id: string) => void;
  setPanelOpen: (open: boolean) => void;
  send: (text: string) => Promise<void>;
  abort: () => void;
  clearChat: () => void;
}

/** Test hook: E2E specs set window.__aiMock to answer without downloading a model. */
type AiMock = (messages: ChatMessage[]) => string | Promise<string>;
const mockFn = (): AiMock | undefined => (globalThis as { __aiMock?: AiMock }).__aiMock;

let worker: Worker | null = null;
let seq = 1;
let pending: { id: string; resolve: (r: { text: string; ms: number }) => void; reject: (e: Error) => void } | null = null;
/** Each enable gets a token; stale messages from an older worker are ignored. */
let session = 0;

function savedModel(): string {
  try {
    // Only models from the list (an old custom path or a removed model falls back to the default).
    const saved = localStorage.getItem(CUSTOM_MODEL_KEY);
    return saved && AI_MODELS.some((m) => m.id === saved) ? saved : DEFAULT_MODEL.id;
  } catch {
    return DEFAULT_MODEL.id;
  }
}

function killWorker() {
  session++;
  if (worker) {
    worker.terminate();
    worker = null;
  }
  if (pending) {
    pending.reject(new Error('AI was turned off'));
    pending = null;
  }
}

export const useAi = create<AiState>((set, get) => {
  const startWorker = () => {
    killWorker();
    const my = session;
    const info = modelById(get().modelId);
    set({ status: 'loading', progress: null, statusText: 'Starting AI engine…', error: null, device: null });
    // Fetch the request pipeline alongside the model (a small chunk).
    void loadPipeline();
    if (mockFn()) {
      queueMicrotask(() => my === session && set({ status: 'ready', statusText: 'Ready (mock)', device: 'mock' }));
      return;
    }
    let w: Worker;
    try {
      w = new Worker(new URL('../workers/ai.worker.ts', import.meta.url), { type: 'module' });
    } catch (err) {
      set({ status: 'error', error: `Couldn't start the AI worker: ${String(err)}` });
      return;
    }
    worker = w;
    w.onmessage = (e: MessageEvent<AiWorkerResponse>) => {
      if (my !== session) return;
      const m = e.data;
      switch (m.type) {
        case 'progress':
          set({ progress: { loaded: m.loaded, total: m.total }, statusText: `Downloading model… (${m.file.split('/').pop()})` });
          break;
        case 'status':
          set({ statusText: m.text });
          break;
        case 'ready':
          set({ device: `${m.device} · ${m.dtype}`, progress: null });
          if (m.device.startsWith('wasm')) {
            // CPU: precompute the prompt prefix so every request only processes its own part.
            void loadPipeline().then((p) => my === session && w.postMessage({ type: 'prime', messages: p.staticPrefix(info.fewShots) } satisfies AiWorkerRequest));
          } else set({ status: 'ready', statusText: 'Ready' });
          break;
        case 'primed':
          set({ status: 'ready', statusText: 'Ready' });
          break;
        case 'token':
          set((s) => ({ streaming: s.streaming + m.text }));
          break;
        case 'done':
          if (pending?.id === m.id) {
            pending.resolve({ text: m.text, ms: m.ms });
            pending = null;
          }
          break;
        case 'error':
          if (pending && (!m.id || pending.id === m.id)) {
            pending.reject(new Error(m.message));
            pending = null;
          } else set({ status: 'error', error: m.message, progress: null });
          break;
        case 'unloaded':
          break;
      }
    };
    w.onerror = (e) => {
      if (my !== session) return;
      set({ status: 'error', error: e.message || 'The AI worker crashed (out of memory?)', progress: null });
    };
    const local = info.id.startsWith('/') || info.id.startsWith('local:');
    const req: AiWorkerRequest = {
      type: 'load',
      model: local ? info.id.replace(/^local:/, '').replace(/^\/models\//, '').replace(/^\//, '') : info.id,
      dtype: info.dtype,
      device: 'auto',
      local,
      localPath: `${import.meta.env.BASE_URL}models/`,
    };
    w.postMessage(req);
  };

  const runModel = (messages: ChatMessage[]): Promise<{ text: string; ms: number }> => {
    const mock = mockFn();
    if (mock) {
      const t0 = performance.now();
      return Promise.resolve(mock(messages)).then((text) => ({ text, ms: Math.round(performance.now() - t0) }));
    }
    if (!worker) return Promise.reject(new Error('AI is not running'));
    const id = String(seq++);
    return new Promise((resolve, reject) => {
      pending = { id, resolve, reject };
      worker!.postMessage({ type: 'generate', id, messages, maxTokens: 400, stopAtJsonEnd: true, staticPrefix: 1 + 2 * modelById(get().modelId).fewShots } satisfies AiWorkerRequest);
    });
  };

  const push = (e: Omit<ChatEntry, 'id'>) => set((s) => ({ messages: [...s.messages, { ...e, id: seq++ }] }));

  return {
    enabled: false,
    status: 'off',
    progress: null,
    statusText: '',
    device: null,
    modelId: savedModel(),
    error: null,
    messages: [],
    streaming: '',
    panelOpen: false,

    setEnabled: (on) => {
      if (on === get().enabled && (on ? get().status !== 'error' : true)) return;
      if (on) {
        set({ enabled: true, panelOpen: true });
        startWorker();
      } else {
        killWorker();
        set({ enabled: false, status: 'off', progress: null, statusText: '', device: null, streaming: '', error: null });
      }
    },

    setModel: (id) => {
      try {
        if (id === DEFAULT_MODEL.id) localStorage.removeItem(CUSTOM_MODEL_KEY);
        else localStorage.setItem(CUSTOM_MODEL_KEY, id);
      } catch {
        /* private mode */
      }
      set({ modelId: id });
      if (get().enabled) startWorker();
    },

    setPanelOpen: (panelOpen) => set({ panelOpen }),

    abort: () => {
      if (worker) worker.postMessage({ type: 'abort' } satisfies AiWorkerRequest);
    },

    clearChat: () => set({ messages: [] }),

    send: async (text) => {
      const request = text.trim();
      if (!request || get().status !== 'ready') return;
      push({ role: 'user', text: request });
      set({ status: 'thinking', streaming: '' });
      const editor = useEditor.getState();
      const pipeline = await loadPipeline();
      const history = get()
        .messages.filter((m) => m.role === 'assistant' && m.raw && m.source === 'model')
        .slice(-2)
        .map((m) => {
          const i = get().messages.indexOf(m);
          return { user: get().messages[i - 1]?.text ?? '', answer: m.raw! };
        });
      const info = modelById(get().modelId);
      let raw = '';
      let ms = 0;
      try {
        const r = await runModel(pipeline.prepareMessages(editor.doc, editor.selectedIds, request, history, info.fewShots));
        raw = r.text;
        ms = r.ms;
      } catch (err) {
        if (!get().enabled) return;
        push({ role: 'system', text: `The model failed: ${err instanceof Error ? err.message : String(err)}` });
        set({ status: 'ready', streaming: '' });
        return;
      }
      if (!get().enabled) return;
      // The document may have changed while the model was thinking: apply to the latest.
      let latest = useEditor.getState();
      let result = await pipeline.applyModelOutput(raw, request, latest.doc, latest.selectedIds);
      if (!get().enabled) return;
      if (useEditor.getState().doc !== latest.doc) {
        // Edited while icons were loading: apply again to the newest document (icons are cached now).
        latest = useEditor.getState();
        result = await pipeline.applyModelOutput(raw, request, latest.doc, latest.selectedIds);
        if (!get().enabled) return;
      }
      const source = result.source;
      const changed = result.log.length > 0;
      if (changed) latest.commitDoc(result.doc, result.touched.length ? result.touched : latest.selectedIds);
      const reply =
        source === 'model'
          ? result.reply || (changed ? 'Done.' : "I couldn't apply that.")
          : source === 'rules'
            ? changed
              ? 'Done (the model’s answer wasn’t usable, so I used the built-in keyword parser).'
              : "I couldn't apply that."
            : // The model may have declined on purpose ("I can't add sound"): show its reason.
              (result.declined && result.reply) || "I didn't understand that. Try naming a shape, a colour, a layer and an effect, e.g. “add a red star at the top and make it spin”.";
      push({
        role: 'assistant',
        text: reply,
        log: result.log,
        warnings: [...result.warnings, ...result.errors],
        raw,
        source,
        ms,
      });
      set({ status: 'ready', streaming: '' });
    },
  };
});

/** Exposed for tests / dev tools. */
export function __aiWorkerAlive(): boolean {
  return worker !== null;
}
