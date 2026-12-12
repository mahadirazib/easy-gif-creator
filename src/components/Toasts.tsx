import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import { cx } from './ui';

export function Toasts() {
  const toasts = useEditor((s) => s.toasts);
  const dismiss = useEditor((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed bottom-[17rem] left-[72px] z-[70] flex w-80 flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.kind === 'error' ? 'alert' : 'status'}
          data-testid={`toast-${t.kind}`}
          className={cx(
            'animate-toast pointer-events-auto flex items-start gap-2 rounded-md border px-3 py-2 text-[12px] shadow-xl',
            t.kind === 'error' && 'border-red-500/40 bg-[#2a1416] text-red-200',
            t.kind === 'success' && 'border-emerald-500/40 bg-[#12251c] text-emerald-200',
            t.kind === 'info' && 'border-edge bg-panel text-gray-200',
          )}
        >
          {t.kind === 'error' ? <AlertCircle size={15} /> : t.kind === 'success' ? <CheckCircle2 size={15} /> : <Info size={15} />}
          <span className="flex-1">{t.message}</span>
          <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss" className="opacity-60 hover:opacity-100">
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
