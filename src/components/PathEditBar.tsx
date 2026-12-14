import { Minus, MousePointer2, Plus, Spline, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEditor } from '../store/editorStore';
import { convertSelectedPoints, deleteSelectedPoints } from '../store/pathEditActions';
import { PATH_EDIT_MODE_LABELS, type PathEditMode } from '../engine/pathEdit';
import { Button } from './ui';

const MODES: { mode: PathEditMode; icon: ReactNode; key: string; short: string; hint: string }[] = [
  { mode: 'direct', icon: <MousePointer2 size={14} />, key: 'A', short: 'Select', hint: 'Click or drag points, handles and sides · Shift adds to the selection · drag on empty space to box-select' },
  { mode: 'add', icon: <Plus size={14} />, key: '+', short: 'Add', hint: 'Click a line to add a point there (the curve keeps its shape)' },
  { mode: 'remove', icon: <Minus size={14} />, key: '−', short: 'Remove', hint: 'Click a point to remove it; the line stays joined' },
  { mode: 'convert', icon: <Spline size={14} />, key: 'Shift+C', short: 'Convert', hint: 'Click a point to switch corner ↔ smooth · drag from a point to pull out new handles' },
];

/** Floating bar above the canvas while the points of a path are being edited. */
export function PathEditBar() {
  const pathEdit = useEditor((s) => s.pathEdit);
  if (!pathEdit) return null;
  const { setPathEditMode, stopPathEdit } = useEditor.getState();
  const n = pathEdit.selected.length;
  const hint = MODES.find((m) => m.mode === pathEdit.mode)?.hint;
  return (
    <div
      className="absolute top-3 left-1/2 z-20 flex max-w-[95%] -translate-x-1/2 flex-col gap-1 rounded-lg border border-edge bg-panel/95 px-3 py-2 shadow-xl"
      data-testid="path-edit-bar"
      // The bar sits inside the workspace: keep its clicks away from the canvas.
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-1 whitespace-nowrap">
        <span className="mr-1 text-[12px] font-semibold text-gray-200">Edit points</span>
        {MODES.map((m) => (
          <Button
            key={m.mode}
            size="sm"
            variant="ghost"
            active={pathEdit.mode === m.mode}
            onClick={() => setPathEditMode(m.mode)}
            title={`${PATH_EDIT_MODE_LABELS[m.mode]} (${m.key})`}
            aria-pressed={pathEdit.mode === m.mode}
            data-testid={`path-mode-${m.mode}`}
          >
            {m.icon}
            {m.short}
          </Button>
        ))}
        <span className="mx-1 h-5 w-px bg-edge" />
        <Button size="sm" variant="ghost" disabled={n === 0} onClick={() => convertSelectedPoints()} title="Switch the selected points between corner and smooth" data-testid="path-convert-selected">
          <Spline size={14} />
          Smooth / corner
        </Button>
        <Button size="sm" variant="ghost" disabled={n === 0} onClick={() => deleteSelectedPoints()} title="Delete the selected points and their sides: the path opens there (Delete)" data-testid="path-delete-points">
          <Trash2 size={14} />
          Delete
        </Button>
        <Button size="sm" variant="primary" onClick={() => stopPathEdit()} title="Finish editing (Enter or Esc)" data-testid="path-edit-done">
          Done
        </Button>
      </div>
      <div className="max-w-[560px] text-[11px] text-gray-400" data-testid="path-edit-hint">
        {n > 0 ? `${n} point${n > 1 ? 's' : ''} selected · arrows nudge (Shift ×10) · ` : ''}
        {hint}
      </div>
    </div>
  );
}
