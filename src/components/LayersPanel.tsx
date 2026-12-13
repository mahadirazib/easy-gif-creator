import { useState, type DragEvent } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, Copy, Eye, EyeOff, Folder, FolderOpen, Group, Image as ImageIcon, Lock, Trash2, Type, Ungroup, Unlock } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import type { Layer, LayerGroup } from '../types/document';
import { canRestack } from '../engine/groups';
import { SHAPE_ICONS } from './Toolbar';
import { cx } from './ui';

function LayerIcon({ layer }: { layer: Layer }) {
  if (layer.type === 'text') return <Type size={14} />;
  if (layer.type === 'image') return <ImageIcon size={14} />;
  return <>{SHAPE_ICONS[layer.shape]}</>;
}

/** A row of the panel, top-most first. Group headers sit above their (contiguous) members. */
type Row = { kind: 'group'; group: LayerGroup; members: Layer[]; lo: number; hi: number } | { kind: 'layer'; layer: Layer; index: number; group: LayerGroup | null };

/** What's being dragged: a layer or a whole group. */
type Dragged = { kind: 'layer'; id: string } | { kind: 'group'; id: string };

/** A drop position: `insertAt` counts in the current layer list (before removing what's dragged). */
type Drop = { insertAt: number; groupId: string | null; rowKey: string; edge: 'top' | 'bottom' };

function buildRows(layers: Layer[], groups: LayerGroup[]): Row[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    const g = l.groupId ? byId.get(l.groupId) : undefined;
    if (g && !seen.has(g.id)) {
      seen.add(g.id);
      const idx = layers.flatMap((x, j) => (x.groupId === g.id ? [j] : []));
      rows.push({ kind: 'group', group: g, members: idx.map((j) => layers[j]), lo: Math.min(...idx), hi: Math.max(...idx) });
    }
    if (g?.collapsed) continue;
    rows.push({ kind: 'layer', layer: l, index: i, group: g ?? null });
  }
  return rows;
}

export function LayersPanel() {
  const doc = useEditor((s) => s.doc);
  const layers = doc.layers;
  const selectedIds = useEditor((s) => s.selectedIds);
  const { select, toggleSelect, selectGroup, updateLayer, updateLayers, updateGroup, duplicateLayers, removeLayers, placeLayers, restack, openContextMenu, groupSelection, ungroupGroups } =
    useEditor.getState();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);

  const byId = new Map(layers.map((l) => [l.id, l]));
  const masks = new Set(layers.filter((l) => l.maskId && l.maskId !== l.id && byId.has(l.maskId)).map((l) => l.maskId!));
  const rows = buildRows(layers, doc.groups);
  const groupedSelection = layers.some((l) => selectedIds.includes(l.id) && l.groupId);

  const endDrag = () => {
    setDragged(null);
    setDrop(null);
  };

  /** Where dropping on the given row (upper / lower half) would put the dragged item. */
  const dropFor = (row: Row, upper: boolean): Drop | null => {
    if (!dragged) return null;
    const edge = upper ? 'top' : 'bottom';
    if (row.kind === 'group') {
      if (dragged.kind === 'group' && dragged.id === row.group.id) return null;
      // Above a header: above the whole group. Below it: top of the group (or under it when folded).
      if (upper || dragged.kind === 'group') return { insertAt: upper ? row.hi + 1 : row.lo, groupId: null, rowKey: row.group.id, edge };
      return row.group.collapsed ? { insertAt: row.lo, groupId: null, rowKey: row.group.id, edge } : { insertAt: row.hi + 1, groupId: row.group.id, rowKey: row.group.id, edge };
    }
    const { layer, index, group } = row;
    if (dragged.kind === 'group') {
      if (group?.id === dragged.id) return null;
      // A group can't go inside another group: snap to that group's outer edge.
      if (group) {
        const header = rows.find((r) => r.kind === 'group' && r.group.id === group.id) as Extract<Row, { kind: 'group' }>;
        return { insertAt: upper ? header.hi + 1 : header.lo, groupId: null, rowKey: layer.id, edge };
      }
    }
    return { insertAt: upper ? index + 1 : index, groupId: group?.id ?? null, rowKey: layer.id, edge };
  };

  const onDragOver = (e: DragEvent<HTMLLIElement>, row: Row) => {
    if (!dragged) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const next = dropFor(row, e.clientY < rect.top + rect.height / 2);
    if (!next) {
      setDrop(null);
      return;
    }
    e.preventDefault();
    if (!drop || drop.rowKey !== next.rowKey || drop.edge !== next.edge || drop.insertAt !== next.insertAt) setDrop(next);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    if (dragged && drop) {
      if (dragged.kind === 'layer') placeLayers([dragged.id], drop.insertAt, drop.groupId);
      else
        placeLayers(
          layers.filter((l) => l.groupId === dragged.id).map((l) => l.id),
          drop.insertAt,
        );
    }
    endDrag();
  };

  const indicator = (key: string) =>
    drop && drop.rowKey === key && dragged ? <div className={cx('absolute right-1 left-1 h-0.5 bg-accent', drop.edge === 'top' ? '-top-px' : '-bottom-px')} /> : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="layers-panel">
      <div className="flex items-center justify-between border-b border-edge px-3 py-1.5">
        <h3 className="text-[11px] font-semibold tracking-wider text-gray-400 uppercase">Layers</h3>
        <div className="flex items-center gap-0.5">
          <IconBtn label="Group selected layers (Ctrl+G)" testId="layers-group" onClick={groupSelection} disabled={selectedIds.length === 0}>
            <Group size={13} />
          </IconBtn>
          <IconBtn
            label="Ungroup (Ctrl+Shift+G)"
            testId="layers-ungroup"
            onClick={() => ungroupGroups([...new Set(layers.filter((l) => selectedIds.includes(l.id) && l.groupId).map((l) => l.groupId!))])}
            disabled={!groupedSelection}
          >
            <Ungroup size={13} />
          </IconBtn>
          <span className="ml-1 text-[11px] text-gray-500">{layers.length}</span>
        </div>
      </div>
      <ul className="scroll-thin min-h-0 flex-1 overflow-y-auto py-1" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(null)}>
        {rows.length === 0 && <li className="px-3 py-6 text-center text-[12px] text-gray-500">No layers yet. Add text, shapes or images from the left toolbar.</li>}
        {rows.map((row) => {
          if (row.kind === 'group') {
            const { group, members } = row;
            const allSelected = members.every((m) => selectedIds.includes(m.id));
            const someSelected = !allSelected && members.some((m) => selectedIds.includes(m.id));
            const allVisible = members.every((m) => m.visible);
            const allLocked = members.every((m) => m.locked);
            const ids = members.map((m) => m.id);
            const unitIdx = ids[ids.length - 1];
            return (
              <li
                key={`g:${group.id}`}
                data-testid="group-item"
                data-group-id={group.id}
                data-group-name={group.name}
                data-selected={allSelected ? 'true' : someSelected ? 'partial' : 'false'}
                draggable={renaming !== group.id}
                onDragStart={(e) => {
                  setDragged({ kind: 'group', id: group.id });
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', group.id);
                }}
                onDragOver={(e) => onDragOver(e, row)}
                onDrop={onDrop}
                onDragEnd={endDrag}
                onClick={(e) => selectGroup(group.id, e.shiftKey || e.ctrlKey || e.metaKey)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (!allSelected) selectGroup(group.id);
                  openContextMenu({ x: e.clientX, y: e.clientY, layerId: unitIdx });
                }}
                className={cx(
                  'group relative mx-1 flex h-9 cursor-pointer items-center gap-1.5 rounded px-2 text-[12px]',
                  allSelected ? 'bg-accent/25 text-white' : someSelected ? 'bg-accent/10 text-gray-200' : 'text-gray-300 hover:bg-panel-3',
                  !allVisible && 'opacity-60',
                  dragged?.kind === 'group' && dragged.id === group.id && 'opacity-40',
                )}
              >
                {indicator(group.id)}
                <button
                  type="button"
                  className="text-gray-400 hover:text-white"
                  aria-label={group.collapsed ? 'Expand group' : 'Collapse group'}
                  aria-expanded={!group.collapsed}
                  data-testid="group-collapse"
                  onClick={(e) => {
                    e.stopPropagation();
                    updateGroup(group.id, { collapsed: !group.collapsed }, false);
                  }}
                >
                  {group.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                </button>
                <button
                  type="button"
                  className="text-gray-400 hover:text-white"
                  aria-label={allVisible ? 'Hide group' : 'Show group'}
                  data-testid="group-visibility"
                  onClick={(e) => {
                    e.stopPropagation();
                    updateLayers(Object.fromEntries(ids.map((id) => [id, { visible: !allVisible }])));
                  }}
                >
                  {allVisible ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
                <span className="text-amber-300/80">{group.collapsed ? <Folder size={14} /> : <FolderOpen size={14} />}</span>
                {renaming === group.id ? (
                  <RenameInput
                    value={group.name}
                    testId="group-rename-input"
                    onDone={(v) => {
                      if (v && v !== group.name) updateGroup(group.id, { name: v });
                      setRenaming(null);
                    }}
                  />
                ) : (
                  <span className="flex-1 truncate font-medium" data-testid="group-name" onDoubleClick={() => setRenaming(group.id)} title="Double-click to rename">
                    {group.name}
                  </span>
                )}
                <span className="shrink-0 text-[10px] text-gray-500">{members.length}</span>
                <div className={cx('flex items-center gap-0.5', !allSelected && 'opacity-0 group-hover:opacity-100')}>
                  <IconBtn label="Move group up" testId="group-up" onClick={() => restack(unitIdx, 'forward', ids)} disabled={!canRestack(doc, unitIdx, 'forward', ids)}>
                    <ChevronUp size={13} />
                  </IconBtn>
                  <IconBtn label="Move group down" testId="group-down" onClick={() => restack(unitIdx, 'backward', ids)} disabled={!canRestack(doc, unitIdx, 'backward', ids)}>
                    <ChevronDown size={13} />
                  </IconBtn>
                  <IconBtn label="Ungroup" testId="group-ungroup" onClick={() => ungroupGroups([group.id])}>
                    <Ungroup size={12} />
                  </IconBtn>
                  <IconBtn label="Delete group and its layers" testId="group-delete" onClick={() => removeLayers(ids)}>
                    <Trash2 size={12} />
                  </IconBtn>
                </div>
                <button
                  type="button"
                  className={cx('hover:text-white', allLocked ? 'text-amber-400' : 'text-gray-500 opacity-0 group-hover:opacity-100')}
                  aria-label={allLocked ? 'Unlock group' : 'Lock group'}
                  data-testid="group-lock"
                  onClick={(e) => {
                    e.stopPropagation();
                    updateLayers(Object.fromEntries(ids.map((id) => [id, { locked: !allLocked }])));
                  }}
                >
                  {allLocked ? <Lock size={13} /> : <Unlock size={13} />}
                </button>
              </li>
            );
          }

          const { layer, group } = row;
          const selected = selectedIds.includes(layer.id);
          const sel = group ? [layer.id] : selectedIds;
          return (
            <li
              key={layer.id}
              data-testid="layer-item"
              data-layer-id={layer.id}
              data-layer-name={layer.name}
              data-group-id={group?.id ?? ''}
              draggable={renaming !== layer.id}
              onDragStart={(e) => {
                setDragged({ kind: 'layer', id: layer.id });
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', layer.id);
              }}
              onDragOver={(e) => onDragOver(e, row)}
              onDrop={onDrop}
              onDragEnd={endDrag}
              onClick={(e) => {
                if (e.shiftKey || e.ctrlKey || e.metaKey) toggleSelect(layer.id);
                else select([layer.id]);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                if (!selectedIds.includes(layer.id)) select([layer.id]);
                openContextMenu({ x: e.clientX, y: e.clientY, layerId: layer.id });
              }}
              className={cx(
                'group relative mx-1 flex h-9 cursor-pointer items-center gap-2 rounded px-2 text-[12px]',
                group && 'ml-5',
                selected ? 'bg-accent/25 text-white' : 'text-gray-300 hover:bg-panel-3',
                !layer.visible && 'opacity-50',
                dragged?.kind === 'layer' && dragged.id === layer.id && 'opacity-40',
              )}
            >
              {group && <span className="absolute top-0 bottom-0 -left-2.5 w-px bg-edge" aria-hidden />}
              {indicator(layer.id)}
              <button
                type="button"
                className="text-gray-400 hover:text-white"
                aria-label={layer.visible ? 'Hide layer' : 'Show layer'}
                data-testid="layer-visibility"
                onClick={(e) => {
                  e.stopPropagation();
                  updateLayer(layer.id, { visible: !layer.visible });
                }}
              >
                {layer.visible ? <Eye size={14} /> : <EyeOff size={14} />}
              </button>
              <span className="text-gray-400">
                <LayerIcon layer={layer} />
              </span>
              {renaming === layer.id ? (
                <RenameInput
                  value={layer.name}
                  testId="layer-rename-input"
                  onDone={(v) => {
                    if (v && v !== layer.name) updateLayer(layer.id, { name: v });
                    setRenaming(null);
                  }}
                />
              ) : (
                <span className="flex-1 truncate" data-testid="layer-name" onDoubleClick={() => setRenaming(layer.id)} title="Double-click to rename">
                  {layer.name}
                </span>
              )}
              {masks.has(layer.id) && (
                <span className="shrink-0 rounded bg-sky-500/20 px-1 text-[9px] font-semibold tracking-wide text-sky-300 uppercase" title="Used as a mask — not drawn itself" data-testid="layer-mask-badge">
                  mask
                </span>
              )}
              {layer.maskId && byId.has(layer.maskId) && layer.maskId !== layer.id && (
                <span
                  className="shrink-0 rounded bg-white/10 px-1 text-[9px] font-semibold tracking-wide text-gray-300 uppercase"
                  title={`${layer.maskMode === 'inside' ? 'Shown inside' : 'Cut out by'} “${byId.get(layer.maskId)!.name}”`}
                  data-testid="layer-masked-badge"
                >
                  {layer.maskMode === 'inside' ? '◐ in' : '◑ out'}
                </span>
              )}
              <div className={cx('flex items-center gap-0.5', !selected && 'opacity-0 group-hover:opacity-100')}>
                <IconBtn label="Move up" testId="layer-up" onClick={() => restack(layer.id, 'forward', sel)} disabled={!canRestack(doc, layer.id, 'forward', sel)}>
                  <ChevronUp size={13} />
                </IconBtn>
                <IconBtn label="Move down" testId="layer-down" onClick={() => restack(layer.id, 'backward', sel)} disabled={!canRestack(doc, layer.id, 'backward', sel)}>
                  <ChevronDown size={13} />
                </IconBtn>
                <IconBtn label="Duplicate" testId="layer-duplicate" onClick={() => duplicateLayers([layer.id])}>
                  <Copy size={12} />
                </IconBtn>
                <IconBtn label="Delete" testId="layer-delete" onClick={() => removeLayers([layer.id])}>
                  <Trash2 size={12} />
                </IconBtn>
              </div>
              <button
                type="button"
                className={cx('hover:text-white', layer.locked ? 'text-amber-400' : 'text-gray-500 opacity-0 group-hover:opacity-100')}
                aria-label={layer.locked ? 'Unlock layer' : 'Lock layer'}
                data-testid="layer-lock"
                onClick={(e) => {
                  e.stopPropagation();
                  updateLayer(layer.id, { locked: !layer.locked });
                }}
              >
                {layer.locked ? <Lock size={13} /> : <Unlock size={13} />}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RenameInput({ value, testId, onDone }: { value: string; testId: string; onDone: (v: string) => void }) {
  return (
    <input
      autoFocus
      defaultValue={value}
      data-testid={testId}
      className="field h-6 flex-1"
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => onDone(e.target.value.trim())}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') onDone(value);
      }}
    />
  );
}

function IconBtn({ label, onClick, children, disabled, testId }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean; testId?: string }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      data-testid={testId}
      disabled={disabled}
      className="rounded p-0.5 text-gray-400 hover:bg-white/10 hover:text-white disabled:opacity-30"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {children}
    </button>
  );
}
