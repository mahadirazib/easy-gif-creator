import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowLeftRight, Plus, Trash2 } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import type { FillType, GradientFill, GradientStop, KeyProp, Layer } from '../types/document';
import { FILL_TYPE_LABELS, MAX_STOPS, MIN_STOPS, colorAt, gradientCss, newStopOffset } from '../engine/gradient';
import { KeyToggle } from './KeyframeControls';
import { Button, ColorField, NumberField, cx } from './ui';

const ANGLE_PRESETS = [0, 45, 90, 135, 180];

/**
 * Fill editor for shapes and text: a solid colour (keyframable) or a linear /
 * radial gradient with draggable stops and an angle (keyframable).
 */
export function GradientEditor({
  layer,
  fill,
  solid,
  solidProp,
  onSolidChange,
  disabled,
  testPrefix,
  solidTestId,
  solidLabel,
}: {
  layer: Layer;
  fill: GradientFill;
  /** Current solid colour (shape fill / text colour). */
  solid: string;
  /** Key prop of the solid colour, for its keyframe toggle. */
  solidProp: KeyProp;
  onSolidChange: (color: string) => void;
  disabled?: boolean;
  testPrefix: string;
  /** testId of the solid colour field (kept stable for existing tests/automation). */
  solidTestId?: string;
  solidLabel?: string;
}) {
  const { updateLayer, pushHistory } = useEditor.getState();
  const [active, setActive] = useState(0);
  const barRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ index: number; pushed: boolean; startX: number } | null>(null);

  const stops = fill.gradientStops;
  const sel = Math.min(active, stops.length - 1);
  const setFill = (patch: Partial<GradientFill>, historyKey?: string | false) => updateLayer(layer.id, patch as Partial<Layer>, historyKey);
  const setStops = (next: GradientStop[], historyKey?: string | false) => setFill({ gradientStops: next }, historyKey);
  const patchStop = (i: number, patch: Partial<GradientStop>, historyKey?: string | false) =>
    setStops(
      stops.map((s, j) => (j === i ? { ...s, ...patch } : s)),
      historyKey,
    );

  const offsetAt = (clientX: number) => {
    const r = barRef.current!.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * 1000) / 1000;
  };

  const addStop = (offset = newStopOffset(stops)) => {
    if (stops.length >= MAX_STOPS) return;
    setStops([...stops, { offset, color: colorAt(stops, offset) }]);
    setActive(stops.length);
  };
  const removeStop = (i: number) => {
    if (stops.length <= MIN_STOPS) return;
    setStops(stops.filter((_, j) => j !== i));
    setActive(Math.max(0, i - 1));
  };

  const onMarkerDown = (e: ReactPointerEvent<HTMLButtonElement>, i: number) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setActive(i);
    drag.current = { index: i, pushed: false, startX: e.clientX };
  };
  const onMarkerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!d.pushed) {
      if (Math.abs(e.clientX - d.startX) < 2) return;
      d.pushed = true;
      pushHistory();
    }
    patchStop(d.index, { offset: offsetAt(e.clientX) }, false);
  };
  const onMarkerUp = () => {
    drag.current = null;
  };

  const type = fill.fillType;
  return (
    // A disabled fieldset natively disables every control inside (keyboard included).
    <fieldset disabled={disabled} className={cx('m-0 min-w-0 space-y-2 border-0 p-0', disabled && 'pointer-events-none opacity-50')} data-testid={`${testPrefix}-fill-editor`}>
      <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Fill type">
        {(['solid', 'linear', 'radial'] as FillType[]).map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={type === t}
            data-testid={`${testPrefix}-type-${t}`}
            className={cx(
              'flex h-7 items-center justify-center gap-1.5 rounded border text-[11px]',
              type === t ? 'border-accent bg-accent/20 text-white' : 'border-edge bg-panel-2 text-gray-300 hover:bg-panel-3',
            )}
            onClick={() => setFill({ fillType: t })}
          >
            <span className="h-3 w-3 rounded-sm border border-white/30" style={{ background: gradientCss({ ...fill, fillType: t }, solid) }} />
            {FILL_TYPE_LABELS[t]}
          </button>
        ))}
      </div>

      {type === 'solid' ? (
        <ColorField value={solid} onChange={onSolidChange} testId={solidTestId ?? `${testPrefix}-solid`} labelExtra={<KeyToggle layerId={layer.id} prop={solidProp} />} label={solidLabel ?? 'Color'} />
      ) : (
        <>
          <div className="flex items-center gap-2">
            <div className="h-10 w-10 shrink-0 rounded border border-edge" style={{ background: gradientCss(fill) }} data-testid={`${testPrefix}-gradient-preview`} title="Preview" />
            <div className="min-w-0 flex-1">
              {/* Stop bar: click to add, drag markers to move, double-click a marker to remove. */}
              <div
                ref={barRef}
                className="checkerboard relative h-5 cursor-copy rounded border border-edge"
                data-testid={`${testPrefix}-gradient-bar`}
                title="Click to add a colour stop"
                onPointerDown={(e) => {
                  if (e.button === 0 && e.target === e.currentTarget) addStop(offsetAt(e.clientX));
                }}
              >
                <div className="pointer-events-none absolute inset-0 rounded" style={{ background: gradientCss({ ...fill, fillType: 'linear', gradientAngle: 90 }) }} />
              </div>
              <div className="relative h-3">
                {stops.map((s, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`Colour stop ${i + 1} at ${Math.round(s.offset * 100)}%`}
                    data-testid={`${testPrefix}-stop-marker`}
                    className={cx('absolute top-0 h-3 w-3 -translate-x-1/2 cursor-ew-resize rounded-sm border-2', i === sel ? 'z-10 border-white' : 'border-gray-500')}
                    style={{ left: `${s.offset * 100}%`, background: s.color }}
                    onPointerDown={(e) => onMarkerDown(e, i)}
                    onPointerMove={onMarkerMove}
                    onPointerUp={onMarkerUp}
                    onPointerCancel={onMarkerUp}
                    onDoubleClick={() => removeStop(i)}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-1">
            {stops.map((s, i) => (
              <div key={i} className={cx('grid grid-cols-[1fr_68px_24px] items-center gap-1 rounded px-1 py-0.5', i === sel && 'bg-white/5')} onFocusCapture={() => setActive(i)} data-testid={`${testPrefix}-stop`}>
                <ColorField value={s.color} onChange={(color) => patchStop(i, { color }, `stop:${layer.id}:${i}:color`)} testId={`${testPrefix}-stop-color-${i}`} />
                <NumberField value={Math.round(s.offset * 1000) / 10} min={0} max={100} step={5} precision={1} suffix="%" onChange={(v) => patchStop(i, { offset: v / 100 })} testId={`${testPrefix}-stop-offset-${i}`} />
                <button
                  type="button"
                  aria-label={`Remove stop ${i + 1}`}
                  title="Remove stop"
                  data-testid={`${testPrefix}-stop-remove-${i}`}
                  disabled={stops.length <= MIN_STOPS}
                  className="flex h-6 w-6 items-center justify-center rounded text-gray-400 hover:bg-white/10 hover:text-white disabled:opacity-30"
                  onClick={() => removeStop(i)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <Button size="sm" onClick={() => addStop()} disabled={stops.length >= MAX_STOPS} data-testid={`${testPrefix}-stop-add`}>
              <Plus size={12} /> Stop
            </Button>
            <Button
              size="sm"
              title="Reverse the gradient"
              data-testid={`${testPrefix}-reverse`}
              onClick={() => setStops(stops.map((s) => ({ ...s, offset: Math.round((1 - s.offset) * 1000) / 1000 })).reverse())}
            >
              <ArrowLeftRight size={12} /> Reverse
            </Button>
          </div>

          {type === 'linear' && (
            <div className="space-y-1">
              <NumberField
                label="Angle"
                suffix="°"
                value={fill.gradientAngle}
                min={-3600}
                max={3600}
                step={15}
                precision={1}
                onChange={(gradientAngle) => setFill({ gradientAngle })}
                testId={`${testPrefix}-angle`}
                labelExtra={<KeyToggle layerId={layer.id} prop="gradientAngle" />}
              />
              <div className="flex gap-1">
                {ANGLE_PRESETS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    title={`${a}°`}
                    aria-label={`Angle ${a} degrees`}
                    className={cx('flex h-6 flex-1 items-center justify-center rounded border text-[10px]', fill.gradientAngle === a ? 'border-accent text-white' : 'border-edge text-gray-400 hover:bg-panel-3')}
                    onClick={() => setFill({ gradientAngle: a })}
                  >
                    <span style={{ display: 'inline-block', transform: `rotate(${a - 90}deg)` }}>→</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </fieldset>
  );
}
