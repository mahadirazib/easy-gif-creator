import { useEffect } from 'react';
import { useEditor } from '../store/editorStore';
import { saveProject } from '../store/actions';

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || el.isContentEditable) return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return !['checkbox', 'radio', 'range', 'button', 'color', 'file'].includes(type);
  }
  return tag === 'SELECT';
}

export function useKeyboardShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useEditor.getState();
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key;

      // Global shortcuts that work even while a dialog is open are limited on purpose.
      if (s.dialog) return;
      if (isTyping(e.target)) return;

      if (mod) {
        const lower = key.toLowerCase();
        if (lower === 'z') {
          e.preventDefault();
          if (e.shiftKey) s.redo();
          else s.undo();
        } else if (lower === 'y') {
          e.preventDefault();
          s.redo();
        } else if (lower === 'd') {
          e.preventDefault();
          s.duplicateLayers(s.selectedIds);
        } else if (lower === 'a') {
          e.preventDefault();
          s.selectAll();
        } else if (lower === 's') {
          e.preventDefault();
          saveProject();
        } else if (lower === 'o') {
          e.preventDefault();
          document.querySelector<HTMLInputElement>('[data-testid="input-open-project"]')?.click();
        } else if (lower === 'e') {
          e.preventDefault();
          s.openDialog('export');
        } else if (key === '=' || key === '+') {
          e.preventDefault();
          s.setZoom(s.zoom * 1.25);
        } else if (key === '-') {
          e.preventDefault();
          s.setZoom(s.zoom * 0.8);
        } else if (key === '0') {
          e.preventDefault();
          s.requestFit();
        } else if (key === '1') {
          e.preventDefault();
          s.setZoom(1);
        } else if (key === ']' || key === '}') {
          e.preventDefault();
          const id = s.selectedIds[s.selectedIds.length - 1];
          if (id) (e.shiftKey ? s.bringToFront : s.bringForward)(id);
        } else if (key === '[' || key === '{') {
          e.preventDefault();
          const id = s.selectedIds[0];
          if (id) (e.shiftKey ? s.sendToBack : s.sendBackward)(id);
        }
        return;
      }

      if (e.altKey && key.toLowerCase() === 'n') {
        e.preventDefault();
        s.openDialog('newDocument');
        return;
      }

      switch (key) {
        case ' ':
          e.preventDefault();
          s.togglePlay();
          break;
        case 'Home':
          e.preventDefault();
          s.stop();
          break;
        case ',':
          s.pause();
          s.setTime(s.currentTime - 1 / s.doc.fps);
          break;
        case '.':
          s.pause();
          s.setTime(s.currentTime + 1 / s.doc.fps);
          break;
        case 'Delete':
        case 'Backspace':
          if (s.selectedIds.length) {
            e.preventDefault();
            s.removeLayers(s.selectedIds);
          }
          break;
        case 'Escape':
          s.closeContextMenu();
          if (s.tool !== 'select') s.setTool('select');
          else s.select([]);
          break;
        case 'ArrowLeft':
        case 'ArrowRight':
        case 'ArrowUp':
        case 'ArrowDown': {
          if (!s.selectedIds.length) return;
          e.preventDefault();
          const step = e.shiftKey ? 10 : 1;
          const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
          const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
          s.nudge(dx, dy);
          break;
        }
        case 'v':
        case 'V':
          s.setTool('select');
          break;
        case 't':
        case 'T':
          s.setTool('text');
          break;
        case 's':
        case 'S':
          s.setTool('shape');
          break;
        case 'i':
        case 'I':
          document.querySelector<HTMLInputElement>('[data-testid="input-image"]')?.click();
          break;
        case 'b':
        case 'B':
          s.openDialog('background');
          break;
        case '?':
          s.openDialog('shortcuts');
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
