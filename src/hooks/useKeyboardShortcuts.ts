import { useEffect } from 'react';
import { useEditor } from '../store/editorStore';
import { saveProject } from '../store/actions';
import { cloneLayer, newId, remapMasks } from '../engine/factory';
import type { Layer, LayerGroup } from '../types/document';
import { normalizeGroups } from '../engine/groups';
import { deleteSelectedPoints, editSelectedPath, nudgePoints, selectAllPoints } from '../store/pathEditActions';

type FocusKind = 'text' | 'control' | 'button' | 'none';

/** What kind of element has keyboard focus — decides which keys it owns. */
function focusKind(target: EventTarget | null): FocusKind {
  const el = target as HTMLElement | null;
  if (!el || el === document.body) return 'none';
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return 'text';
  if (el.tagName === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    if (type === 'checkbox' || type === 'radio' || type === 'button' || type === 'color' || type === 'file') return 'button';
    if (type === 'range') return 'control';
    return 'text';
  }
  if (el.tagName === 'SELECT') return 'control';
  if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button' || el.getAttribute('role') === 'menuitem') return 'button';
  return 'none';
}

/** Keys a focused <select>/slider uses itself. */
const CONTROL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', ' ']);

/** App shortcuts that are safe even while typing in a field (they have no text-editing meaning). */
const APP_LEVEL = new Set(['s', 'o', 'e']);

let clipboard: Layer[] = [];
/** Groups that were copied complete — they paste as new groups. */
let clipboardGroups: LayerGroup[] = [];

export function useKeyboardShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useEditor.getState();
      if (s.dialog || e.defaultPrevented) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key;
      const lower = key.length === 1 ? key.toLowerCase() : key;
      const kind = focusKind(e.target);

      if (kind === 'text') {
        // Escape leaves the field; only app-level Ctrl shortcuts pass through.
        if (key === 'Escape') {
          (e.target as HTMLElement).blur();
          return;
        }
        if (!(mod && APP_LEVEL.has(lower))) return;
      }
      if (kind === 'control' && !mod && CONTROL_KEYS.has(key)) return;
      // A focused button would also "click" on Space/Enter — Space is ours (play/pause).
      if (kind === 'button' && key === 'Enter') return;

      if (s.pathEdit && handlePathEditKey(e, mod, key, lower)) return;

      if (mod) {
        handleMod(e, lower, key);
        return;
      }

      if (e.altKey) {
        if (lower === 'n') {
          e.preventDefault();
          s.openDialog('newDocument');
        }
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
        case 'End': {
          e.preventDefault();
          s.pause();
          s.setTime(s.doc.duration);
          break;
        }
        case ',':
        case '<':
          s.pause();
          s.setTime(s.currentTime - (e.shiftKey ? 10 : 1) / s.doc.fps);
          break;
        case '.':
        case '>':
          s.pause();
          s.setTime(s.currentTime + (e.shiftKey ? 10 : 1) / s.doc.fps);
          break;
        case 'Delete':
        case 'Backspace':
          e.preventDefault();
          if (s.selectedKeyframe) {
            const k = s.selectedKeyframe;
            s.removeKeyframe(k.layerId, k.prop, k.id);
          } else if (s.selectedIds.length) {
            s.removeLayers(s.selectedIds);
          }
          break;
        case 'Enter':
          // Enter on a selected path shape (e.g. a pen drawing) edits its points.
          if (editSelectedPath()) e.preventDefault();
          break;
        case 'Escape':
          s.closeContextMenu();
          if (s.selectedKeyframe) s.selectKeyframe(null);
          else if (s.tool !== 'select') s.setTool('select');
          else s.select([]);
          break;
        case 'ArrowLeft':
        case 'ArrowRight':
        case 'ArrowUp':
        case 'ArrowDown': {
          if (!s.selectedIds.length) {
            // Nothing selected: left/right step through frames.
            if (key === 'ArrowLeft' || key === 'ArrowRight') {
              e.preventDefault();
              s.pause();
              s.setTime(s.currentTime + (key === 'ArrowLeft' ? -1 : 1) / s.doc.fps);
            }
            return;
          }
          e.preventDefault();
          const step = e.shiftKey ? 10 : 1;
          const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
          const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
          s.nudge(dx, dy);
          break;
        }
        default:
          switch (lower) {
            case 'v':
              s.setTool('select');
              break;
            case 't':
              s.setTool('text');
              break;
            case 's':
              s.setTool('shape');
              break;
            case 'i':
              document.querySelector<HTMLInputElement>('[data-testid="input-image"]')?.click();
              break;
            case 'b':
              s.openDialog('background');
              break;
            case 'k':
              s.openDialog('icons');
              break;
            case 'p':
              s.setTool('pen');
              break;
            case 'a':
              // Direct selection: edit the points of the selected path.
              if (!editSelectedPath() && s.selectedIds.length === 1) s.toast('Only pen drawings and imported paths / icons have editable points.', 'info');
              break;
            case '?':
              s.openDialog('shortcuts');
              break;
          }
      }
      if (key === ' ' && kind === 'button') (e.target as HTMLElement).blur();
    };

    // Stop a focused button from activating on Space key-up (we already handled Space).
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ' && focusKind(e.target) === 'button' && !useEditor.getState().dialog) e.preventDefault();
    };

    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);
}

/** Keys while editing points (Illustrator-style). True = handled. */
function handlePathEditKey(e: KeyboardEvent, mod: boolean, key: string, lower: string): boolean {
  const s = useEditor.getState();
  const pe = s.pathEdit;
  if (!pe) return false;
  if (mod) {
    if (lower !== 'a') return false;
    e.preventDefault();
    selectAllPoints();
    return true;
  }
  if (e.altKey) return false;
  switch (key) {
    case 'Delete':
    case 'Backspace':
      // Deletes points, never the whole layer by accident.
      e.preventDefault();
      deleteSelectedPoints();
      return true;
    case 'Escape':
      // Step back: tool → selection → leave editing.
      if (pe.mode !== 'direct') s.setPathEditMode('direct');
      else if (pe.selected.length) s.selectPathNodes([]);
      else s.stopPathEdit();
      return true;
    case 'Enter':
      e.preventDefault();
      s.stopPathEdit();
      return true;
    case '+':
    case '=':
      s.setPathEditMode('add');
      return true;
    case '-':
    case '_':
      s.setPathEditMode('remove');
      return true;
    case 'ArrowLeft':
    case 'ArrowRight':
    case 'ArrowUp':
    case 'ArrowDown': {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      nudgePoints(key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0, key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0);
      return true;
    }
  }
  if (lower === 'c' && e.shiftKey) {
    s.setPathEditMode('convert');
    return true;
  }
  if (lower === 'a') {
    s.setPathEditMode('direct');
    return true;
  }
  return false;
}

function handleMod(e: KeyboardEvent, lower: string, key: string) {
  const s = useEditor.getState();
  const prevent = () => e.preventDefault();
  switch (lower) {
    case 'z':
      prevent();
      if (e.shiftKey) s.redo();
      else s.undo();
      return;
    case 'y':
      prevent();
      s.redo();
      return;
    case 'd':
      prevent();
      s.duplicateLayers(s.selectedIds);
      return;
    case 'a':
      prevent();
      s.selectAll();
      return;
    case 'g':
      prevent();
      if (e.shiftKey) s.ungroupSelection();
      else s.groupSelection();
      return;
    case 'c':
    case 'x': {
      const layers = s.doc.layers.filter((l) => s.selectedIds.includes(l.id));
      if (!layers.length) return;
      prevent();
      clipboard = structuredClone(layers);
      clipboardGroups = s.doc.groups.filter((g) => s.doc.layers.filter((l) => l.groupId === g.id).every((l) => s.selectedIds.includes(l.id)) && layers.some((l) => l.groupId === g.id));
      if (lower === 'x') s.removeLayers(s.selectedIds);
      return;
    }
    case 'v': {
      if (!clipboard.length) return;
      prevent();
      s.pushHistory();
      let doc = s.doc;
      const copies: Layer[] = [];
      for (const l of clipboard) {
        const copy = cloneLayer(l, doc, 16);
        copy.name = l.name;
        copies.push(copy);
        doc = { ...doc, layers: [...doc.layers, copy] };
      }
      remapMasks(clipboard, copies); // copies are fresh objects already in doc.layers
      // Whole copied groups paste as new groups; loose members paste ungrouped (on top).
      const added = new Map(clipboardGroups.map((g) => [g.id, { id: newId(), name: g.name, collapsed: false }]));
      clipboard.forEach((l, i) => {
        copies[i].groupId = l.groupId ? (added.get(l.groupId)?.id ?? null) : null;
      });
      doc = normalizeGroups({ ...doc, groups: [...doc.groups, ...added.values()] });
      useEditor.setState({ doc, selectedIds: copies.map((c) => c.id), dirty: true });
      // Pasting again offsets further.
      clipboard = clipboard.map((l) => ({ ...l, x: l.x + 16, y: l.y + 16 }));
      return;
    }
    case 's':
      prevent();
      saveProject();
      return;
    case 'o':
      prevent();
      document.querySelector<HTMLInputElement>('[data-testid="input-open-project"]')?.click();
      return;
    case 'e':
      prevent();
      s.openDialog('export');
      return;
  }
  if (key === '=' || key === '+') {
    prevent();
    s.setZoom(s.zoom * 1.25);
  } else if (key === '-' || key === '_') {
    prevent();
    s.setZoom(s.zoom * 0.8);
  } else if (key === '0') {
    prevent();
    s.requestFit();
  } else if (key === '1') {
    prevent();
    s.setZoom(1);
  } else if (key === ']' || key === '}') {
    prevent();
    const id = s.selectedIds[s.selectedIds.length - 1];
    if (id) (e.shiftKey ? s.bringToFront : s.bringForward)(id);
  } else if (key === '[' || key === '{') {
    prevent();
    const id = s.selectedIds[0];
    if (id) (e.shiftKey ? s.sendToBack : s.sendBackward)(id);
  }
}
