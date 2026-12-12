import { useEditor } from '../../store/editorStore';
import { Modal } from '../ui';

const SHORTCUTS: [string, string][] = [
  ['V / T / S', 'Select, Text, Shape (draw) tools'],
  ['I', 'Upload image'],
  ['B', 'Background settings'],
  ['Space', 'Play / Pause'],
  ['Home', 'Stop & go to frame 0'],
  [', / .', 'Previous / next frame'],
  ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / Redo'],
  ['Ctrl+D', 'Duplicate selection'],
  ['Delete / Backspace', 'Delete selection'],
  ['Arrow keys', 'Nudge 1px (Shift: 10px)'],
  ['Ctrl+] / Ctrl+[', 'Bring forward / Send backward'],
  ['Ctrl+Shift+] / [', 'Bring to front / Send to back'],
  ['Ctrl+A', 'Select all'],
  ['Esc', 'Deselect / close'],
  ['Ctrl+S / Ctrl+O', 'Save / Open project'],
  ['Ctrl+E', 'Export GIF'],
  ['Ctrl + / - / 0', 'Zoom in / out / fit'],
  ['Shift (drag)', 'Constrain move, keep aspect ratio, snap rotation 15°'],
  ['Alt (drag)', 'Disable snapping'],
  ['Double-click text', 'Edit text in place'],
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
