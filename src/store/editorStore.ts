import { create } from 'zustand';
import { DEFAULT_PEN, type PenSettings } from '../engine/freehand';
import type { PathEditMode } from '../engine/pathEdit';
import type { AnimationSettings, Background, GifDocument, Keyframe, KeyProp, Layer, LayerGroup, ShapeKind, TextLayer } from '../types/document';
import { cloneLayer, remapMasks, createDocument, MAX_DURATION, MIN_DURATION, refitText } from '../engine/factory';
import { layerAABB, scaledBox, type Rect } from '../engine/geometry';
import { hasTrack, isKeyProp, resolveLayer, round4, sortTrack, upsertKeyframe } from '../engine/keyframes';
import { frameCount, snapToFrame } from '../engine/renderer';
import { expandToGroups, fullySelectedGroups, groupLayers, normalizeGroups, placeLayers, remapGroups, restack, ungroup, type StackOp } from '../engine/groups';

export type Tool = 'select' | 'text' | 'shape' | 'pen';
export type AlignKind = 'left' | 'centerH' | 'right' | 'top' | 'middleV' | 'bottom';
export type Dialog = 'newDocument' | 'export' | 'background' | 'shortcuts' | 'icons' | null;

/** Sidebar sections that can be shown / hidden from the toggle bar above the Layers panel. */
export type SidebarSection = 'layers' | 'properties' | 'mask' | 'timing' | 'animation';
export type SectionVisibility = Record<SidebarSection, boolean>;

export const DEFAULT_SECTIONS: SectionVisibility = { layers: true, properties: true, mask: false, timing: false, animation: false };
const SECTIONS_KEY = 'easy-motion-creator:sections';
/** Key used before the app was renamed (read once as a fallback). */
const LEGACY_SECTIONS_KEY = 'easy-gif-creator:sections';

function loadSections(): SectionVisibility {
  try {
    const raw = typeof localStorage !== 'undefined' ? (localStorage.getItem(SECTIONS_KEY) ?? localStorage.getItem(LEGACY_SECTIONS_KEY)) : null;
    const saved = raw ? (JSON.parse(raw) as Partial<SectionVisibility>) : {};
    const out = { ...DEFAULT_SECTIONS };
    for (const k of Object.keys(out) as SidebarSection[]) if (typeof saved[k] === 'boolean') out[k] = saved[k]!;
    return out;
  } catch {
    return { ...DEFAULT_SECTIONS };
  }
}

export interface ContextMenuState {
  x: number;
  y: number;
  layerId: string;
}

export interface KeyframeRef {
  layerId: string;
  prop: KeyProp;
  id: string;
}

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error';
  message: string;
}

const HISTORY_LIMIT = 150;
const COALESCE_MS = 800;

interface HistoryState {
  past: GifDocument[];
  future: GifDocument[];
  lastKey: string | null;
  lastTime: number;
}

/** Point editing of one 'path' shape (see engine/pathEdit.ts). `selected` are flat node indices. */
export interface PathEditState {
  layerId: string;
  mode: PathEditMode;
  selected: number[];
}

export interface EditorState {
  doc: GifDocument;
  selectedIds: string[];
  tool: Tool;
  shapeKind: ShapeKind;
  /** Pen tool colour, width and smoothing (kept for the session). */
  pen: PenSettings;
  /** Editing the points of a path shape, or null. */
  pathEdit: PathEditState | null;
  zoom: number;
  /** Increments to ask the workspace to re-fit the canvas. */
  fitRequest: number;
  currentTime: number;
  isPlaying: boolean;
  history: HistoryState;
  dialog: Dialog;
  contextMenu: ContextMenuState | null;
  toasts: Toast[];
  /** Layer whose text is being edited inline on the canvas. */
  editingTextId: string | null;
  /** True once the document has unsaved changes. */
  dirty: boolean;
  selectedKeyframe: KeyframeRef | null;
  /** Which sidebar sections are shown (remembered between visits). */
  sections: SectionVisibility;

  // history
  pushHistory: (key?: string) => void;
  undo: () => void;
  redo: () => void;

  // document
  newDocument: (width: number, height: number, background: Background) => void;
  loadDocument: (doc: GifDocument) => void;
  setDocSize: (width: number, height: number) => void;
  setBackground: (patch: Partial<Background>, historyKey?: string) => void;
  setDuration: (seconds: number) => void;
  setFps: (fps: number) => void;
  setLoop: (loop: boolean) => void;
  markSaved: () => void;

  // layers
  addLayer: (layer: Layer, select?: boolean) => void;
  /** Adds several layers (bottom → top) in one undo step, optionally as a new group. */
  addLayers: (layers: Layer[], groupName?: string) => void;
  updateLayer: (id: string, patch: Partial<Layer>, historyKey?: string | false) => void;
  updateLayers: (patches: Record<string, Partial<Layer>>, historyKey?: string | false) => void;
  /** Swaps in a whole new version of a layer (no auto-keyframing). */
  replaceLayer: (id: string, layer: Layer, historyKey?: string | false) => void;
  updateAnimation: (id: string, patch: Partial<AnimationSettings>, historyKey?: string) => void;
  removeLayers: (ids: string[]) => void;
  duplicateLayers: (ids: string[]) => void;
  moveLayerTo: (id: string, index: number) => void;
  /**
   * Moves layers to a drop position (`insertAt` counts in the current list, before
   * they're taken out) and optionally into / out of a group (null = ungrouped).
   */
  placeLayers: (ids: string[], insertAt: number, groupId?: string | null) => void;
  /** One layer, or its whole group when the group is selected — see engine/groups `restack`. */
  restack: (id: string, op: StackOp, selection?: string[]) => void;
  bringToFront: (id: string) => void;
  bringForward: (id: string) => void;
  sendBackward: (id: string) => void;
  sendToBack: (id: string) => void;
  align: (kind: AlignKind) => void;
  nudge: (dx: number, dy: number) => void;

  // groups
  /** Groups the selected layers (Ctrl+G). */
  groupSelection: () => void;
  /** Ungroups every group touched by the selection (Ctrl+Shift+G); the layers stay selected. */
  ungroupSelection: () => void;
  ungroupGroups: (groupIds: string[]) => void;
  updateGroup: (id: string, patch: Partial<Omit<LayerGroup, 'id'>>, historyKey?: string | false) => void;
  /** Selects all members of a group (additive toggles it in/out of the selection). */
  selectGroup: (id: string, additive?: boolean) => void;

  // keyframes
  /** Adds (or updates) a keyframe at absolute time `t` (default: playhead) with `value` (default: current value). */
  addKeyframe: (layerId: string, prop: KeyProp, t?: number, value?: number | string) => string | null;
  updateKeyframe: (layerId: string, prop: KeyProp, id: string, patch: Partial<Omit<Keyframe, 'id'>>, historyKey?: string | false) => void;
  removeKeyframe: (layerId: string, prop: KeyProp, id: string) => void;
  /** Stops animating a property: removes its keyframes and keeps the value at the playhead. */
  clearTrack: (layerId: string, prop: KeyProp) => void;
  selectKeyframe: (ref: KeyframeRef | null) => void;
  /** Moves (or adds) the motion-path point at layer-local `local`: writes X and Y keyframes there. */
  setPathPoint: (layerId: string, local: number, x: number, y: number, historyKey?: string | false) => void;
  /** Replaces the document in one undo step (used by the AI assistant) and selects `select`. */
  commitDoc: (doc: GifDocument, select?: string[]) => void;

  // selection & tools
  select: (ids: string[]) => void;
  toggleSelect: (id: string) => void;
  selectAll: () => void;
  setTool: (tool: Tool, shapeKind?: ShapeKind) => void;
  setPen: (patch: Partial<PenSettings>) => void;
  /** Starts point editing on a path shape (selects it). Returns false for other layers. */
  startPathEdit: (id: string) => boolean;
  stopPathEdit: () => void;
  setPathEditMode: (mode: PathEditMode) => void;
  selectPathNodes: (indices: number[]) => void;
  setEditingText: (id: string | null) => void;

  // view
  setZoom: (zoom: number) => void;
  requestFit: () => void;

  // playback
  setTime: (t: number) => void;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  stop: () => void;

  // ui
  openDialog: (d: Dialog) => void;
  closeDialog: () => void;
  openContextMenu: (m: ContextMenuState) => void;
  closeContextMenu: () => void;
  toast: (message: string, kind?: Toast['kind']) => void;
  dismissToast: (id: number) => void;
  toggleSection: (id: SidebarSection, visible?: boolean) => void;
}

let toastSeq = 1;

const clampZoom = (z: number) => Math.min(8, Math.max(0.05, z));

/**
 * Applies a patch to a layer. Properties that are animated (have keyframes) are
 * written as a keyframe at time `t` instead of the static value.
 */
function patchLayer(layer: Layer, patch: Partial<Layer>, t: number, fps: number): Layer {
  const staticPatch: Record<string, unknown> = { ...patch };
  let keyframes = patch.keyframes ?? layer.keyframes;
  for (const key of Object.keys(patch)) {
    if (key !== 'keyframes' && isKeyProp(layer, key) && (keyframes[key]?.length ?? 0) > 0) {
      keyframes = { ...keyframes, [key]: upsertKeyframe(keyframes[key], t - layer.startTime, (patch as Record<string, number | string>)[key], fps) };
      delete staticPatch[key];
    }
  }
  const next = { ...layer, ...staticPatch, keyframes } as Layer;
  if (next.type === 'text') {
    const textKeys: (keyof TextLayer)[] = ['text', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'strokeEnabled', 'strokeWidth'];
    const needsRefit = textKeys.some((k) => k in staticPatch) && !('width' in staticPatch && 'height' in staticPatch);
    if (needsRefit) {
      const refit = refitText(next);
      // Keep keyframed positions centred too.
      return { ...refit, keyframes: shiftTrack(shiftTrack(refit.keyframes, 'x', refit.x - next.x), 'y', refit.y - next.y) };
    }
  }
  return next;
}

function shiftTrack(tracks: Layer['keyframes'], prop: 'x' | 'y', d: number): Layer['keyframes'] {
  const track = tracks[prop];
  if (!track || !d) return tracks;
  return { ...tracks, [prop]: track.map((k) => ({ ...k, value: Math.round(((k.value as number) + d) * 100) / 100 })) };
}

/** What a layer occupies at time `t`: keyframes resolved and static scale applied. */
export function layerBoxAt(layer: Layer, t: number): Layer {
  const r = resolveLayer(layer, t);
  return scaledBox(r, r.scale);
}


export const useEditor = create<EditorState>()((set, get) => {
  /** Apply a document mutation, optionally recording history first. */
  const mutate = (fn: (doc: GifDocument) => GifDocument, historyKey?: string | false) => {
    if (historyKey !== false) get().pushHistory(historyKey);
    set((s) => ({ doc: fn(s.doc), dirty: true }));
  };

  const mapLayers = (doc: GifDocument, fn: (l: Layer) => Layer): GifDocument => ({ ...doc, layers: doc.layers.map(fn) });

  const indexOf = (id: string) => get().doc.layers.findIndex((l) => l.id === id);

  return {
    doc: createDocument(),
    selectedIds: [],
    tool: 'select',
    shapeKind: 'circle',
    pen: DEFAULT_PEN,
    pathEdit: null,
    zoom: 1,
    fitRequest: 0,
    currentTime: 0,
    isPlaying: false,
    history: { past: [], future: [], lastKey: null, lastTime: 0 },
    dialog: 'newDocument',
    contextMenu: null,
    toasts: [],
    editingTextId: null,
    dirty: false,
    selectedKeyframe: null,
    sections: loadSections(),

    // ---- history -------------------------------------------------------------
    pushHistory: (key) => {
      const { history, doc } = get();
      const now = Date.now();
      if (key && key === history.lastKey && now - history.lastTime < COALESCE_MS) {
        set({ history: { ...history, lastTime: now } });
        return;
      }
      const past = [...history.past, doc];
      if (past.length > HISTORY_LIMIT) past.shift();
      set({ history: { past, future: [], lastKey: key ?? null, lastTime: now } });
    },
    undo: () => {
      const { history, doc } = get();
      if (history.past.length === 0) return;
      const prev = history.past[history.past.length - 1];
      set({
        doc: prev,
        dirty: true,
        history: { past: history.past.slice(0, -1), future: [doc, ...history.future], lastKey: null, lastTime: 0 },
        selectedIds: get().selectedIds.filter((id) => prev.layers.some((l) => l.id === id)),
        selectedKeyframe: null,
        currentTime: Math.min(get().currentTime, snapToFrame(prev.duration, prev.fps, prev.duration)),
      });
    },
    redo: () => {
      const { history, doc } = get();
      if (history.future.length === 0) return;
      const [next, ...rest] = history.future;
      set({
        doc: next,
        dirty: true,
        history: { past: [...history.past, doc], future: rest, lastKey: null, lastTime: 0 },
        selectedIds: get().selectedIds.filter((id) => next.layers.some((l) => l.id === id)),
        selectedKeyframe: null,
      });
    },

    // ---- document ------------------------------------------------------------
    newDocument: (width, height, background) => {
      set({
        doc: createDocument(width, height, background),
        selectedIds: [],
        currentTime: 0,
        isPlaying: false,
        tool: 'select',
        history: { past: [], future: [], lastKey: null, lastTime: 0 },
        editingTextId: null,
        contextMenu: null,
        selectedKeyframe: null,
        pathEdit: null,
        dirty: false,
        fitRequest: get().fitRequest + 1,
      });
    },
    loadDocument: (doc) => {
      set({
        doc,
        selectedIds: [],
        currentTime: 0,
        isPlaying: false,
        tool: 'select',
        history: { past: [], future: [], lastKey: null, lastTime: 0 },
        editingTextId: null,
        contextMenu: null,
        selectedKeyframe: null,
        pathEdit: null,
        dirty: false,
        fitRequest: get().fitRequest + 1,
      });
    },
    setDocSize: (width, height) => {
      mutate((d) => ({ ...d, width, height }));
      set({ fitRequest: get().fitRequest + 1 });
    },
    setBackground: (patch, historyKey = 'background') => mutate((d) => ({ ...d, background: { ...d.background, ...patch } }), historyKey),
    setDuration: (seconds) => {
      const duration = Math.round(Math.min(MAX_DURATION, Math.max(MIN_DURATION, seconds)) * 100) / 100;
      mutate((d) => {
        const old = d.duration;
        return {
          ...d,
          duration,
          layers: d.layers.map((l) => {
            // Layers spanning to the end keep spanning to the (new) end.
            let endTime = Math.abs(l.endTime - old) < 1e-6 ? duration : Math.min(l.endTime, duration);
            let startTime = Math.min(l.startTime, duration);
            if (endTime - startTime < 0.05) {
              startTime = Math.max(0, endTime - Math.min(0.5, duration));
              endTime = Math.max(endTime, startTime + 0.05);
            }
            return { ...l, startTime, endTime };
          }),
        };
      }, 'duration');
      const d = get().doc;
      set({ currentTime: snapToFrame(get().currentTime, d.fps, d.duration) });
    },
    setFps: (fps) => {
      mutate((d) => ({ ...d, fps }), 'fps');
      const d = get().doc;
      set({ currentTime: snapToFrame(get().currentTime, d.fps, d.duration) });
    },
    setLoop: (loop) => mutate((d) => ({ ...d, loop }), false),
    markSaved: () => set({ dirty: false }),

    // ---- layers --------------------------------------------------------------
    addLayer: (layer, select = true) => {
      mutate((d) => ({ ...d, layers: [...d.layers, layer] }));
      if (select) set({ selectedIds: [layer.id] });
    },
    addLayers: (layers, groupName) => {
      if (layers.length === 0) return;
      mutate((d) => {
        const next = { ...d, layers: [...d.layers, ...layers.map((l) => ({ ...l, groupId: null }))] };
        return groupName && layers.length > 1 ? groupLayers(next, layers.map((l) => l.id), groupName).doc : next;
      });
      set({ selectedIds: layers.map((l) => l.id) });
    },
    updateLayer: (id, patch, historyKey) => {
      const t = get().currentTime;
      mutate((d) => mapLayers(d, (l) => (l.id === id ? patchLayer(l, patch, t, d.fps) : l)), historyKey === undefined ? `layer:${id}:${Object.keys(patch).join(',')}` : historyKey);
    },
    updateLayers: (patches, historyKey) => {
      const t = get().currentTime;
      mutate((d) => mapLayers(d, (l) => (patches[l.id] ? patchLayer(l, patches[l.id], t, d.fps) : l)), historyKey === undefined ? undefined : historyKey);
    },
    replaceLayer: (id, layer, historyKey) => {
      mutate((d) => mapLayers(d, (l) => (l.id === id ? layer : l)), historyKey === undefined ? `replace:${id}` : historyKey);
    },
    updateAnimation: (id, patch, historyKey) => {
      mutate(
        (d) => mapLayers(d, (l) => (l.id === id ? { ...l, animation: { ...l.animation, ...patch } } : l)),
        historyKey ?? `anim:${id}:${Object.keys(patch).join(',')}`,
      );
    },
    removeLayers: (ids) => {
      if (ids.length === 0) return;
      const removable = new Set(ids);
      mutate((d) =>
        normalizeGroups({
          ...d,
          // Layers masked by a deleted layer become unmasked; emptied groups go away.
          layers: d.layers.filter((l) => !removable.has(l.id)).map((l) => (l.maskId && removable.has(l.maskId) ? { ...l, maskId: null } : l)),
        }),
      );
      set((s) => ({
        selectedIds: s.selectedIds.filter((id) => !removable.has(id)),
        editingTextId: s.editingTextId && removable.has(s.editingTextId) ? null : s.editingTextId,
        selectedKeyframe: s.selectedKeyframe && removable.has(s.selectedKeyframe.layerId) ? null : s.selectedKeyframe,
        pathEdit: s.pathEdit && removable.has(s.pathEdit.layerId) ? null : s.pathEdit,
      }));
    },
    duplicateLayers: (ids) => {
      const { doc } = get();
      const order = doc.layers.filter((l) => ids.includes(l.id));
      if (order.length === 0) return;
      let working = doc;
      const clones: Layer[] = [];
      for (const l of order) {
        const c = cloneLayer(l, working);
        clones.push(c);
        working = { ...working, layers: [...working.layers, c] };
      }
      remapMasks(order, clones);
      // A whole group duplicates into a new group; loose members stay in theirs.
      const newGroups = remapGroups(doc, order, clones, doc.groups, true);
      mutate((d) => {
        // Insert each clone right above the topmost original.
        const topIdx = Math.max(...order.map((l) => d.layers.findIndex((x) => x.id === l.id)));
        const layers = d.layers.slice();
        layers.splice(topIdx + 1, 0, ...clones);
        return normalizeGroups({ ...d, layers, groups: [...d.groups, ...newGroups] });
      });
      set({ selectedIds: clones.map((c) => c.id) });
    },
    moveLayerTo: (id, index) => {
      const from = indexOf(id);
      if (from < 0 || from === index) return;
      get().placeLayers([id], index > from ? index + 1 : index);
    },
    placeLayers: (ids, insertAt, groupId) => {
      const { doc } = get();
      const next = placeLayers(doc, ids, insertAt, groupId);
      const same = next.layers.every((l, i) => l === doc.layers[i]) && next.groups === doc.groups;
      if (!same) mutate(() => next);
    },
    restack: (id, op, selection) => {
      const { doc, selectedIds } = get();
      const next = restack(doc, id, op, selection ?? selectedIds);
      if (next !== doc) mutate(() => next);
    },
    bringToFront: (id) => get().restack(id, 'front'),
    bringForward: (id) => get().restack(id, 'forward'),
    sendBackward: (id) => get().restack(id, 'backward'),
    sendToBack: (id) => get().restack(id, 'back'),
    align: (kind) => {
      const { doc, selectedIds, currentTime } = get();
      // Work with what's on screen at the playhead (keyframes + scale applied).
      const at = (l: Layer) => ({ layer: l, box: layerBoxAt(l, currentTime), pos: resolveLayer(l, currentTime) });
      const targets = doc.layers.filter((l) => selectedIds.includes(l.id) && !l.locked).map(at);
      if (targets.length === 0) return;
      const selected = doc.layers.filter((l) => selectedIds.includes(l.id)).map((l) => layerBoxAt(l, currentTime));
      // One layer aligns to the canvas. Several align to the largest selected layer
      // (the "key object"), so e.g. text centres inside a circle without moving it.
      const key = selected.length > 1 ? largestLayer(selected) : null;
      const ref: Rect = key ? layerAABB(key) : { x: 0, y: 0, width: doc.width, height: doc.height };
      const patches: Record<string, Partial<Layer>> = {};
      for (const { layer: l, box, pos } of targets) {
        if (key && l.id === key.id) continue;
        const b = layerAABB(box);
        let dx = 0;
        let dy = 0;
        if (kind === 'left') dx = ref.x - b.x;
        if (kind === 'centerH') dx = ref.x + ref.width / 2 - (b.x + b.width / 2);
        if (kind === 'right') dx = ref.x + ref.width - (b.x + b.width);
        if (kind === 'top') dy = ref.y - b.y;
        if (kind === 'middleV') dy = ref.y + ref.height / 2 - (b.y + b.height / 2);
        if (kind === 'bottom') dy = ref.y + ref.height - (b.y + b.height);
        patches[l.id] = { x: round2(pos.x + dx), y: round2(pos.y + dy) };
      }
      get().updateLayers(patches);
    },
    nudge: (dx, dy) => {
      const { doc, selectedIds, currentTime } = get();
      const patches: Record<string, Partial<Layer>> = {};
      for (const l of doc.layers) {
        if (!selectedIds.includes(l.id) || l.locked) continue;
        const p = resolveLayer(l, currentTime);
        patches[l.id] = { x: round2(p.x + dx), y: round2(p.y + dy) };
      }
      if (Object.keys(patches).length) get().updateLayers(patches, `nudge:${selectedIds.join(',')}`);
    },

    // ---- groups -------------------------------------------------------------------
    groupSelection: () => {
      const { doc, selectedIds } = get();
      if (selectedIds.length === 0) return;
      // Grouping exactly one existing group again would change nothing.
      const whole = fullySelectedGroups(doc, selectedIds);
      if (whole.length === 1 && expandToGroups(doc, selectedIds).length === selectedIds.length && doc.layers.filter((l) => selectedIds.includes(l.id)).every((l) => l.groupId === whole[0].id)) return;
      const { doc: next, groupId } = groupLayers(doc, selectedIds);
      if (!groupId) return;
      mutate(() => next);
      set({ selectedIds: next.layers.filter((l) => l.groupId === groupId).map((l) => l.id) });
    },
    ungroupSelection: () => {
      const { doc, selectedIds } = get();
      const ids = [...new Set(doc.layers.filter((l) => selectedIds.includes(l.id) && l.groupId).map((l) => l.groupId!))];
      get().ungroupGroups(ids);
    },
    ungroupGroups: (groupIds) => {
      if (groupIds.length === 0) return;
      mutate((d) => ungroup(d, groupIds));
    },
    updateGroup: (id, patch, historyKey) => {
      mutate((d) => ({ ...d, groups: d.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)) }), historyKey === undefined ? `group:${id}:${Object.keys(patch).join(',')}` : historyKey);
    },
    selectGroup: (id, additive = false) => {
      const { doc, selectedIds } = get();
      const members = doc.layers.filter((l) => l.groupId === id).map((l) => l.id);
      if (!additive) {
        get().select(members);
        return;
      }
      const all = members.every((m) => selectedIds.includes(m));
      get().select(all ? selectedIds.filter((x) => !members.includes(x)) : [...new Set([...selectedIds, ...members])]);
    },

    // ---- keyframes --------------------------------------------------------------
    addKeyframe: (layerId, prop, t, value) => {
      const { doc, currentTime } = get();
      const layer = doc.layers.find((l) => l.id === layerId);
      if (!layer || !isKeyProp(layer, prop)) return null;
      const at = t ?? currentTime;
      const v = value ?? (resolveLayer(layer, at) as unknown as Record<string, number | string>)[prop];
      const track = upsertKeyframe(layer.keyframes[prop], at - layer.startTime, v, doc.fps);
      mutate((d) => mapLayers(d, (l) => (l.id === layerId ? { ...l, keyframes: { ...l.keyframes, [prop]: track } } : l)));
      const kf = track.find((k) => Math.abs(k.time - round4(at - layer.startTime)) < 0.5 / doc.fps) ?? track[0];
      set({ selectedKeyframe: { layerId, prop, id: kf.id } });
      return kf.id;
    },
    updateKeyframe: (layerId, prop, id, patch, historyKey) => {
      mutate(
        (d) =>
          mapLayers(d, (l) => {
            const track = l.id === layerId ? l.keyframes[prop] : undefined;
            if (!track) return l;
            const next = track.map((k) => (k.id === id ? { ...k, ...patch, time: patch.time !== undefined ? round4(patch.time) : k.time } : k));
            return { ...l, keyframes: { ...l.keyframes, [prop]: sortTrack(next) } };
          }),
        historyKey === undefined ? `kf:${id}:${Object.keys(patch).join(',')}` : historyKey,
      );
    },
    removeKeyframe: (layerId, prop, id) => {
      const { currentTime } = get();
      mutate((d) =>
        mapLayers(d, (l) => {
          if (l.id !== layerId || !l.keyframes[prop]) return l;
          const rest = l.keyframes[prop]!.filter((k) => k.id !== id);
          if (rest.length) return { ...l, keyframes: { ...l.keyframes, [prop]: rest } };
          // Last keyframe gone: keep the value it had so nothing jumps.
          const value = (resolveLayer(l, currentTime) as unknown as Record<string, unknown>)[prop];
          const keyframes = { ...l.keyframes };
          delete keyframes[prop];
          return { ...l, [prop]: value, keyframes } as Layer;
        }),
      );
      set((s) => ({ selectedKeyframe: s.selectedKeyframe?.id === id ? null : s.selectedKeyframe }));
    },
    clearTrack: (layerId, prop) => {
      const { currentTime } = get();
      mutate((d) =>
        mapLayers(d, (l) => {
          if (l.id !== layerId || !hasTrack(l, prop)) return l;
          const value = (resolveLayer(l, currentTime) as unknown as Record<string, unknown>)[prop];
          const keyframes = { ...l.keyframes };
          delete keyframes[prop];
          return { ...l, [prop]: value, keyframes } as Layer;
        }),
      );
      set((s) => ({ selectedKeyframe: s.selectedKeyframe?.layerId === layerId && s.selectedKeyframe.prop === prop ? null : s.selectedKeyframe }));
    },
    selectKeyframe: (ref) => set({ selectedKeyframe: ref }),
    commitDoc: (next, select) => {
      get().pushHistory();
      const doc = normalizeGroups(next);
      const ids = new Set(doc.layers.map((l) => l.id));
      set((s) => ({ doc, dirty: true, selectedIds: (select ?? s.selectedIds).filter((id) => ids.has(id)), selectedKeyframe: null, currentTime: Math.min(s.currentTime, doc.duration) }));
    },
    setPathPoint: (layerId, local, x, y, historyKey) => {
      mutate(
        (d) =>
          mapLayers(d, (l) =>
            l.id === layerId
              ? { ...l, keyframes: { ...l.keyframes, x: upsertKeyframe(l.keyframes.x, local, round2(x), d.fps), y: upsertKeyframe(l.keyframes.y, local, round2(y), d.fps) } }
              : l,
          ),
        historyKey === undefined ? `path:${layerId}:${local}` : historyKey,
      );
    },

    // ---- selection & tools -----------------------------------------------------
    select: (ids) =>
      set((s) => ({
        selectedIds: ids,
        contextMenu: null,
        selectedKeyframe: s.selectedKeyframe && ids.includes(s.selectedKeyframe.layerId) ? s.selectedKeyframe : null,
        // Selecting anything else ends point editing.
        pathEdit: s.pathEdit && ids.length === 1 && ids[0] === s.pathEdit.layerId ? s.pathEdit : null,
      })),
    toggleSelect: (id) =>
      set((s) => ({ selectedIds: s.selectedIds.includes(id) ? s.selectedIds.filter((x) => x !== id) : [...s.selectedIds, id] })),
    selectAll: () => set((s) => ({ selectedIds: s.doc.layers.filter((l) => l.visible && !l.locked).map((l) => l.id) })),
    setTool: (tool, shapeKind) => set((s) => ({ tool, shapeKind: shapeKind ?? s.shapeKind, editingTextId: null, pathEdit: tool === 'select' ? s.pathEdit : null })),
    startPathEdit: (id) => {
      const layer = get().doc.layers.find((l) => l.id === id);
      if (!layer || layer.type !== 'shape' || layer.shape !== 'path' || !layer.pathData || layer.locked) return false;
      set({ tool: 'select', selectedIds: [id], editingTextId: null, contextMenu: null, isPlaying: false, pathEdit: { layerId: id, mode: 'direct', selected: [] } });
      return true;
    },
    stopPathEdit: () => set({ pathEdit: null }),
    setPathEditMode: (mode) => set((s) => (s.pathEdit ? { pathEdit: { ...s.pathEdit, mode } } : {})),
    selectPathNodes: (indices) => set((s) => (s.pathEdit ? { pathEdit: { ...s.pathEdit, selected: [...new Set(indices)].sort((a, b) => a - b) } } : {})),
    setPen: (patch) => set((s) => ({ pen: { ...s.pen, ...patch } })),
    setEditingText: (id) => set({ editingTextId: id }),

    // ---- view ----------------------------------------------------------------
    setZoom: (zoom) => set({ zoom: clampZoom(zoom) }),
    requestFit: () => set((s) => ({ fitRequest: s.fitRequest + 1 })),

    // ---- playback ------------------------------------------------------------
    setTime: (t) => {
      const { doc } = get();
      set({ currentTime: snapToFrame(t, doc.fps, doc.duration) });
    },
    play: () => {
      const { doc, currentTime } = get();
      // Restart from the beginning if parked on the last frame.
      const last = (frameCount(doc.duration, doc.fps) - 1) / doc.fps;
      set({ isPlaying: true, currentTime: currentTime >= last - 1e-6 ? 0 : currentTime, editingTextId: null });
    },
    pause: () => set({ isPlaying: false }),
    togglePlay: () => (get().isPlaying ? get().pause() : get().play()),
    stop: () => set({ isPlaying: false, currentTime: 0 }),

    // ---- ui ------------------------------------------------------------------
    openDialog: (dialog) => set({ dialog, contextMenu: null, isPlaying: dialog === 'export' ? false : get().isPlaying }),
    closeDialog: () => set({ dialog: null }),
    openContextMenu: (contextMenu) => set({ contextMenu }),
    closeContextMenu: () => set({ contextMenu: null }),
    toast: (message, kind = 'info') => {
      const id = toastSeq++;
      set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, message }] }));
      setTimeout(() => get().dismissToast(id), kind === 'error' ? 6000 : 3000);
    },
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    toggleSection: (id, visible) => {
      const sections = { ...get().sections, [id]: visible ?? !get().sections[id] };
      set({ sections });
      try {
        localStorage.setItem(SECTIONS_KEY, JSON.stringify(sections));
      } catch {
        // Private mode / storage full: the choice just isn't remembered.
      }
    },
  };
});

function largestLayer<T extends Layer>(layers: T[]): T {
  return layers.reduce((best, l) => {
    const a = layerAABB(l);
    const b = layerAABB(best);
    return a.width * a.height > b.width * b.height ? l : best;
  });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Convenience selector for the selected layers in z-order. */
export function selectedLayers(s: Pick<EditorState, 'doc' | 'selectedIds'>): Layer[] {
  return s.doc.layers.filter((l) => s.selectedIds.includes(l.id));
}
