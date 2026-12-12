import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, Copy, Eye, Lock, Trash2, Unlock } from 'lucide-react';
import { useEditor } from '../store/editorStore';

export function ContextMenu() {
  const menu = useEditor((s) => s.contextMenu);
  const layer = useEditor((s) => (s.contextMenu ? s.doc.layers.find((l) => l.id === s.contextMenu!.layerId) : undefined));
  const index = useEditor((s) => (s.contextMenu ? s.doc.layers.findIndex((l) => l.id === s.contextMenu!.layerId) : -1));
  const count = useEditor((s) => s.doc.layers.length);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({
      x: Math.min(menu.x, window.innerWidth - r.width - 8),
      y: Math.min(menu.y, window.innerHeight - r.height - 8),
    });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const close = () => useEditor.getState().closeContextMenu();
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  if (!menu || !layer) return null;
  const s = useEditor.getState();
  const run = (fn: () => void) => () => {
    fn();
    s.closeContextMenu();
  };
  const isTop = index === count - 1;
  const isBottom = index === 0;

  return (
    <div
      ref={ref}
      role="menu"
      data-testid="context-menu"
      className="fixed z-[60] min-w-[200px] rounded-md border border-edge bg-panel py-1 shadow-2xl"
      style={{ left: pos.x || menu.x, top: pos.y || menu.y }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="truncate px-3 pt-1 pb-1.5 text-[11px] text-gray-500">{layer.name}</div>
      <Item icon={<ArrowUpToLine size={14} />} label="Bring to Front" shortcut="Ctrl+Shift+]" disabled={isTop} onClick={run(() => s.bringToFront(layer.id))} />
      <Item icon={<ArrowUp size={14} />} label="Bring Forward" shortcut="Ctrl+]" disabled={isTop} onClick={run(() => s.bringForward(layer.id))} />
      <Item icon={<ArrowDown size={14} />} label="Send Backward" shortcut="Ctrl+[" disabled={isBottom} onClick={run(() => s.sendBackward(layer.id))} />
      <Item icon={<ArrowDownToLine size={14} />} label="Send to Back" shortcut="Ctrl+Shift+[" disabled={isBottom} onClick={run(() => s.sendToBack(layer.id))} />
      <div className="my-1 h-px bg-edge" />
      <Item icon={<Copy size={14} />} label="Duplicate Layer" shortcut="Ctrl+D" onClick={run(() => s.duplicateLayers([layer.id]))} />
      <Item
        icon={layer.locked ? <Unlock size={14} /> : <Lock size={14} />}
        label={layer.locked ? 'Unlock Layer' : 'Lock Layer'}
        onClick={run(() => s.updateLayer(layer.id, { locked: !layer.locked }))}
      />
      <Item icon={<Eye size={14} />} label={layer.visible ? 'Hide Layer' : 'Show Layer'} onClick={run(() => s.updateLayer(layer.id, { visible: !layer.visible }))} />
      <div className="my-1 h-px bg-edge" />
      <Item icon={<Trash2 size={14} />} label="Delete Layer" shortcut="Del" danger onClick={run(() => s.removeLayers([layer.id]))} />
    </div>
  );
}

function Item({ icon, label, shortcut, onClick, disabled, danger }: { icon: ReactNode; label: string; shortcut?: string; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-[12px] hover:bg-accent/25 disabled:pointer-events-none disabled:opacity-35 ${danger ? 'text-red-300' : 'text-gray-200'}`}
    >
      <span className="text-gray-400">{icon}</span>
      <span className="flex-1">{label}</span>
      {shortcut && <span className="text-[10px] text-gray-500">{shortcut}</span>}
    </button>
  );
}
