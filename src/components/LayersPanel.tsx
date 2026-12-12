import { useState } from 'react';
import { ChevronDown, ChevronUp, Copy, Eye, EyeOff, Image as ImageIcon, Lock, Trash2, Type, Unlock } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import type { Layer } from '../types/document';
import { SHAPE_ICONS } from './Toolbar';
import { cx } from './ui';

function LayerIcon({ layer }: { layer: Layer }) {
  if (layer.type === 'text') return <Type size={14} />;
  if (layer.type === 'image') return <ImageIcon size={14} />;
  return <>{SHAPE_ICONS[layer.shape]}</>;
}

export function LayersPanel() {
  const layers = useEditor((s) => s.doc.layers);
  const selectedIds = useEditor((s) => s.selectedIds);
  const { select, toggleSelect, updateLayer, duplicateLayers, removeLayers, moveLayerTo, bringForward, sendBackward, openContextMenu } = useEditor.getState();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  const byId = new Map(layers.map((l) => [l.id, l]));
  const masks = new Set(layers.filter((l) => l.maskId && l.maskId !== l.id && byId.has(l.maskId)).map((l) => l.maskId!));

  // Displayed top-most first.
  const displayed = layers.map((l, i) => ({ layer: l, index: i })).reverse();

  return (
    <div className="flex min-h-0 flex-col" data-testid="layers-panel">
      <div className="flex items-center justify-between border-b border-edge px-3 py-2">
        <h3 className="text-[11px] font-semibold tracking-wider text-gray-400 uppercase">Layers</h3>
        <span className="text-[11px] text-gray-500">{layers.length}</span>
      </div>
      <ul className="scroll-thin min-h-0 flex-1 overflow-y-auto py-1" onDragLeave={() => setDropIndex(null)}>
        {displayed.length === 0 && <li className="px-3 py-6 text-center text-[12px] text-gray-500">No layers yet. Add text, shapes or images from the left toolbar.</li>}
        {displayed.map(({ layer, index }) => {
          const selected = selectedIds.includes(layer.id);
          return (
            <li
              key={layer.id}
              data-testid={`layer-item`}
              data-layer-id={layer.id}
              data-layer-name={layer.name}
              draggable={renaming !== layer.id}
              onDragStart={(e) => {
                setDragId(layer.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', layer.id);
              }}
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                const above = e.clientY < rect.top + rect.height / 2;
                // Visual list is reversed: dropping "above" an item means a higher z-index.
                setDropIndex(above ? index + 1 : index);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragId && dropIndex !== null) {
                  const from = layers.findIndex((l) => l.id === dragId);
                  const to = from < dropIndex ? dropIndex - 1 : dropIndex;
                  moveLayerTo(dragId, to);
                }
                setDragId(null);
                setDropIndex(null);
              }}
              onDragEnd={() => {
                setDragId(null);
                setDropIndex(null);
              }}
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
                selected ? 'bg-accent/25 text-white' : 'text-gray-300 hover:bg-panel-3',
                !layer.visible && 'opacity-50',
                dragId === layer.id && 'opacity-40',
              )}
            >
              {dropIndex !== null && dragId && dropIndex === index + 1 && <div className="absolute -top-px right-1 left-1 h-0.5 bg-accent" />}
              {dropIndex !== null && dragId && dropIndex === index && <div className="absolute right-1 -bottom-px left-1 h-0.5 bg-accent" />}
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
                <input
                  autoFocus
                  defaultValue={layer.name}
                  data-testid="layer-rename-input"
                  className="field h-6 flex-1"
                  onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== layer.name) updateLayer(layer.id, { name: v });
                    setRenaming(null);
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setRenaming(null);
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
                <IconBtn label="Move up" testId="layer-up" onClick={() => bringForward(layer.id)} disabled={index === layers.length - 1}>
                  <ChevronUp size={13} />
                </IconBtn>
                <IconBtn label="Move down" testId="layer-down" onClick={() => sendBackward(layer.id)} disabled={index === 0}>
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
