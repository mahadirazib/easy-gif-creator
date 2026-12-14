import { PenTool } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import { editSelectedPath } from '../store/pathEditActions';
import { Button, ColorField, NumberField, SliderField } from './ui';

/** Floating bar above the canvas while the pen tool is active. */
export function PenOptions() {
  const pen = useEditor((s) => s.pen);
  // The stroke just drawn is selected, so its points can be edited straight away.
  const canEdit = useEditor((s) => {
    if (s.selectedIds.length !== 1) return false;
    const l = s.doc.layers.find((x) => x.id === s.selectedIds[0]);
    return l?.type === 'shape' && l.shape === 'path' && !l.locked;
  });
  const { setPen, setTool } = useEditor.getState();
  return (
    <div
      className="absolute top-3 left-1/2 z-20 flex -translate-x-1/2 items-end gap-3 rounded-lg border border-edge bg-panel/95 px-3 py-2 shadow-xl"
      data-testid="pen-options"
      // The bar sits inside the workspace: keep its clicks from starting a stroke.
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="w-36">
        <ColorField label="Pen colour" value={pen.color} onChange={(color) => setPen({ color })} testId="pen-color" />
      </div>
      <div className="w-24">
        <NumberField label="Width" suffix="px" value={pen.width} min={0.5} max={200} step={1} precision={1} onChange={(width) => setPen({ width })} testId="pen-width" />
      </div>
      <div className="w-32">
        <SliderField label="Smoothing" value={Math.round(pen.smoothing * 100)} min={0} max={100} step={5} format={(v) => `${v}%`} onChange={(v) => setPen({ smoothing: v / 100 })} testId="pen-smoothing" />
      </div>
      <div className="pb-0.5 text-[11px] text-gray-400">Drag on the canvas to draw · Esc to stop</div>
      <Button size="sm" disabled={!canEdit} onClick={() => editSelectedPath()} title="Move, add, remove and convert the points of the selected drawing (A)" data-testid="pen-edit-points">
        <PenTool size={14} />
        Edit points
      </Button>
      <Button size="sm" variant="primary" onClick={() => setTool('select')} data-testid="pen-done">
        Done
      </Button>
    </div>
  );
}
