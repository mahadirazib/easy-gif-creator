import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  Copy,
  Trash2,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useEditor, type AlignKind } from '../store/editorStore';
import { Button } from './ui';

const ALIGN_BUTTONS: { kind: AlignKind; label: string; icon: ReactNode }[] = [
  { kind: 'left', label: 'Align left', icon: <AlignStartVertical size={15} /> },
  { kind: 'centerH', label: 'Align center (horizontal)', icon: <AlignCenterVertical size={15} /> },
  { kind: 'right', label: 'Align right', icon: <AlignEndVertical size={15} /> },
  { kind: 'top', label: 'Align top', icon: <AlignStartHorizontal size={15} /> },
  { kind: 'middleV', label: 'Align middle (vertical)', icon: <AlignCenterHorizontal size={15} /> },
  { kind: 'bottom', label: 'Align bottom', icon: <AlignEndHorizontal size={15} /> },
];

export function AlignmentBar() {
  const selectedIds = useEditor((s) => s.selectedIds);
  const count = selectedIds.length;
  const { align, duplicateLayers, removeLayers } = useEditor.getState();

  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b border-edge bg-panel px-3" data-testid="alignment-bar">
      {count === 0 ? (
        <span className="text-[12px] text-gray-500">Select a layer to align it · drop images anywhere on the canvas</span>
      ) : (
        <>
          <span className="mr-2 text-[12px] text-gray-400">{count === 1 ? 'Align to canvas' : `Align ${count} layers to the largest`}</span>
          {ALIGN_BUTTONS.map((b) => (
            <Button key={b.kind} variant="ghost" size="icon" title={b.label} aria-label={b.label} data-testid={`align-${b.kind}`} onClick={() => align(b.kind)}>
              {b.icon}
            </Button>
          ))}
          <div className="mx-2 h-5 w-px bg-edge" />
          <Button variant="ghost" size="icon" title="Duplicate (Ctrl+D)" aria-label="Duplicate selection" onClick={() => duplicateLayers(selectedIds)}>
            <Copy size={15} />
          </Button>
          <Button variant="ghost" size="icon" title="Delete (Del)" aria-label="Delete selection" onClick={() => removeLayers(selectedIds)}>
            <Trash2 size={15} />
          </Button>
        </>
      )}
    </div>
  );
}
