import { Diamond, Trash2 } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import { KEYFRAME_EASING_LABELS, KEY_PROP_META, keyframeAt } from '../engine/keyframes';
import type { KeyframeEasing, KeyProp } from '../types/document';
import { Button, ColorField, NumberField, Section, SelectField, cx } from './ui';

/**
 * Keyframe diamond for a property:
 *  - hollow grey: not animated → click to start animating (adds a keyframe at the playhead)
 *  - hollow blue: animated, no keyframe on this frame → click to add one
 *  - filled blue: keyframe on this frame → click to remove it
 */
export function KeyToggle({ layerId, prop }: { layerId: string; prop: KeyProp }) {
  const track = useEditor((s) => s.doc.layers.find((l) => l.id === layerId)?.keyframes[prop]);
  const local = useEditor((s) => s.currentTime - (s.doc.layers.find((l) => l.id === layerId)?.startTime ?? 0));
  const fps = useEditor((s) => s.doc.fps);
  const animated = (track?.length ?? 0) > 0;
  const onKey = keyframeAt(track, local, fps);
  const label = KEY_PROP_META[prop].label;
  const title = onKey ? `Remove ${label} keyframe at this frame` : animated ? `Add ${label} keyframe at the playhead` : `Animate ${label}: add a keyframe at the playhead`;

  return (
    <button
      type="button"
      data-testid={`key-${prop}`}
      data-state={onKey ? 'on-key' : animated ? 'animated' : 'static'}
      title={title}
      aria-label={title}
      onClick={() => {
        const s = useEditor.getState();
        if (onKey) s.removeKeyframe(layerId, prop, onKey.id);
        else s.addKeyframe(layerId, prop);
      }}
      className={cx('rounded p-0.5 transition-colors hover:bg-white/10', animated ? 'text-sky-400' : 'text-gray-500 hover:text-gray-200')}
    >
      <Diamond size={11} fill={onKey ? 'currentColor' : 'none'} strokeWidth={2.2} />
    </button>
  );
}

/** Editor for the keyframe currently selected in the timeline. */
export function KeyframeSection() {
  const ref = useEditor((s) => s.selectedKeyframe);
  const layer = useEditor((s) => (s.selectedKeyframe ? s.doc.layers.find((l) => l.id === s.selectedKeyframe!.layerId) : undefined));
  const fps = useEditor((s) => s.doc.fps);
  const duration = useEditor((s) => s.doc.duration);
  if (!ref || !layer) return null;
  const kf = layer.keyframes[ref.prop]?.find((k) => k.id === ref.id);
  if (!kf) return null;
  const meta = KEY_PROP_META[ref.prop];
  const { updateKeyframe, removeKeyframe, setTime } = useEditor.getState();
  const abs = layer.startTime + kf.time;

  return (
    <Section
      title={`Keyframe · ${meta.label}`}
      testId="keyframe-properties"
      actions={
        <Button size="sm" variant="ghost" onClick={() => removeKeyframe(layer.id, ref.prop, kf.id)} data-testid="keyframe-delete" title="Delete keyframe (Del)">
          <Trash2 size={13} />
        </Button>
      }
    >
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label="Time"
          suffix="s"
          value={Math.round(abs * 1000) / 1000}
          min={0}
          max={duration}
          step={1 / fps}
          precision={3}
          testId="keyframe-time"
          onChange={(v) => {
            const snapped = Math.round(v * fps) / fps;
            updateKeyframe(layer.id, ref.prop, kf.id, { time: snapped - layer.startTime });
            setTime(snapped);
          }}
        />
        {meta.kind === 'number' ? (
          <NumberField
            label="Value"
            suffix={meta.suffix}
            value={Number(kf.value) * meta.display}
            min={meta.min}
            max={meta.max}
            step={meta.step}
            precision={meta.precision}
            testId="keyframe-value"
            onChange={(v) => updateKeyframe(layer.id, ref.prop, kf.id, { value: v / meta.display })}
          />
        ) : (
          <ColorField label="Value" value={String(kf.value)} testId="keyframe-color" onChange={(v) => updateKeyframe(layer.id, ref.prop, kf.id, { value: v })} />
        )}
      </div>
      <SelectField<KeyframeEasing>
        label="Easing to next keyframe"
        value={kf.easing}
        testId="keyframe-easing"
        options={(Object.keys(KEYFRAME_EASING_LABELS) as KeyframeEasing[]).map((e) => ({ value: e, label: KEYFRAME_EASING_LABELS[e] }))}
        onChange={(easing) => updateKeyframe(layer.id, ref.prop, kf.id, { easing })}
      />
    </Section>
  );
}
