import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ImagePlus, Wallpaper } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import { addShape, addText, handleDroppedFiles } from '../store/actions';
import { maskLayerIds, renderFrame } from '../engine/renderer';
import { onImageLoaded } from '../engine/imageCache';
import { isLayerActive } from '../engine/animation';
import {
  boxCenter,
  boxCorners,
  layerAABB,
  normalizeAngle,
  normalizeRect,
  rectsIntersect,
  rotatePoint,
  unionRects,
  type Point,
  type Rect,
} from '../engine/geometry';
import { snapRect, type Guide } from '../engine/snapping';
import { hitsLayer } from '../engine/hitTest';
import { resolveLayer } from '../engine/keyframes';
import { layerBoxAt } from '../store/editorStore';
import type { Layer, ShapeLayer, TextLayer } from '../types/document';
import { cx } from './ui';
import { groupKeepsRatio, modsFor, resizeRect, resizeScaled, scaleLayerToGroup, type ResizeHandle } from '../engine/transform';
import { TextEditorOverlay } from './TextEditorOverlay';
import { expandToGroups } from '../engine/groups';
import { hasMotionPath, pathPoints, samplePath } from '../engine/motionPath';
import { freehandLayer } from '../engine/freehand';
import { PenOptions } from './PenOptions';
import { PathEditBar } from './PathEditBar';
import {
  convertNode,
  fromSubPaths,
  insertNode,
  layerSubPaths,
  moveHandle,
  moveNodes,
  nearestSegment,
  neighbours,
  nodeAt,
  pullHandles,
  removeNodes,
  toLocal,
  toWorld,
  type PathEditMode,
  type SubPath,
} from '../engine/pathEdit';
import { commitPath, pathEditTarget } from '../store/pathEditActions';

type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rotate';

const HANDLE_CURSORS: Record<HandleId, string> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  rotate: 'grab',
};

const SNAP_PX = 6;

/** The parts of a pointer event the drag logic reads (so modifier key changes can replay it). */
type PointerLike = { clientX: number; clientY: number; shiftKey: boolean; altKey: boolean };

type DragState =
  | { kind: 'move'; start: Point; origins: Map<string, { x: number; y: number }>; started: boolean; bounds: Rect; targets: Rect[] }
  | { kind: 'resize'; start: Point; layer: Layer; handle: Exclude<HandleId, 'rotate'>; started: boolean }
  | { kind: 'rotate'; start: Point; layer: Layer; startAngle: number; started: boolean }
  /** Scaling a multi-selection by its combined bounding box. `layers` are resolved at the playhead. */
  | { kind: 'groupResize'; start: Point; layers: Layer[]; bounds: Rect; handle: ResizeHandle; ratioByDefault: boolean; started: boolean }
  | { kind: 'marquee'; start: Point; additive: boolean; base: string[] }
  /** Dragging a motion-path keyframe dot: `origin` is the layer's x / y at that key. */
  | { kind: 'pathPoint'; start: Point; layerId: string; local: number; origin: Point; started: boolean }
  | { kind: 'draw'; start: Point }
  | { kind: 'pen'; start: Point; points: Point[] }
  // Point editing: `base` / `placed` / `subs` are the path when the drag started (every move re-applies from them).
  | { kind: 'nodes'; start: Point; base: ShapeLayer; placed: ShapeLayer; subs: SubPath[]; indices: number[]; started: boolean }
  | { kind: 'nodeHandle'; start: Point; base: ShapeLayer; placed: ShapeLayer; subs: SubPath[]; index: number; side: 'in' | 'out'; independent: boolean; started: boolean }
  /** Convert tool: dragging out of an anchor pulls symmetric handles; a plain click toggles corner / smooth. */
  | { kind: 'pullHandles'; start: Point; base: ShapeLayer; placed: ShapeLayer; subs: SubPath[]; index: number; started: boolean }
  | { kind: 'nodeMarquee'; start: Point; placed: ShapeLayer; subs: SubPath[]; base: number[] };

export function Stage() {
  const doc = useEditor((s) => s.doc);
  const zoom = useEditor((s) => s.zoom);
  const currentTime = useEditor((s) => s.currentTime);
  const selectedIds = useEditor((s) => s.selectedIds);
  const tool = useEditor((s) => s.tool);
  const shapeKind = useEditor((s) => s.shapeKind);
  const editingTextId = useEditor((s) => s.editingTextId);
  const fitRequest = useEditor((s) => s.fitRequest);
  const isPlaying = useEditor((s) => s.isPlaying);

  const scrollRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const lastPointer = useRef<{ clientX: number; clientY: number } | null>(null);
  const pointerMoveRef = useRef<(e: PointerLike) => void>(() => {});

  const [imageTick, setImageTick] = useState(0);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [drawRect, setDrawRect] = useState<Rect | null>(null);
  const [penPoints, setPenPoints] = useState<Point[] | null>(null);
  const pen = useEditor((s) => s.pen);
  const pathEdit = useEditor((s) => s.pathEdit);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [dropZone, setDropZone] = useState<'layer' | 'background'>('layer');

  useEffect(() => onImageLoaded(() => setImageTick((n) => n + 1)), []);

  // ---- rendering -------------------------------------------------------------
  const hiddenIds = useMemo(() => new Set(editingTextId ? [editingTextId] : []), [editingTextId]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const maxSide = 8192;
    const scale = Math.min(zoom * dpr, maxSide / doc.width, maxSide / doc.height);
    const w = Math.max(1, Math.round(doc.width * scale));
    const h = Math.max(1, Math.round(doc.height * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // Selected mask layers are ghosted so they can be seen while positioning them.
    const masks = maskLayerIds(doc);
    const ghostMaskIds = new Set(selectedIds.filter((id) => masks.has(id)));
    renderFrame(ctx, doc, currentTime, { scale, hiddenIds, ghostMaskIds });
  }, [doc, zoom, currentTime, imageTick, hiddenIds, selectedIds]);

  // ---- fit to screen -----------------------------------------------------------
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const { doc: d, setZoom } = useEditor.getState();
    const pad = 80;
    const z = Math.min((el.clientWidth - pad) / d.width, (el.clientHeight - pad) / d.height, 2);
    setZoom(Math.max(0.05, Math.floor(z * 100) / 100));
  }, [fitRequest]);

  // Ctrl/⌘ + wheel zoom (needs a non-passive native listener).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const { zoom: z, setZoom } = useEditor.getState();
      setZoom(Math.round(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1) * 100) / 100);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // ---- helpers -------------------------------------------------------------------
  const toDoc = useCallback(
    (clientX: number, clientY: number): Point => {
      const r = boardRef.current!.getBoundingClientRect();
      return { x: (clientX - r.left) / zoom, y: (clientY - r.top) / zoom };
    },
    [zoom],
  );

  const hitTest = useCallback(
    (p: Point, includeLocked = false): Layer | null => {
      const { doc: d, currentTime: t } = useEditor.getState();
      const tol = 4 / zoom;
      const masks = maskLayerIds(d);
      const sel = useEditor.getState().selectedIds;
      for (let i = d.layers.length - 1; i >= 0; i--) {
        const l = d.layers[i];
        if (!l.visible || (!includeLocked && l.locked) || !isLayerActive(l, t)) continue;
        // Mask layers are invisible stencils: only pickable once selected (via the Layers panel).
        if (masks.has(l.id) && !sel.includes(l.id)) continue;
        if (hitsLayer(layerBoxAt(l, t), p, tol)) return l;
      }
      return null;
    },
    [zoom],
  );

  // ---- pointer handling -------------------------------------------------------------
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as Element;
    if (target.closest('[data-text-editor]')) return;
    const state = useEditor.getState();
    state.closeContextMenu();
    if (state.editingTextId) {
      state.setEditingText(null);
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
    if (state.isPlaying) state.pause();
    const p = toDoc(e.clientX, e.clientY);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (state.pathEdit && pathEditDown(p, target, e.shiftKey, e.altKey)) return;

    if (state.tool === 'text') {
      state.setTool('select');
      const hit = hitTest(p);
      if (hit?.type === 'text') {
        state.select([hit.id]);
        state.setEditingText(hit.id);
      } else {
        state.setEditingText(addText(p));
      }
      return;
    }

    if (state.tool === 'pen') {
      dragRef.current = { kind: 'pen', start: p, points: [p] };
      setPenPoints([p]);
      return;
    }

    if (state.tool === 'shape') {
      dragRef.current = { kind: 'draw', start: p };
      setDrawRect({ x: p.x, y: p.y, width: 0, height: 0 });
      return;
    }

    const pathEl = target.closest('[data-path-time]');
    if (pathEl && state.selectedIds.length === 1) {
      const layer = state.doc.layers.find((l) => l.id === state.selectedIds[0]);
      if (layer && !layer.locked) {
        const local = Number(pathEl.getAttribute('data-path-time'));
        const pt = pathPoints(layer).find((q) => Math.abs(q.time - local) < 1e-6);
        if (pt) {
          // Jump to that keyframe so the layer sits on the dot being dragged.
          state.setTime(layer.startTime + local);
          dragRef.current = { kind: 'pathPoint', start: p, layerId: layer.id, local, origin: { x: pt.x, y: pt.y }, started: false };
          return;
        }
      }
    }

    const handleEl = target.closest('[data-handle]');
    if (handleEl && handleEl.hasAttribute('data-group')) {
      const t = state.currentTime;
      const raws = state.doc.layers.filter((l) => state.selectedIds.includes(l.id) && !l.locked);
      const bounds = unionRects(raws.map((l) => layerAABB(layerBoxAt(l, t))));
      if (raws.length && bounds && bounds.width > 0 && bounds.height > 0) {
        const layers = raws.map((l) => resolveLayer(l, t));
        dragRef.current = {
          kind: 'groupResize',
          start: p,
          layers,
          bounds,
          handle: handleEl.getAttribute('data-handle') as ResizeHandle,
          ratioByDefault: groupKeepsRatio(layers),
          started: false,
        };
        return;
      }
    }
    if (handleEl && state.selectedIds.length === 1) {
      const raw = state.doc.layers.find((l) => l.id === state.selectedIds[0]);
      // Transform what's on screen now (keyframed values at the playhead).
      const layer = raw && resolveLayer(raw, state.currentTime);
      if (layer && !layer.locked) {
        const handle = handleEl.getAttribute('data-handle') as HandleId;
        if (handle === 'rotate') {
          const c = boxCenter(layer);
          dragRef.current = { kind: 'rotate', start: p, layer, startAngle: Math.atan2(p.y - c.y, p.x - c.x), started: false };
        } else {
          dragRef.current = { kind: 'resize', start: p, layer, handle, started: false };
        }
        return;
      }
    }

    const hit = hitTest(p);
    if (hit) {
      let ids = state.selectedIds;
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        // Grouped layers toggle as a whole group.
        if (hit.groupId) state.selectGroup(hit.groupId, true);
        else state.toggleSelect(hit.id);
        ids = useEditor.getState().selectedIds;
        if (!ids.includes(hit.id)) return;
      } else if (!ids.includes(hit.id)) {
        // A click picks the whole group; double-click picks a single member.
        ids = expandToGroups(state.doc, [hit.id]);
        state.select(ids);
      }
      const moving = state.doc.layers.filter((l) => ids.includes(l.id) && !l.locked);
      if (moving.length === 0) return;
      const t = state.currentTime;
      dragRef.current = {
        kind: 'move',
        start: p,
        started: false,
        origins: new Map(moving.map((l) => [l.id, resolveLayer(l, t)]).map(([id, r]) => [id as string, { x: (r as Layer).x, y: (r as Layer).y }])),
        bounds: unionRects(moving.map((l) => layerAABB(layerBoxAt(l, t))))!,
        targets: (() => {
          const masks = maskLayerIds(state.doc);
          return state.doc.layers.filter((l) => !ids.includes(l.id) && !masks.has(l.id) && l.visible && isLayerActive(l, t)).map((l) => layerAABB(layerBoxAt(l, t)));
        })(),
      };
      return;
    }

    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    if (!additive) state.select([]);
    dragRef.current = { kind: 'marquee', start: p, additive, base: additive ? state.selectedIds : [] };
  };

  /** Point editing: handles a press on the edited path. False = not for us (e.g. a click on another layer ends editing). */
  const pathEditDown = (p: Point, target: Element, shift: boolean, alt: boolean): boolean => {
    const state = useEditor.getState();
    const t = pathEditTarget();
    const pe = state.pathEdit;
    if (!t || !pe) return false;
    const { raw: base, placed, subs } = t;
    const mode = pe.mode;
    const local = toLocal(placed, p);
    const handleEl = target.closest('[data-node-handle]');
    const nodeEl = target.closest('[data-node]');

    if (handleEl && mode !== 'remove') {
      const index = Number(handleEl.getAttribute('data-node-handle'));
      const side = handleEl.getAttribute('data-side') === 'in' ? 'in' : 'out';
      dragRef.current = { kind: 'nodeHandle', start: p, base, placed, subs, index, side, independent: alt || mode === 'convert', started: false };
      return true;
    }
    if (nodeEl) {
      const index = Number(nodeEl.getAttribute('data-node'));
      if (mode === 'remove') {
        commitPath(t, removeNodes(subs, [index]));
        state.selectPathNodes([]);
        return true;
      }
      if (mode === 'convert') {
        state.selectPathNodes([index]);
        dragRef.current = { kind: 'pullHandles', start: p, base, placed, subs, index, started: false };
        return true;
      }
      let sel = t.selected;
      if (shift) {
        sel = sel.includes(index) ? sel.filter((i) => i !== index) : [...sel, index];
        state.selectPathNodes(sel);
        if (!sel.includes(index)) return true;
      } else if (!sel.includes(index)) {
        sel = [index];
        state.selectPathNodes(sel);
      }
      dragRef.current = { kind: 'nodes', start: p, base, placed, subs, indices: sel, started: false };
      return true;
    }
    const hit = nearestSegment(subs, local, 6 / (zoom * (placed.scale || 1)));
    if (hit && (mode === 'add' || mode === 'direct')) {
      if (mode === 'add') {
        // Click adds a point without changing the curve; keep dragging to move it (one undo step).
        const added = insertNode(subs, hit.sub, hit.seg, hit.t);
        const next = commitPath(t, added.subs);
        if (!next) return true;
        state.selectPathNodes([added.index]);
        const nextPlaced = resolveLayer(next, state.currentTime) as ShapeLayer;
        dragRef.current = { kind: 'nodes', start: p, base: next, placed: nextPlaced, subs: layerSubPaths(nextPlaced), indices: [added.index], started: true };
        return true;
      }
      // Direct selection on a side: pick both its ends and drag the side.
      const { next } = neighbours(subs, indexOfSide(subs, hit.sub, hit.seg));
      const ends = [indexOfSide(subs, hit.sub, hit.seg), next ?? indexOfSide(subs, hit.sub, hit.seg)];
      const sel = shift ? [...new Set([...t.selected, ...ends])] : ends;
      state.selectPathNodes(sel);
      dragRef.current = { kind: 'nodes', start: p, base, placed, subs, indices: sel, started: false };
      return true;
    }
    const other = hitTest(p);
    if (other && other.id !== base.id) {
      state.stopPathEdit();
      return false;
    }
    if (mode === 'direct') {
      if (!shift) state.selectPathNodes([]);
      dragRef.current = { kind: 'nodeMarquee', start: p, placed, subs, base: shift ? t.selected : [] };
    }
    return true;
  };

  const onPointerMove = (e: PointerLike) => {
    const drag = dragRef.current;
    lastPointer.current = { clientX: e.clientX, clientY: e.clientY };
    const p = toDoc(e.clientX, e.clientY);
    if (!drag) {
      const hit = useEditor.getState().tool === 'select' ? hitTest(p) : null;
      setHoverId(hit?.id ?? null);
      return;
    }
    if (drag.kind === 'pen') {
      drag.points.push(p);
      setPenPoints(drag.points.slice());
      return;
    }
    const state = useEditor.getState();
    const threshold = 3 / zoom;
    const moved = Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > threshold;

    switch (drag.kind) {
      case 'move': {
        if (!drag.started) {
          if (!moved) return;
          drag.started = true;
          state.pushHistory();
        }
        let dx = p.x - drag.start.x;
        let dy = p.y - drag.start.y;
        if (e.shiftKey) {
          // Constrain to the dominant axis.
          if (Math.abs(dx) > Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        let snapGuides: Guide[] = [];
        if (!e.altKey) {
          const moving = { ...drag.bounds, x: drag.bounds.x + dx, y: drag.bounds.y + dy };
          const snap = snapRect(moving, drag.targets, state.doc, SNAP_PX / zoom);
          dx += snap.dx;
          dy += snap.dy;
          snapGuides = snap.guides;
        }
        const patches: Record<string, Partial<Layer>> = {};
        drag.origins.forEach((o, id) => {
          patches[id] = { x: round2(o.x + dx), y: round2(o.y + dy) };
        });
        state.updateLayers(patches, false);
        setGuides(snapGuides);
        break;
      }
      case 'resize': {
        if (!drag.started) {
          if (!moved) return;
          drag.started = true;
          state.pushHistory();
        }
        // Shift: keep ratio · Alt: grow/shrink around the centre (both: proportional from the centre).
        state.updateLayer(drag.layer.id, resizeScaled(drag.layer, drag.handle, p, modsFor(e.shiftKey, e.altKey)), false);
        break;
      }
      case 'groupResize': {
        if (!drag.started) {
          if (!moved) return;
          drag.started = true;
          state.pushHistory();
        }
        const to = resizeRect(drag.bounds, drag.handle, p, modsFor(e.shiftKey, e.altKey, drag.ratioByDefault));
        const patches: Record<string, Partial<Layer>> = {};
        for (const l of drag.layers) patches[l.id] = scaleLayerToGroup(l, drag.bounds, to);
        state.updateLayers(patches, false);
        break;
      }
      case 'rotate': {
        if (!drag.started) {
          drag.started = true;
          state.pushHistory();
        }
        const c = boxCenter(drag.layer);
        const a = Math.atan2(p.y - c.y, p.x - c.x);
        let rot = drag.layer.rotation + ((a - drag.startAngle) * 180) / Math.PI;
        if (e.shiftKey) rot = Math.round(rot / 15) * 15;
        else {
          const nearest = Math.round(rot / 45) * 45;
          if (Math.abs(rot - nearest) < 3) rot = nearest;
        }
        state.updateLayer(drag.layer.id, { rotation: round2(normalizeAngle(rot)) }, false);
        break;
      }
      case 'pathPoint': {
        if (!drag.started) {
          if (!moved) return;
          drag.started = true;
          state.pushHistory();
        }
        state.setPathPoint(drag.layerId, drag.local, drag.origin.x + p.x - drag.start.x, drag.origin.y + p.y - drag.start.y, false);
        break;
      }
      case 'nodes': {
        if (!drag.started) {
          if (!moved) return;
          drag.started = true;
          state.pushHistory();
        }
        const a = toLocal(drag.placed, drag.start);
        let b = toLocal(drag.placed, p);
        if (e.shiftKey) {
          // Constrain to the dominant axis (in the layer's own frame).
          b = Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
        }
        commitPath({ raw: drag.base, placed: drag.placed }, moveNodes(drag.subs, drag.indices, b.x - a.x, b.y - a.y), false);
        break;
      }
      case 'nodeHandle': {
        if (!drag.started) {
          if (!moved) return;
          drag.started = true;
          state.pushHistory();
        }
        const q = toLocal(drag.placed, p);
        commitPath({ raw: drag.base, placed: drag.placed }, moveHandle(drag.subs, drag.index, drag.side, q.x, q.y, drag.independent || e.altKey), false);
        break;
      }
      case 'pullHandles': {
        if (!drag.started) {
          if (!moved) return;
          drag.started = true;
          state.pushHistory();
        }
        const q = toLocal(drag.placed, p);
        commitPath({ raw: drag.base, placed: drag.placed }, pullHandles(drag.subs, drag.index, q.x, q.y), false);
        break;
      }
      case 'nodeMarquee': {
        const r = normalizeRect(drag.start, p);
        setMarquee(r);
        const inside: number[] = [];
        let k = 0;
        for (const sp of drag.subs)
          for (const n of sp.nodes) {
            const w = toWorld(drag.placed, n);
            if (w.x >= r.x && w.x <= r.x + r.width && w.y >= r.y && w.y <= r.y + r.height) inside.push(k);
            k++;
          }
        state.selectPathNodes([...drag.base, ...inside]);
        break;
      }
      case 'marquee': {
        const r = normalizeRect(drag.start, p);
        setMarquee(r);
        const t = state.currentTime;
        const masks = maskLayerIds(state.doc);
        const hits = state.doc.layers.filter((l) => l.visible && !l.locked && !masks.has(l.id) && isLayerActive(l, t) && rectsIntersect(layerAABB(layerBoxAt(l, t)), r)).map((l) => l.id);
        state.select(expandToGroups(state.doc, [...new Set([...drag.base, ...hits])]));
        break;
      }
      case 'draw': {
        // Shift: square · Alt: drawn out from the press point as the centre.
        let hw = Math.abs(p.x - drag.start.x);
        let hh = Math.abs(p.y - drag.start.y);
        if (e.shiftKey) hw = hh = Math.max(hw, hh);
        const r = e.altKey
          ? { x: drag.start.x - hw, y: drag.start.y - hh, width: hw * 2, height: hh * 2 }
          : { x: p.x < drag.start.x ? drag.start.x - hw : drag.start.x, y: p.y < drag.start.y ? drag.start.y - hh : drag.start.y, width: hw, height: hh };
        setDrawRect(r);
        break;
      }
    }
  };

  pointerMoveRef.current = onPointerMove;

  // Pressing / releasing Shift or Alt mid-drag applies immediately, without moving the mouse.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Shift' && e.key !== 'Alt') return;
      // A lone Alt release would focus the browser menu (Windows) — not wanted while transforming.
      if (e.key === 'Alt' && e.type === 'keyup' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) e.preventDefault();
      if (!dragRef.current || !lastPointer.current) return;
      if (e.key === 'Alt') e.preventDefault();
      pointerMoveRef.current({ ...lastPointer.current, shiftKey: e.shiftKey, altKey: e.altKey });
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
    };
  }, []);

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    setGuides([]);
    setMarquee(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (drag?.kind === 'pullHandles' && !drag.started) {
      commitPath({ raw: drag.base, placed: drag.placed }, convertNode(drag.subs, drag.index));
      return;
    }
    if (drag?.kind === 'pen') {
      setPenPoints(null);
      const state = useEditor.getState();
      const n = state.doc.layers.filter((l) => l.name.startsWith('Drawing')).length + 1;
      const layer = freehandLayer(state.doc, drag.points, state.pen, `Drawing ${n}`);
      // One stroke = one layer = one undo step; the pen stays active for the next stroke.
      if (layer) state.addLayer(layer);
      return;
    }
    if (drag?.kind === 'draw') {
      const state = useEditor.getState();
      const r = drawRect;
      setDrawRect(null);
      if (r && r.width * zoom >= 4 && r.height * zoom >= 4) {
        addShape(state.shapeKind, r);
      } else {
        const id = addShape(state.shapeKind);
        const layer = useEditor.getState().doc.layers.find((l) => l.id === id)!;
        useEditor.getState().updateLayer(id, { x: Math.round(drag.start.x - layer.width / 2), y: Math.round(drag.start.y - layer.height / 2) }, false);
      }
      useEditor.getState().setTool('select');
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const p = toDoc(e.clientX, e.clientY);
    const hit = hitTest(p);
    const state = useEditor.getState();
    if (state.pathEdit) {
      // Double-click away from the path ends point editing.
      if (!hit || hit.id !== state.pathEdit.layerId) state.stopPathEdit();
      return;
    }
    // Double-click a path shape (a pen drawing, an icon part...) to edit its points.
    // In a group, the first double-click picks the member, as for other layers.
    if (hit?.type === 'shape' && hit.shape === 'path' && (!hit.groupId || (state.selectedIds.length === 1 && state.selectedIds[0] === hit.id))) {
      state.startPathEdit(hit.id);
      return;
    }
    if (hit?.type === 'text') {
      useEditor.getState().select([hit.id]);
      useEditor.getState().setEditingText(hit.id);
    } else if (hit?.groupId) {
      // Step into the group: just this layer.
      useEditor.getState().select([hit.id]);
    }
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const p = toDoc(e.clientX, e.clientY);
    const hit = hitTest(p, true);
    const state = useEditor.getState();
    if (!hit) {
      state.closeContextMenu();
      return;
    }
    if (!state.selectedIds.includes(hit.id)) state.select(expandToGroups(state.doc, [hit.id]));
    state.openContextMenu({ x: e.clientX, y: e.clientY, layerId: hit.id });
  };

  // ---- drag & drop files --------------------------------------------------------------
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const onDragOver = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!dragActive) setDragActive(true);
    const zone = (e.target as Element).closest?.('[data-drop-zone]')?.getAttribute('data-drop-zone');
    setDropZone(zone === 'background' ? 'background' : 'layer');
  };
  const onDragLeave = (e: React.DragEvent) => {
    const next = e.relatedTarget as Node | null;
    if (!next || !scrollRef.current?.contains(next)) setDragActive(false);
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length === 0) return;
    const zone = (e.target as Element).closest?.('[data-drop-zone]')?.getAttribute('data-drop-zone');
    const mode = zone === 'background' ? 'background' : 'layer';
    const p = toDoc(e.clientX, e.clientY);
    const inside = p.x >= 0 && p.y >= 0 && p.x <= doc.width && p.y <= doc.height && zone !== 'layer';
    void handleDroppedFiles(files, mode, inside ? p : undefined);
  };

  // ---- overlay geometry -------------------------------------------------------------------
  // Outlines follow keyframed position/scale at the playhead.
  const selected = doc.layers.filter((l) => selectedIds.includes(l.id)).map((l) => layerBoxAt(l, currentTime));
  const single = selected.length === 1 ? selected[0] : null;
  const editRaw = pathEdit && !isPlaying ? doc.layers.find((l) => l.id === pathEdit.layerId) : undefined;
  const editPlaced = editRaw?.type === 'shape' && editRaw.shape === 'path' ? (resolveLayer(editRaw, currentTime) as ShapeLayer) : null;
  const showHandles = !!single && !single.locked && !isPlaying && editingTextId !== single.id && !editPlaced;
  // Multi-selection: one bounding box with handles scales everything together.
  const unlocked = selected.filter((l) => !l.locked);
  const groupBounds = selected.length > 1 && unlocked.length > 0 && !isPlaying ? unionRects(unlocked.map((l) => layerAABB(l))) : null;
  // Motion path of the single selected layer (when X and Y are both keyframed).
  const pathRaw = selected.length === 1 && !isPlaying ? doc.layers.find((l) => l.id === selectedIds[0]) : undefined;
  const motion =
    pathRaw && hasMotionPath(pathRaw)
      ? {
          layer: pathRaw,
          samples: samplePath(pathRaw, pathRaw.endTime - pathRaw.startTime),
          keys: pathPoints(pathRaw),
        }
      : null;
  const hoveredRaw = hoverId && !selectedIds.includes(hoverId) ? doc.layers.find((l) => l.id === hoverId) : null;
  const hovered = hoveredRaw ? layerBoxAt(hoveredRaw, currentTime) : null;
  const editingRaw = editingTextId ? doc.layers.find((l) => l.id === editingTextId && l.type === 'text') : undefined;
  const editingLayer = editingRaw ? (resolveLayer(editingRaw, currentTime) as TextLayer) : undefined;

  const W = doc.width * zoom;
  const H = doc.height * zoom;
  const EDIT_CURSORS: Record<PathEditMode, string> = { direct: 'default', add: 'copy', remove: 'pointer', convert: 'crosshair' };
  const cursor = editPlaced && pathEdit ? EDIT_CURSORS[pathEdit.mode] : tool === 'text' ? 'text' : tool === 'shape' || tool === 'pen' ? 'crosshair' : hoverId ? 'move' : 'default';

  return (
    <div
      ref={scrollRef}
      data-testid="workspace"
      className="scroll-thin relative min-h-0 flex-1 overflow-auto bg-workspace"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={() => setHoverId(null)}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onDragEnter={onDragOver}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      style={{ cursor }}
    >
      <div className="flex min-h-full min-w-full items-center justify-center p-10" style={{ width: 'max-content', height: 'max-content' }}>
        <div ref={boardRef} className="relative shrink-0 shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_10px_40px_rgba(0,0,0,0.5)]" style={{ width: W, height: H }}>
          <canvas
            ref={canvasRef}
            data-testid="stage-canvas"
            data-doc-width={doc.width}
            data-doc-height={doc.height}
            className={cx('absolute inset-0 block', doc.background.type === 'transparent' && 'checkerboard')}
            style={{ width: W, height: H }}
          />
          <svg className="pointer-events-none absolute inset-0 overflow-visible" width={W} height={H} data-testid="stage-overlay">
            {hovered && <polygon points={polyPoints(hovered, zoom)} fill="none" stroke="#818cf8" strokeOpacity={0.7} strokeWidth={1} />}
            {selected.map((l) => (
              <polygon
                key={l.id}
                data-testid={`selection-${l.id}`}
                points={polyPoints(l, zoom)}
                fill="none"
                stroke={l.locked ? '#f59e0b' : '#6366f1'}
                strokeWidth={1.5}
                strokeDasharray={l.locked ? '4 3' : undefined}
              />
            ))}
            {motion && <MotionPathOverlay {...motion} zoom={zoom} currentLocal={currentTime - motion.layer.startTime} />}
            {showHandles && single && <Handles layer={single} zoom={zoom} />}
            {editPlaced && pathEdit && <PathEditOverlay placed={editPlaced} selected={pathEdit.selected} mode={pathEdit.mode} zoom={zoom} />}
            {groupBounds && <GroupHandles bounds={groupBounds} zoom={zoom} />}
            {guides.map((g, i) =>
              g.orientation === 'vertical' ? (
                <line key={i} data-testid="snap-guide" x1={g.position * zoom} x2={g.position * zoom} y1={g.start * zoom - 8} y2={g.end * zoom + 8} stroke="#ec4899" strokeWidth={1} />
              ) : (
                <line key={i} data-testid="snap-guide" y1={g.position * zoom} y2={g.position * zoom} x1={g.start * zoom - 8} x2={g.end * zoom + 8} stroke="#ec4899" strokeWidth={1} />
              ),
            )}
            {marquee && (
              <rect x={marquee.x * zoom} y={marquee.y * zoom} width={marquee.width * zoom} height={marquee.height * zoom} fill="rgba(99,102,241,0.12)" stroke="#6366f1" strokeWidth={1} />
            )}
            {penPoints && penPoints.length > 1 && (
              <polyline
                data-testid="pen-preview"
                points={penPoints.map((q) => `${q.x * zoom},${q.y * zoom}`).join(' ')}
                fill="none"
                stroke={pen.color}
                strokeOpacity={0.8}
                strokeWidth={Math.max(1, pen.width * zoom)}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {drawRect && (
              <rect x={drawRect.x * zoom} y={drawRect.y * zoom} width={drawRect.width * zoom} height={drawRect.height * zoom} fill="rgba(99,102,241,0.08)" stroke="#6366f1" strokeDasharray="4 3" strokeWidth={1} />
            )}
          </svg>
          {editingLayer && <TextEditorOverlay layer={editingLayer} zoom={zoom} />}
        </div>
      </div>

      {tool === 'shape' && (
        <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded bg-black/70 px-3 py-1 text-[12px] text-white">
          Click or drag on the canvas to place a {shapeKind === 'roundRect' ? 'rounded rectangle' : shapeKind} · Shift = square
        </div>
      )}
      {tool === 'pen' && <PenOptions />}
      {pathEdit && tool === 'select' && <PathEditBar />}
      {tool === 'text' && (
        <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded bg-black/70 px-3 py-1 text-[12px] text-white">
          Click on the canvas to add text
        </div>
      )}

      {dragActive && (
        <div className="absolute inset-0 z-30 flex gap-4 bg-black/60 p-6" data-testid="drop-overlay">
          <div
            data-drop-zone="layer"
            data-testid="drop-zone-layer"
            className={cx(
              'flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed text-white transition-colors',
              dropZone === 'layer' ? 'border-accent bg-accent/20' : 'border-white/30',
            )}
          >
            <ImagePlus size={36} />
            <div className="text-[15px] font-semibold">Add as layer</div>
            <div className="text-[12px] text-gray-300">PNG, JPG, SVG, WebP · or a project .json</div>
          </div>
          <div
            data-drop-zone="background"
            data-testid="drop-zone-background"
            className={cx(
              'flex w-1/3 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed text-white transition-colors',
              dropZone === 'background' ? 'border-accent bg-accent/20' : 'border-white/30',
            )}
          >
            <Wallpaper size={36} />
            <div className="text-[15px] font-semibold">Set as background</div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Dashed motion path through the layer centre, with draggable keyframe dots. */
function MotionPathOverlay({ layer, samples, keys, zoom, currentLocal }: { layer: Layer; samples: { x: number; y: number }[]; keys: { time: number; x: number; y: number }[]; zoom: number; currentLocal: number }) {
  const ox = layer.width / 2;
  const oy = layer.height / 2;
  const pts = samples.map((p) => `${(p.x + ox) * zoom},${(p.y + oy) * zoom}`).join(' ');
  return (
    <g data-testid="motion-path" data-smoothing={layer.motionSmoothing}>
      <polyline points={pts} fill="none" stroke="#0f172a" strokeOpacity={0.5} strokeWidth={3} />
      <polyline points={pts} fill="none" stroke="#38bdf8" strokeWidth={1.5} strokeDasharray="6 4" />
      {keys.map((k) => {
        const active = Math.abs(k.time - currentLocal) < 1e-3;
        return (
          <circle
            key={k.time}
            data-path-time={k.time}
            data-testid="motion-path-key"
            cx={(k.x + ox) * zoom}
            cy={(k.y + oy) * zoom}
            r={active ? 6 : 5}
            fill={active ? '#38bdf8' : '#fff'}
            stroke="#0284c7"
            strokeWidth={1.5}
            style={{ pointerEvents: 'all', cursor: 'move' }}
          >
            <title>{`Keyframe at ${(layer.startTime + k.time).toFixed(2)}s — drag to move`}</title>
          </circle>
        );
      })}
    </g>
  );
}

function indexOfSide(subs: SubPath[], sub: number, seg: number): number {
  let k = 0;
  for (let s = 0; s < sub; s++) k += subs[s].nodes.length;
  return k + seg;
}

/** The edited path: its outline, anchor squares and the handles of the selected points and their neighbours. */
function PathEditOverlay({ placed, selected, mode, zoom }: { placed: ShapeLayer; selected: number[]; mode: PathEditMode; zoom: number }) {
  const subs = layerSubPaths(placed);
  const S = (q: Point) => {
    const w = toWorld(placed, q);
    return { x: w.x * zoom, y: w.y * zoom };
  };
  const d = fromSubPaths(subs)
    .map((s) => {
      if (s[0] === 'Z') return 'Z';
      if (s[0] === 'C') {
        const a = S({ x: s[1], y: s[2] });
        const b = S({ x: s[3], y: s[4] });
        const c = S({ x: s[5], y: s[6] });
        return `C${a.x} ${a.y} ${b.x} ${b.y} ${c.x} ${c.y}`;
      }
      const a = S({ x: s[1], y: s[2] });
      return `${s[0]}${a.x} ${a.y}`;
    })
    .join('');
  const sel = new Set(selected);
  // Handles: both of each selected point, plus the facing handle of its neighbours.
  const handles: { index: number; side: 'in' | 'out' }[] = [];
  for (const i of sel) {
    handles.push({ index: i, side: 'in' }, { index: i, side: 'out' });
    const { prev, next } = neighbours(subs, i);
    if (prev !== null && !sel.has(prev)) handles.push({ index: prev, side: 'out' });
    if (next !== null && !sel.has(next)) handles.push({ index: next, side: 'in' });
  }
  const anchors: { index: number; p: Point }[] = [];
  let k = 0;
  for (const sp of subs) for (const n of sp.nodes) anchors.push({ index: k++, p: S(n) });
  return (
    <g data-testid="path-edit" data-mode={mode} data-points={anchors.length}>
      <path d={d} fill="none" stroke="#0f172a" strokeOpacity={0.5} strokeWidth={3} />
      <path d={d} fill="none" stroke="#38bdf8" strokeWidth={1.25} />
      {handles.map(({ index, side }) => {
        const n = nodeAt(subs, index);
        if (!n) return null;
        const hx = side === 'in' ? n.inX : n.outX;
        const hy = side === 'in' ? n.inY : n.outY;
        if (Math.hypot(hx - n.x, hy - n.y) < 0.01) return null; // no handle on this side (straight)
        const a = S(n);
        const h = S({ x: hx, y: hy });
        return (
          <g key={`${index}-${side}`}>
            <line x1={a.x} y1={a.y} x2={h.x} y2={h.y} stroke="#38bdf8" strokeWidth={1} />
            <circle
              data-node-handle={index}
              data-side={side}
              data-testid="path-handle"
              cx={h.x}
              cy={h.y}
              r={4}
              fill="#fff"
              stroke="#0284c7"
              strokeWidth={1.5}
              style={{ pointerEvents: 'all', cursor: 'move' }}
            >
              <title>Drag to shape the curve · Alt: move this handle on its own</title>
            </circle>
          </g>
        );
      })}
      {anchors.map(({ index, p }) => (
        <rect
          key={index}
          data-node={index}
          data-testid="path-node"
          data-selected={sel.has(index) ? 'true' : undefined}
          x={p.x - 4}
          y={p.y - 4}
          width={8}
          height={8}
          fill={sel.has(index) ? '#0284c7' : '#fff'}
          stroke="#0284c7"
          strokeWidth={1.5}
          style={{ pointerEvents: 'all', cursor: mode === 'remove' ? 'pointer' : mode === 'convert' ? 'crosshair' : 'move' }}
        />
      ))}
    </g>
  );
}

function polyPoints(l: Layer, zoom: number): string {
  return boxCorners(l)
    .map((p) => `${p.x * zoom},${p.y * zoom}`)
    .join(' ');
}

function Handles({ layer, zoom }: { layer: Layer; zoom: number }) {
  const c = boxCorners(layer).map((p) => ({ x: p.x * zoom, y: p.y * zoom }));
  const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const pos: Record<Exclude<HandleId, 'rotate'>, Point> = {
    nw: c[0],
    n: mid(c[0], c[1]),
    ne: c[1],
    e: mid(c[1], c[2]),
    se: c[2],
    s: mid(c[2], c[3]),
    sw: c[3],
    w: mid(c[3], c[0]),
  };
  const cornersOnly = layer.type === 'text';
  const ids = (Object.keys(pos) as Exclude<HandleId, 'rotate'>[]).filter((h) => !cornersOnly || h.length === 2);
  // Rotation handle sits above the top edge, following the layer's rotation.
  const up = rotatePoint({ x: 0, y: -26 }, { x: 0, y: 0 }, layer.rotation);
  const rot = { x: pos.n.x + up.x, y: pos.n.y + up.y };
  return (
    <g>
      <line x1={pos.n.x} y1={pos.n.y} x2={rot.x} y2={rot.y} stroke="#6366f1" strokeWidth={1} />
      <circle
        data-handle="rotate"
        data-testid="handle-rotate"
        cx={rot.x}
        cy={rot.y}
        r={6}
        fill="#fff"
        stroke="#6366f1"
        strokeWidth={1.5}
        style={{ pointerEvents: 'all', cursor: HANDLE_CURSORS.rotate }}
      />
      {ids.map((h) => (
        <rect
          key={h}
          data-handle={h}
          data-testid={`handle-${h}`}
          x={pos[h].x - 4.5}
          y={pos[h].y - 4.5}
          width={9}
          height={9}
          rx={1.5}
          fill="#fff"
          stroke="#6366f1"
          strokeWidth={1.5}
          style={{ pointerEvents: 'all', cursor: HANDLE_CURSORS[h] }}
        />
      ))}
    </g>
  );
}

/** Bounding box + 8 handles for scaling a multi-selection together (no rotation handle). */
function GroupHandles({ bounds, zoom }: { bounds: Rect; zoom: number }) {
  const x0 = bounds.x * zoom;
  const y0 = bounds.y * zoom;
  const x1 = (bounds.x + bounds.width) * zoom;
  const y1 = (bounds.y + bounds.height) * zoom;
  const xm = (x0 + x1) / 2;
  const ym = (y0 + y1) / 2;
  const pos: Record<ResizeHandle, Point> = {
    nw: { x: x0, y: y0 },
    n: { x: xm, y: y0 },
    ne: { x: x1, y: y0 },
    e: { x: x1, y: ym },
    se: { x: x1, y: y1 },
    s: { x: xm, y: y1 },
    sw: { x: x0, y: y1 },
    w: { x: x0, y: ym },
  };
  return (
    <g data-testid="group-bounds" data-x={bounds.x} data-y={bounds.y} data-width={bounds.width} data-height={bounds.height}>
      <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill="none" stroke="#6366f1" strokeWidth={1} strokeDasharray="5 3" />
      {(Object.keys(pos) as ResizeHandle[]).map((h) => (
        <rect
          key={h}
          data-handle={h}
          data-group=""
          data-testid={`group-handle-${h}`}
          x={pos[h].x - 4.5}
          y={pos[h].y - 4.5}
          width={9}
          height={9}
          rx={1.5}
          fill="#fff"
          stroke="#6366f1"
          strokeWidth={1.5}
          style={{ pointerEvents: 'all', cursor: HANDLE_CURSORS[h] }}
        />
      ))}
    </g>
  );
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
