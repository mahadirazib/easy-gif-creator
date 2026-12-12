import { useEffect, useId, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { X } from 'lucide-react';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger';

export function Button({
  variant = 'default',
  size = 'md',
  active,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'sm' | 'md' | 'icon'; active?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-not-allowed disabled:opacity-40',
        size === 'sm' && 'h-7 px-2 text-[12px]',
        size === 'md' && 'h-8 px-3 text-[13px]',
        size === 'icon' && 'h-7 w-7 text-[12px]',
        variant === 'default' && 'border border-edge bg-panel-2 text-gray-200 hover:bg-panel-3',
        variant === 'primary' && 'bg-accent text-white hover:bg-accent-hover',
        variant === 'ghost' && 'text-gray-300 hover:bg-panel-3 hover:text-white',
        variant === 'danger' && 'border border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20',
        active && 'bg-accent/20 text-white ring-1 ring-accent/60',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Label({ children, htmlFor, className }: { children: ReactNode; htmlFor?: string; className?: string }) {
  return (
    <label htmlFor={htmlFor} className={cx('block text-[11px] font-medium text-gray-400', className)}>
      {children}
    </label>
  );
}

/**
 * Numeric input that keeps its own text while typing and only commits valid numbers.
 */
export function NumberField({
  value,
  onChange,
  min,
  max,
  step = 1,
  precision = 0,
  label,
  suffix,
  disabled,
  testId,
  className,
  labelExtra,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  label?: string;
  suffix?: string;
  disabled?: boolean;
  testId?: string;
  className?: string;
  /** Rendered at the end of the label row (e.g. a keyframe toggle). */
  labelExtra?: ReactNode;
}) {
  const id = useId();
  const format = (v: number) => (Number.isFinite(v) ? String(Number(v.toFixed(precision))) : '');
  const [text, setText] = useState(format(value));
  const [shown, setShown] = useState(value);
  const [focused, setFocused] = useState(false);

  // Sync external value changes during render (no one-frame stale flash), except while typing.
  if (value !== shown) {
    setShown(value);
    if (!focused) setText(format(value));
  }

  /** While typing only in-range values are applied; blur/Enter clamps. */
  const commit = (raw: string, final: boolean): number | null => {
    const n = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(n)) return null;
    if (!final && ((min !== undefined && n < min) || (max !== undefined && n > max))) return null;
    let v = n;
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    v = Number(v.toFixed(precision));
    if (v !== value) onChange(v);
    return v;
  };

  return (
    <div className={cx('min-w-0', className)}>
      {(label || labelExtra) && (
        <div className="mb-0.5 flex h-4 items-center justify-between gap-1">
          <Label htmlFor={id}>{label}</Label>
          {labelExtra}
        </div>
      )}
      <div className="relative">
        <input
          id={id}
          data-testid={testId}
          type="number"
          className={cx('field', suffix && 'pr-6')}
          value={text}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setText(format(commit(text, true) ?? value));
          }}
          onChange={(e) => {
            setText(e.target.value);
            commit(e.target.value, false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        {suffix && <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[11px] text-gray-500">{suffix}</span>}
      </div>
    </div>
  );
}

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

export function toHex(color: string): string {
  if (HEX_RE.test(color)) {
    if (color.length === 4) return '#' + [...color.slice(1)].map((c) => c + c).join('');
    return color.toLowerCase();
  }
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/i.exec(color);
  if (m) return '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('');
  return '#000000';
}

export function ColorField({
  value,
  onChange,
  label,
  disabled,
  testId,
  labelExtra,
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
  disabled?: boolean;
  testId?: string;
  labelExtra?: ReactNode;
}) {
  const id = useId();
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setText(value);
  }
  return (
    <div className="min-w-0">
      {(label || labelExtra) && (
        <div className="mb-0.5 flex h-4 items-center justify-between gap-1">
          <Label htmlFor={id}>{label}</Label>
          {labelExtra}
        </div>
      )}
      <div className={cx('flex items-center gap-1.5', disabled && 'opacity-50')}>
        <input
          type="color"
          aria-label={label ?? 'Color'}
          data-testid={testId}
          disabled={disabled}
          value={toHex(value)}
          onChange={(e) => onChange(e.target.value)}
          className="h-7 w-8 shrink-0 cursor-pointer rounded border border-edge bg-panel-2 p-0.5 disabled:cursor-not-allowed"
        />
        <input
          id={id}
          className="field font-mono"
          value={text}
          disabled={disabled}
          data-testid={testId ? `${testId}-hex` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            if (HEX_RE.test(e.target.value)) onChange(e.target.value);
          }}
          onBlur={() => setText(value)}
        />
      </div>
    </div>
  );
}

export function SelectField<T extends string | number>({
  value,
  onChange,
  options,
  label,
  testId,
  disabled,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  label?: string;
  testId?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      {label && (
        <Label htmlFor={id} className="mb-0.5">
          {label}
        </Label>
      )}
      <select
        id={id}
        className="field"
        data-testid={testId}
        disabled={disabled}
        value={String(value)}
        onChange={(e) => {
          const raw = e.target.value;
          const opt = options.find((o) => String(o.value) === raw);
          if (opt) onChange(opt.value);
        }}
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function SliderField({
  value,
  onChange,
  min,
  max,
  step,
  label,
  format,
  testId,
}: {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
  label: string;
  format?: (v: number) => string;
  testId?: string;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <div className="mb-0.5 flex items-center justify-between">
        <Label htmlFor={id}>{label}</Label>
        <span className="text-[11px] text-gray-300 tabular-nums">{format ? format(value) : value}</span>
      </div>
      <input
        id={id}
        type="range"
        className="w-full"
        min={min}
        max={max}
        step={step}
        value={value}
        data-testid={testId}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

export function Toggle({ checked, onChange, label, testId }: { checked: boolean; onChange: (v: boolean) => void; label: string; testId?: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-[12px] text-gray-300">
      <input type="checkbox" checked={checked} data-testid={testId} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function Section({ title, children, actions, testId }: { title: string; children: ReactNode; actions?: ReactNode; testId?: string }) {
  return (
    <section className="border-b border-edge px-3 py-3" data-testid={testId}>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[11px] font-semibold tracking-wider text-gray-400 uppercase">{title}</h3>
        {actions}
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 520,
  testId,
  dismissable = true,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  testId?: string;
  dismissable?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissable) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, dismissable]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && dismissable) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        className="flex max-h-[calc(100vh-2rem)] w-full flex-col overflow-hidden rounded-lg border border-edge bg-panel shadow-2xl"
        style={{ maxWidth: width }}
      >
        <header className="flex items-center justify-between border-b border-edge px-4 py-3">
          <h2 className="text-[14px] font-semibold text-white">{title}</h2>
          {dismissable && (
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close dialog">
              <X size={16} />
            </Button>
          )}
        </header>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {footer && <footer className="flex items-center justify-end gap-2 border-t border-edge px-4 py-3">{footer}</footer>}
      </div>
    </div>
  );
}

export function Tooltip({ children, label }: { children: ReactNode; label: string }) {
  return (
    <span className="group relative inline-flex">
      {children}
      <span className="pointer-events-none absolute top-1/2 left-full z-50 ml-2 -translate-y-1/2 rounded bg-black/90 px-2 py-1 text-[11px] whitespace-nowrap text-white opacity-0 transition-opacity group-hover:opacity-100">
        {label}
      </span>
    </span>
  );
}
