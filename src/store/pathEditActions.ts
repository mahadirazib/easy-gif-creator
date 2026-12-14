/**
 * Point-editing commands shared by the canvas, the point-editing bar and the
 * keyboard shortcuts. The geometry lives in engine/pathEdit.ts.
 */
import type { ShapeLayer } from '../types/document';
import { resolveLayer } from '../engine/keyframes';
import { applySubPaths, convertNode, deleteNodes, layerSubPaths, moveNodes, nodeCount, toLocal, type SubPath } from '../engine/pathEdit';
import { useEditor } from './editorStore';

export interface PathEditTarget {
  raw: ShapeLayer;
  /** The layer as shown at the playhead (what local coordinates refer to). */
  placed: ShapeLayer;
  subs: SubPath[];
  selected: number[];
}

/** The path being edited, or null (and point editing ends if its layer is gone or no longer a path). */
export function pathEditTarget(): PathEditTarget | null {
  const s = useEditor.getState();
  const pe = s.pathEdit;
  if (!pe) return null;
  const raw = s.doc.layers.find((l) => l.id === pe.layerId);
  if (!raw || raw.type !== 'shape' || raw.shape !== 'path' || !raw.pathData) {
    s.stopPathEdit();
    return null;
  }
  const placed = resolveLayer(raw, s.currentTime) as ShapeLayer;
  const subs = layerSubPaths(placed);
  return { raw, placed, subs, selected: pe.selected.filter((i) => i < nodeCount(subs)) };
}

/**
 * Writes edited points back to the layer. `history`: true = new undo step,
 * false = part of a drag that already recorded one, a string = merge repeats (nudging).
 * When no side is left, the layer is deleted. Returns the new layer.
 */
export function commitPath(target: Pick<PathEditTarget, 'raw' | 'placed'>, subs: SubPath[], history: boolean | string = true): ShapeLayer | null {
  const s = useEditor.getState();
  const next = applySubPaths(target.raw, target.placed, subs);
  if (!next) {
    s.removeLayers([target.raw.id]);
    s.toast('Deleted the last points, so the drawing was removed.', 'info');
    return null;
  }
  s.replaceLayer(target.raw.id, next, history === true ? undefined : history === false ? false : history);
  return next;
}

/** Delete / Backspace: removes the selected points and the sides touching them (the path opens there). */
export function deleteSelectedPoints(): boolean {
  const t = pathEditTarget();
  if (!t || t.selected.length === 0) return false;
  commitPath(t, deleteNodes(t.subs, t.selected));
  useEditor.getState().selectPathNodes([]);
  return true;
}

/** Toggles the selected points between corner and smooth. */
export function convertSelectedPoints(): boolean {
  const t = pathEditTarget();
  if (!t || t.selected.length === 0) return false;
  let subs = t.subs;
  for (const i of t.selected) subs = convertNode(subs, i);
  commitPath(t, subs);
  return true;
}

/** Arrow keys: moves the selected points by (dx, dy) canvas pixels. */
export function nudgePoints(dx: number, dy: number): boolean {
  const t = pathEditTarget();
  if (!t || t.selected.length === 0) return false;
  const c = { x: t.placed.x + t.placed.width / 2, y: t.placed.y + t.placed.height / 2 };
  const a = toLocal(t.placed, c);
  const b = toLocal(t.placed, { x: c.x + dx, y: c.y + dy });
  commitPath(t, moveNodes(t.subs, t.selected, b.x - a.x, b.y - a.y), `path-nudge:${t.raw.id}`);
  return true;
}

export function selectAllPoints(): void {
  const t = pathEditTarget();
  if (t) useEditor.getState().selectPathNodes([...Array(nodeCount(t.subs)).keys()]);
}

/** Starts point editing on the single selected layer when it's a path shape. */
export function editSelectedPath(): boolean {
  const s = useEditor.getState();
  return s.selectedIds.length === 1 && s.startPathEdit(s.selectedIds[0]);
}
