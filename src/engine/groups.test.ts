import { describe, expect, it } from 'vitest';
import { createDocument, createShapeLayer } from './factory';
import { canRestack, expandToGroups, groupLayers, normalizeGroups, placeLayers, remapGroups, restack, selectionGroup, ungroup } from './groups';
import type { GifDocument } from '../types/document';

function docWith(names: string[]): GifDocument {
  let doc = createDocument();
  for (const n of names) doc = { ...doc, layers: [...doc.layers, { ...createShapeLayer(doc, 'rect'), id: n, name: n }] };
  return doc;
}
const order = (d: GifDocument) => d.layers.map((l) => l.id).join('');
const gid = (d: GifDocument, id: string) => d.layers.find((l) => l.id === id)!.groupId;

describe('groupLayers', () => {
  it('gathers scattered layers into one block at the top-most one', () => {
    const { doc, groupId } = groupLayers(docWith(['a', 'b', 'c', 'd']), ['a', 'c']);
    expect(order(doc)).toBe('bacd');
    expect(gid(doc, 'a')).toBe(groupId);
    expect(gid(doc, 'c')).toBe(groupId);
    expect(gid(doc, 'b')).toBeNull();
    expect(doc.groups).toHaveLength(1);
    expect(doc.groups[0].name).toBe('Group 1');
  });

  it('regrouping members of another group moves them and drops the emptied group', () => {
    const first = groupLayers(docWith(['a', 'b', 'c']), ['a', 'b']).doc;
    const { doc, groupId } = groupLayers(first, ['a', 'b', 'c'], 'All');
    expect(doc.groups.map((g) => g.name)).toEqual(['All']);
    expect(doc.layers.every((l) => l.groupId === groupId)).toBe(true);
  });
});

describe('normalizeGroups', () => {
  it('makes groups contiguous and clears dangling ids', () => {
    let doc = docWith(['a', 'b', 'c']);
    doc = {
      ...doc,
      groups: [{ id: 'g', name: 'G', collapsed: false }],
      layers: doc.layers.map((l) => ({ ...l, groupId: l.id === 'b' ? null : l.id === 'a' ? 'g' : l.id === 'c' ? 'g' : null })),
    };
    expect(order(normalizeGroups(doc))).toBe('bac');
    const dangling = { ...doc, groups: [] };
    expect(normalizeGroups(dangling).layers.every((l) => l.groupId === null)).toBe(true);
  });
});

describe('ungroup', () => {
  it('keeps the layers in place', () => {
    const { doc, groupId } = groupLayers(docWith(['a', 'b', 'c']), ['a', 'b']);
    const out = ungroup(doc, [groupId!]);
    expect(order(out)).toBe(order(doc));
    expect(out.groups).toHaveLength(0);
    expect(out.layers.every((l) => l.groupId === null)).toBe(true);
  });
});

describe('restack', () => {
  // x, [a, b] (group), y
  const base = () => groupLayers(docWith(['x', 'a', 'b', 'y']), ['a', 'b']).doc;

  it('an ungrouped layer steps over a whole group', () => {
    expect(order(restack(base(), 'x', 'forward'))).toBe('abxy');
    expect(order(restack(base(), 'y', 'backward'))).toBe('xyab');
  });

  it('a single member moves inside its group only', () => {
    expect(order(restack(base(), 'a', 'forward'))).toBe('xbay');
    const atTop = restack(base(), 'b', 'forward');
    expect(order(atTop)).toBe('xaby');
    expect(canRestack(base(), 'b', 'forward')).toBe(false);
  });

  it('a fully selected group moves as a block', () => {
    expect(order(restack(base(), 'a', 'front', ['a', 'b']))).toBe('xyab');
    expect(order(restack(base(), 'b', 'back', ['a', 'b']))).toBe('abxy');
  });
});

describe('placeLayers', () => {
  it('drops a layer into a group and back out', () => {
    const doc = groupLayers(docWith(['x', 'a', 'b']), ['a', 'b']).doc;
    const g = gid(doc, 'a');
    const inside = placeLayers(doc, ['x'], 2, g); // between a and b
    expect(order(inside)).toBe('axb');
    expect(gid(inside, 'x')).toBe(g);
    const out = placeLayers(inside, ['x'], 3, null);
    expect(order(out)).toBe('abx');
    expect(gid(out, 'x')).toBeNull();
  });
});

describe('selection helpers', () => {
  it('expands to whole groups and recognises an exact group selection', () => {
    const { doc, groupId } = groupLayers(docWith(['x', 'a', 'b']), ['a', 'b']);
    expect(expandToGroups(doc, ['a'])).toEqual(['a', 'b']);
    expect(expandToGroups(doc, ['x'])).toEqual(['x']);
    expect(selectionGroup(doc, ['a', 'b'])?.id).toBe(groupId);
    expect(selectionGroup(doc, ['a'])).toBeNull();
  });

  it('remapGroups gives a whole copied group its own new group', () => {
    const { doc, groupId } = groupLayers(docWith(['a', 'b', 'c']), ['a', 'b']);
    const originals = doc.layers.filter((l) => l.groupId === groupId);
    const clones = originals.map((l) => ({ ...l, id: `${l.id}2` }));
    const added = remapGroups(doc, originals, clones, doc.groups, true);
    expect(added).toHaveLength(1);
    expect(added[0].name).toBe('Group 1 copy');
    expect(clones.every((c) => c.groupId === added[0].id)).toBe(true);

    const partial = [{ ...originals[0], id: 'a3' }];
    expect(remapGroups(doc, [originals[0]], partial, doc.groups, true)).toHaveLength(0);
    expect(partial[0].groupId).toBe(groupId);
    remapGroups(doc, [originals[0]], partial, doc.groups, false);
    expect(partial[0].groupId).toBeNull();
  });
});
