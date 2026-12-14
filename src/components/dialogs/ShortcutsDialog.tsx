import { useEditor } from '../../store/editorStore';
import { Modal } from '../ui';

const SHORTCUTS: [string, string][] = [
  ['V / T / S', 'Select, Text, Shape (draw) tools'],
  ['I', 'Upload image (SVG files become editable shapes)'],
  ['B', 'Background settings'],
  ['K', 'Icon library (search and add free icons)'],
  ['P', 'Pen: draw freehand lines (Esc to stop)'],
  ['A / Enter / double-click', 'Edit the points of a pen drawing or imported path'],
  ['A · + · − · Shift+C', 'While editing points: select · add point · remove point · corner ↔ smooth'],
  ['Delete (editing points)', 'Delete the selected points (the path opens there)'],
  ['Alt (drag a handle)', 'Move one handle on its own (makes a corner)'],
  ['Arrows / Ctrl+A (editing points)', 'Nudge the selected points · select all points'],
  ['Enter / Esc (editing points)', 'Finish editing (Esc steps back one level first)'],
  ['Space', 'Play / Pause'],
  ['Home / End', 'Go to first / last frame'],
  [', / .', 'Previous / next frame (Shift: 10 frames)'],
  ['← / →', 'Previous / next frame (when nothing is selected)'],
  ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / Redo (also Ctrl+Y)'],
  ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy / Cut / Paste layers'],
  ['Ctrl+D', 'Duplicate selection'],
  ['Delete / Backspace', 'Delete selected keyframe, or the selected layers'],
  ['Arrow keys', 'Nudge 1px (Shift: 10px)'],
  ['Ctrl+] / Ctrl+[', 'Bring forward / Send backward'],
  ['Ctrl+Shift+] / [', 'Bring to front / Send to back'],
  ['Ctrl+A', 'Select all'],
  ['Ctrl+G / Ctrl+Shift+G', 'Group selected layers / Ungroup'],
  ['Double-click grouped layer', 'Select just that layer inside its group'],
  ['Esc', 'Leave a text field · deselect keyframe / layers'],
  ['Ctrl+S / Ctrl+O', 'Save / Open project'],
  ['Ctrl+E', 'Export (GIF, MP4 or transparent MOV)'],
  ['Alt+N', 'New document'],
  ['Ctrl + / - / 0 / 1', 'Zoom in / out / fit / 100%'],
  ['Shift (drag)', 'Constrain move, keep aspect ratio, snap rotation 15°'],
  ['Alt (resize / draw)', 'Grow or shrink from the centre (both ways)'],
  ['Shift+Alt (resize)', 'From the centre, keeping the aspect ratio'],
  ['Alt (move)', 'Disable snapping'],
  ['Multi-select + handles', 'Scale all selected layers together'],
  ['Double-click text', 'Edit text in place'],
  ['?', 'This list'],
];

export function ShortcutsDialog() {
  const close = useEditor((s) => s.closeDialog);
  return (
    <Modal title="Keyboard shortcuts" onClose={close} width={480}>
      <table className="w-full text-[12px]">
        <tbody>
          {SHORTCUTS.map(([k, v]) => (
            <tr key={k} className="border-b border-edge/60 last:border-0">
              <td className="py-1.5 pr-4 font-mono whitespace-nowrap text-gray-200">{k}</td>
              <td className="py-1.5 text-gray-400">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}
