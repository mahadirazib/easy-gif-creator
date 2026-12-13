import { useState } from 'react';
import { PenLine } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import { DRAW_PRESET_LABELS, drawPresetPatch, type DrawPreset } from '../engine/strokeDraw';
import type { Layer, ShapeLayer } from '../types/document';
import { KeyToggle } from './KeyframeControls';
import { Button, NumberField, Section, SliderField, Toggle } from './ui';

const PRESETS: DrawPreset[] = ['drawOn', 'drawOff', 'drawOnOff', 'trace', 'none'];

/**
 * "Line drawing": one-click outline animations (draw on / off / trace) for one
 * shape or every selected shape (staggered), plus the Draw start / end values
 * for a single shape (keyframable like any other property).
 */
export function LineDrawingSection({ shapes, single }: { shapes: ShapeLayer[]; single?: ShapeLayer }) {
  const { updateLayers, updateLayer, pushHistory } = useEditor.getState();
  const [duration, setDuration] = useState(1.5);
  const [stagger, setStagger] = useState(0.15);
  if (!shapes.length) return null;
  const many = shapes.length > 1;

  const apply = (preset: DrawPreset) => {
    pushHistory();
    const patches: Record<string, Partial<Layer>> = {};
    shapes.forEach((l, i) => {
      patches[l.id] = drawPresetPatch(l, preset, { duration, delay: many ? i * stagger : 0 });
    });
    updateLayers(patches, false);
  };

  return (
    <Section title={many ? `Line drawing (${shapes.length} shapes)` : 'Line drawing'} testId="line-drawing">
      <p className="text-[11px] text-gray-500">Animate the outline being drawn. Shapes without an outline get one in their fill colour, and the fill appears as the line draws.</p>
      <div className="grid grid-cols-3 gap-1">
        {PRESETS.map((p) => (
          <Button key={p} size="sm" variant={p === 'none' ? 'ghost' : 'default'} onClick={() => apply(p)} data-testid={`draw-preset-${p}`}>
            {p === 'drawOn' && <PenLine size={12} />}
            {DRAW_PRESET_LABELS[p]}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Duration" suffix="s" value={duration} min={0.1} max={60} step={0.1} precision={2} onChange={setDuration} testId="draw-duration" />
        {many && <NumberField label="Stagger" suffix="s" value={stagger} min={0} max={10} step={0.05} precision={2} onChange={setStagger} testId="draw-stagger" />}
      </div>
      {single && (
        <div className="space-y-1.5 rounded border border-edge p-2">
          <SliderField
            label="Draw start"
            value={Math.round(single.drawStart * 100)}
            min={0}
            max={100}
            step={1}
            format={(v) => `${v}%`}
            onChange={(v) => updateLayer(single.id, { drawStart: v / 100 }, 'draw-start')}
            testId="prop-draw-start"
          />
          <div className="-mt-1 flex justify-end"><KeyToggle layerId={single.id} prop="drawStart" /></div>
          <SliderField
            label="Draw end"
            value={Math.round(single.drawEnd * 100)}
            min={0}
            max={100}
            step={1}
            format={(v) => `${v}%`}
            onChange={(v) => updateLayer(single.id, { drawEnd: v / 100 }, 'draw-end')}
            testId="prop-draw-end"
          />
          <div className="-mt-1 flex justify-end"><KeyToggle layerId={single.id} prop="drawEnd" /></div>
          <Toggle label="Reveal the fill as the line draws" checked={single.drawFill} onChange={(drawFill) => updateLayer(single.id, { drawFill })} testId="prop-draw-fill" />
        </div>
      )}
    </Section>
  );
}
