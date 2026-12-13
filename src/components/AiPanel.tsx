import { useEffect, useRef, useState } from 'react';
import { Bot, ChevronDown, ChevronRight, Send, Square, Trash2, X } from 'lucide-react';
import { useAi, type ChatEntry } from '../ai/aiStore';
import { AI_MODELS, modelById } from '../ai/models';
import { Button, cx, SelectField } from './ui';

/** "Enable AI" switch for the header (next to New / Open / Save). */
export function AiToggle() {
  const enabled = useAi((s) => s.enabled);
  const status = useAi((s) => s.status);
  const panelOpen = useAi((s) => s.panelOpen);
  const { setEnabled, setPanelOpen } = useAi.getState();
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        data-testid="ai-toggle"
        title={enabled ? 'Turn AI off (frees its memory)' : 'Enable the on-device AI assistant (downloads a ~300 MB model once)'}
        onClick={() => setEnabled(!enabled)}
        className="flex h-7 items-center gap-1.5 rounded border border-edge bg-panel-2 px-2 text-[12px] text-gray-200 hover:bg-panel-3"
      >
        <span className={cx('relative h-3.5 w-6 rounded-full transition-colors', enabled ? 'bg-accent' : 'bg-gray-600')}>
          <span className={cx('absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white transition-all', enabled ? 'left-3' : 'left-0.5')} />
        </span>
        <Bot size={14} />
        Enable AI
        {status === 'loading' && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" data-testid="ai-loading-dot" />}
        {(status === 'ready' || status === 'thinking') && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
        {status === 'error' && <span className="h-1.5 w-1.5 rounded-full bg-red-500" />}
      </button>
      {!panelOpen && (
        <Button size="sm" variant="ghost" onClick={() => setPanelOpen(true)} data-testid="ai-open-panel" title="Show the AI chat">
          Chat
        </Button>
      )}
    </div>
  );
}

const fmtMB = (n: number) => `${(n / 1e6).toFixed(0)} MB`;

const EXAMPLES = ['Add a yellow star in the center and make it spin and pulse', 'Spin the wheels and move the car from left to right', 'Make the background dark blue and add a white title "Hello" that fades in'];

export function AiPanel() {
  const enabled = useAi((s) => s.enabled);
  const status = useAi((s) => s.status);
  const progress = useAi((s) => s.progress);
  const statusText = useAi((s) => s.statusText);
  const device = useAi((s) => s.device);
  const error = useAi((s) => s.error);
  const messages = useAi((s) => s.messages);
  const streaming = useAi((s) => s.streaming);
  const modelId = useAi((s) => s.modelId);
  const { setEnabled, setPanelOpen, send, abort, clearChat, setModel } = useAi.getState();
  const [input, setInput] = useState('');
  const [custom, setCustom] = useState(AI_MODELS.some((m) => m.id === modelId) ? '' : modelId);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, streaming]);

  const info = modelById(modelId);
  const submit = () => {
    if (!input.trim() || status !== 'ready') return;
    void send(input);
    setInput('');
  };

  return (
    <aside className="flex w-[300px] shrink-0 flex-col border-l border-edge bg-panel" data-testid="ai-panel">
      <div className="flex items-center gap-2 border-b border-edge px-3 py-2">
        <Bot size={14} className="text-accent" />
        <span className="flex-1 text-[11px] font-semibold tracking-wider text-gray-400 uppercase">AI assistant</span>
        {messages.length > 0 && (
          <Button size="icon" variant="ghost" onClick={clearChat} aria-label="Clear chat" title="Clear chat" data-testid="ai-clear">
            <Trash2 size={13} />
          </Button>
        )}
        <Button size="icon" variant="ghost" onClick={() => setPanelOpen(false)} aria-label="Hide AI chat" title="Hide (AI keeps running)" data-testid="ai-close-panel">
          <X size={14} />
        </Button>
      </div>

      {!enabled ? (
        <div className="space-y-3 px-4 py-6 text-[12px] leading-relaxed text-gray-400" data-testid="ai-disabled-hint">
          <p>
            Describe an animation in plain words and the assistant builds it on the canvas. It runs <b className="text-gray-200">entirely in your browser</b>. Nothing is sent to a server.
          </p>
          <p>
            Turning it on downloads a small language model once ({info.size.webgpu} with WebGPU, {info.size.wasm} without) and caches it. Turning it off frees all of its memory.
          </p>
          <SelectField label="Model" value={AI_MODELS.some((m) => m.id === modelId) ? modelId : 'custom'} onChange={(v) => (v === 'custom' ? custom && setModel(custom) : setModel(v))} options={[...AI_MODELS.map((m) => ({ value: m.id, label: m.label })), { value: 'custom', label: 'Custom (fine-tuned)…' }]} testId="ai-model-select" />
          <div className="flex gap-1">
            <input className="field flex-1" placeholder="org/model or /models/my-lora" value={custom} onChange={(e) => setCustom(e.target.value)} data-testid="ai-custom-model" />
            <Button size="sm" disabled={!custom.trim()} onClick={() => setModel(custom.trim())}>
              Use
            </Button>
          </div>
          <p className="text-[11px] text-gray-500">{info.note}</p>
          <Button variant="primary" className="w-full" onClick={() => setEnabled(true)} data-testid="ai-enable">
            Enable AI
          </Button>
        </div>
      ) : (
        <>
          {status === 'loading' && (
            <div className="space-y-1.5 border-b border-edge px-3 py-3" data-testid="ai-progress">
              <div className="flex justify-between text-[11px] text-gray-400">
                <span className="truncate">{statusText}</span>
                {progress && progress.total > 0 && <span className="tabular-nums">{fmtMB(progress.loaded)} / {fmtMB(progress.total)}</span>}
              </div>
              <div className="h-1.5 overflow-hidden rounded bg-panel-3">
                <div className={cx('h-full bg-accent transition-[width]', !progress && 'w-1/3 animate-pulse')} style={progress && progress.total ? { width: `${Math.min(100, (progress.loaded / progress.total) * 100)}%` } : undefined} />
              </div>
              <p className="text-[10px] text-gray-500">First time only: the model is cached by your browser.</p>
            </div>
          )}
          {status === 'error' && (
            <div className="space-y-2 border-b border-edge px-3 py-3 text-[12px] text-red-300" data-testid="ai-error">
              <p>{error}</p>
              <Button size="sm" onClick={() => setModel(modelId)}>
                Retry
              </Button>
            </div>
          )}
          {device && (
            <div className="border-b border-edge px-3 py-1 text-[10px] text-gray-500" data-testid="ai-device">
              {info.label} · {device}
            </div>
          )}

          <div ref={listRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3" data-testid="ai-messages">
            {messages.length === 0 && status !== 'loading' && (
              <div className="space-y-1.5">
                <p className="text-[11px] text-gray-500">Try:</p>
                {EXAMPLES.map((ex) => (
                  <button key={ex} type="button" className="block w-full rounded border border-edge bg-panel-2 px-2 py-1.5 text-left text-[11px] text-gray-300 hover:bg-panel-3" onClick={() => setInput(ex)}>
                    {ex}
                  </button>
                ))}
              </div>
            )}
            {messages.map((m) => (
              <Message key={m.id} m={m} />
            ))}
            {status === 'thinking' && (
              <div className="rounded bg-panel-2 px-2 py-1.5 text-[11px] text-gray-400" data-testid="ai-thinking">
                <span className="animate-pulse">Thinking…</span>
                {streaming && <pre className="mt-1 max-h-24 overflow-hidden font-mono text-[10px] whitespace-pre-wrap text-gray-500">{streaming.slice(-300)}</pre>}
              </div>
            )}
          </div>

          <div className="border-t border-edge p-2">
            <textarea
              className="field h-16 w-full resize-none py-1.5"
              placeholder={status === 'ready' ? 'Describe what to add or animate…' : 'Waiting for the model…'}
              value={input}
              disabled={status === 'loading' || status === 'error'}
              data-testid="ai-input"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation(); // keep editor shortcuts (Delete, arrows…) out of the chat box
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <div className="mt-1 flex items-center justify-between">
              <span className="text-[10px] text-gray-500">Enter to send · Ctrl+Z undoes a reply</span>
              {status === 'thinking' ? (
                <Button size="sm" onClick={abort} data-testid="ai-stop">
                  <Square size={11} /> Stop
                </Button>
              ) : (
                <Button size="sm" variant="primary" disabled={status !== 'ready' || !input.trim()} onClick={submit} data-testid="ai-send">
                  <Send size={12} /> Send
                </Button>
              )}
            </div>
          </div>
        </>
      )}
    </aside>
  );
}

function Message({ m }: { m: ChatEntry }) {
  const [showRaw, setShowRaw] = useState(false);
  if (m.role === 'user')
    return (
      <div className="ml-6 rounded bg-accent/25 px-2 py-1.5 text-[12px] text-white" data-testid="ai-msg-user">
        {m.text}
      </div>
    );
  if (m.role === 'system')
    return (
      <div className="rounded border border-red-900 bg-red-950/40 px-2 py-1.5 text-[11px] text-red-300" data-testid="ai-msg-system">
        {m.text}
      </div>
    );
  return (
    <div className="mr-4 space-y-1 rounded bg-panel-2 px-2 py-1.5 text-[12px] text-gray-200" data-testid="ai-msg-assistant" data-source={m.source}>
      <p>{m.text}</p>
      {m.log && m.log.length > 0 && (
        <ul className="list-disc pl-4 text-[11px] text-emerald-300" data-testid="ai-msg-log">
          {m.log.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {m.warnings && m.warnings.length > 0 && (
        <ul className="list-disc pl-4 text-[11px] text-amber-300" data-testid="ai-msg-warnings">
          {m.warnings.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {m.raw !== undefined && (
        <button type="button" className="flex items-center gap-0.5 text-[10px] text-gray-500 hover:text-gray-300" onClick={() => setShowRaw(!showRaw)}>
          {showRaw ? <ChevronDown size={10} /> : <ChevronRight size={10} />} model output{m.ms ? ` · ${(m.ms / 1000).toFixed(1)}s` : ''}
        </button>
      )}
      {showRaw && <pre className="max-h-40 overflow-auto rounded bg-black/30 p-1 font-mono text-[10px] whitespace-pre-wrap text-gray-400">{m.raw || '(empty)'}</pre>}
    </div>
  );
}
