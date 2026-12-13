/**
 * Layer groups: a flat, one-level grouping stored as `Layer.groupId` plus a
 * `GifDocument.groups` list for names / folding. The invariant every function
 * here keeps is that a group's members sit next to each other in z-order, so a
 * group behaves like one block in the stack.
 */
import type { GifDocument, Layer, LayerGroup } from '../types/document';
import { newId } from './factory';

export type StackOp = 'forward' | 'backward' | 'front' | 'back';

/**
 * Makes every group contiguous (members gather at the position of their top-most
 * member, keeping their order), clears dangling `groupId`s and drops empty groups.
 */
export function normalizeGroups(doc: GifDocument): GifDocument {
  const known = new Set(doc.groups.map((g) => g.id));
  const layers = doc.layers.map((l) => (l.groupId && !known.has(l.groupId) ? { ...l, groupId: null } : l));
  const members = new Map<string, Layer[]>();
  for (const l of layers) if (l.groupId) members.set(l.groupId, [...(members.get(l.groupId) ?? []), l]);

  // Walk top → bottom; the first member met pulls in the whole group.
  const out: Layer[] = [];
  const emitted = new Set<string>();
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (!l.groupId) {
      out.push(l);
      continue;
    }
    if (emitted.has(l.groupId)) continue;
    emitted.add(l.groupId);
    out.push(...members.get(l.groupId)!.slice().reverse());
  }
  out.reverse();
  const groups = doc.groups.filter((g) => members.has(g.id));
  const changed = groups.length !== doc.groups.length || out.some((l, i) => l !== doc.layers[i]);
  return changed ? { ...doc, layers: out, groups } : doc;
}

export function groupMembers(doc: Pick<GifDocument, 'layers'>, groupId: string): Layer[] {
  return doc.layers.filter((l) => l.groupId === groupId);
}

/** Groups whose members are all in `ids`. */
export function fullySelectedGroups(doc: GifDocument, ids: readonly string[]): LayerGroup[] {
  const sel = new Set(ids);
  return doc.groups.filter((g) => {
    const m = groupMembers(doc, g.id);
    return m.length > 0 && m.every((l) => sel.has(l.id));
  });
}

/** `ids` plus every member of any group one of them belongs to (canvas clicks pick whole groups). */
export function expandToGroups(doc: GifDocument, ids: readonly string[]): string[] {
  const groupIds = new Set(doc.layers.filter((l) => ids.includes(l.id) && l.groupId).map((l) => l.groupId!));
  if (groupIds.size === 0) return [...ids];
  const out = new Set(ids);
  for (const l of doc.layers) if (l.groupId && groupIds.has(l.groupId)) out.add(l.id);
  // Keep z-order for a stable selection.
  return doc.layers.filter((l) => out.has(l.id)).map((l) => l.id);
}

/** The group that exactly matches a selection (all of its members, nothing else). */
export function selectionGroup(doc: GifDocument, ids: readonly string[]): LayerGroup | null {
  if (ids.length === 0) return null;
  const first = doc.layers.find((l) => l.id === ids[0]);
  if (!first?.groupId) return null;
  const members = groupMembers(doc, first.groupId);
  if (members.length !== ids.length || !members.every((l) => ids.includes(l.id))) return null;
  return doc.groups.find((g) => g.id === first.groupId) ?? null;
}

function nextGroupName(doc: GifDocument, base = 'Group'): string {
  let max = 0;
  const re = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (\\d+)$`);
  for (const g of doc.groups) {
    const m = re.exec(g.name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${base} ${max + 1}`;
}

/**
 * Puts the given layers in a new group. Layers already in a group move to the new
 * one (groups don't nest). The block lands where the top-most chosen layer was.
 */
export function groupLayers(doc: GifDocument, ids: readonly string[], name?: string): { doc: GifDocument; groupId: string | null } {
  const chosen = new Set(ids);
  const picked = doc.layers.filter((l) => chosen.has(l.id));
  if (picked.length === 0) return { doc, groupId: null };
  const groupId = newId();
  const group: LayerGroup = { id: groupId, name: name ?? nextGroupName(doc), collapsed: false };
  const top = Math.max(...picked.map((l) => doc.layers.indexOf(l)));
  const rest = doc.layers.filter((l) => !chosen.has(l.id));
  const insertAt = rest.findIndex((l) => doc.layers.indexOf(l) > top);
  const block = picked.map((l) => ({ ...l, groupId }));
  const layers = insertAt < 0 ? [...rest, ...block] : [...rest.slice(0, insertAt), ...block, ...rest.slice(insertAt)];
  return { doc: normalizeGroups({ ...doc, layers, groups: [...doc.groups, group] }), groupId };
}

/** Dissolves groups; their layers stay exactly where they are. */
export function ungroup(doc: GifDocument, groupIds: readonly string[]): GifDocument {
  const drop = new Set(groupIds);
  if (drop.size === 0) return doc;
  return {
    ...doc,
    groups: doc.groups.filter((g) => !drop.has(g.id)),
    layers: doc.layers.map((l) => (l.groupId && drop.has(l.groupId) ? { ...l, groupId: null } : l)),
  };
}

/**
 * Moves `ids` (kept in their relative order) so they're inserted at `insertAt`,
 * an index into the current list (before removing them) — like a drop position in
 * the Layers panel. `groupId` (when given) becomes their group.
 */
export function placeLayers(doc: GifDocument, ids: readonly string[], insertAt: number, groupId?: string | null): GifDocument {
  const moving = new Set(ids);
  const block = doc.layers.filter((l) => moving.has(l.id)).map((l) => (groupId === undefined ? l : { ...l, groupId }));
  if (block.length === 0) return doc;
  const before = doc.layers.slice(0, Math.max(0, insertAt)).filter((l) => !moving.has(l.id));
  const after = doc.layers.slice(Math.max(0, insertAt)).filter((l) => !moving.has(l.id));
  return normalizeGroups({ ...doc, layers: [...before, ...block, ...after] });
}

type Unit = { ids: string[]; groupId: string | null };

/** The stack as blocks: each group is one unit, every ungrouped layer is its own. */
function stackUnits(layers: Layer[]): Unit[] {
  const units: Unit[] = [];
  for (const l of layers) {
    const last = units[units.length - 1];
    if (l.groupId && last?.groupId === l.groupId) last.ids.push(l.id);
    else units.push({ ids: [l.id], groupId: l.groupId });
  }
  return units;
}

function moveItem<T>(list: T[], from: number, op: StackOp): T[] {
  const to = op === 'front' ? list.length - 1 : op === 'back' ? 0 : op === 'forward' ? Math.min(list.length - 1, from + 1) : Math.max(0, from - 1);
  if (to === from) return list;
  const out = list.slice();
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

/**
 * Restacks a layer. A layer whose whole group is selected moves the group as a
 * block; a single grouped layer moves within its group; an ungrouped layer steps
 * over whole groups (never lands inside one).
 */
export function restack(doc: GifDocument, id: string, op: StackOp, selectedIds: readonly string[] = [id]): GifDocument {
  const layer = doc.layers.find((l) => l.id === id);
  if (!layer) return doc;
  const byId = new Map(doc.layers.map((l) => [l.id, l]));
  const units = stackUnits(doc.layers);
  const flatten = (us: Unit[]) => us.flatMap((u) => u.ids.map((i) => byId.get(i)!));

  if (layer.groupId) {
    const ui = units.findIndex((u) => u.groupId === layer.groupId);
    const members = units[ui].ids;
    const wholeGroup = members.every((m) => m === id || selectedIds.includes(m));
    if (wholeGroup) return withLayers(doc, flatten(moveItem(units, ui, op)));
    const next = units.slice();
    next[ui] = { ...units[ui], ids: moveItem(members, members.indexOf(id), op) };
    return withLayers(doc, flatten(next));
  }
  const ui = units.findIndex((u) => u.ids[0] === id && !u.groupId);
  return withLayers(doc, flatten(moveItem(units, ui, op)));
}

function withLayers(doc: GifDocument, layers: Layer[]): GifDocument {
  return layers.every((l, i) => l === doc.layers[i]) ? doc : { ...doc, layers };
}

/** Whether `restack` would change anything (for disabling menu items). */
export function canRestack(doc: GifDocument, id: string, op: StackOp, selectedIds?: readonly string[]): boolean {
  return restack(doc, id, op, selectedIds) !== doc;
}

/**
 * After cloning layers (duplicate / paste): groups that were copied whole get a
 * fresh copy of the group; clones of loose members keep (`keepPartial`) or drop
 * their original group. Mutates the clones, returns the new groups to add.
 */
export function remapGroups(doc: GifDocument, originals: Layer[], clones: Layer[], sourceGroups: LayerGroup[], keepPartial: boolean): LayerGroup[] {
  const added: LayerGroup[] = [];
  const mapping = new Map<string, string | null>();
  for (const g of sourceGroups) {
    const members = originals.filter((l) => l.groupId === g.id);
    if (members.length === 0) continue;
    const total = doc.layers.filter((l) => l.groupId === g.id).length;
    const whole = members.length >= total;
    if (whole) {
      const copy: LayerGroup = { id: newId(), name: uniqueGroupName(doc, added, `${g.name} copy`), collapsed: g.collapsed };
      added.push(copy);
      mapping.set(g.id, copy.id);
    } else {
      mapping.set(g.id, keepPartial && doc.groups.some((x) => x.id === g.id) ? g.id : null);
    }
  }
  originals.forEach((o, i) => {
    clones[i].groupId = o.groupId ? (mapping.get(o.groupId) ?? null) : null;
  });
  return added;
}

function uniqueGroupName(doc: GifDocument, extra: LayerGroup[], base: string): string {
  const names = new Set([...doc.groups, ...extra].map((g) => g.name));
  let name = base;
  let i = 2;
  while (names.has(name)) name = `${base} ${i++}`;
  return name;
}
