import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  Circle,
  Heart,
  Hexagon,
  ImagePlus,
  Minus,
  PenTool,
  Pencil,
  MousePointer2,
  RectangleHorizontal,
  Shapes,
  Smile,
  Square,
  Star,
  Triangle,
  Type,
  Wallpaper,
} from 'lucide-react';
import { useEditor } from '../store/editorStore';
import { addImageFiles, addShape } from '../store/actions';
import { SHAPE_LABELS, SHAPE_ORDER } from '../engine/shapes';
import { IMAGE_ACCEPT_ATTR } from '../lib/files';
import type { ShapeKind } from '../types/document';
import { cx } from './ui';

export const SHAPE_ICONS: Record<ShapeKind, ReactNode> = {
  rect: <Square size={16} />,
  roundRect: <RectangleHorizontal size={16} />,
  circle: <Circle size={16} />,
  triangle: <Triangle size={16} />,
  star: <Star size={16} />,
  polygon: <Hexagon size={16} />,
  heart: <Heart size={16} />,
  arrow: <ArrowRight size={16} />,
  line: <Minus size={16} />,
  path: <PenTool size={16} />,
};

function ToolButton({ active, onClick, label, shortcut, children, testId }: { active?: boolean; onClick: () => void; label: string; shortcut?: string; children: ReactNode; testId?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      aria-label={label}
      aria-pressed={active}
      title={shortcut ? `${label} (${shortcut})` : label}
      className={cx(
        'flex h-10 w-10 items-center justify-center rounded-md transition-colors',
        active ? 'bg-accent text-white' : 'text-gray-300 hover:bg-panel-3 hover:text-white',
      )}
    >
      {children}
    </button>
  );
}

export function Toolbar() {
  const tool = useEditor((s) => s.tool);
  const shapeKind = useEditor((s) => s.shapeKind);
  const { setTool, openDialog } = useEditor.getState();
  const [shapesOpen, setShapesOpen] = useState(false);
  const imageInput = useRef<HTMLInputElement>(null);
  const flyoutRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!shapesOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!flyoutRef.current?.contains(e.target as Node)) setShapesOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [shapesOpen]);

  return (
    <aside className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-edge bg-panel py-2" data-testid="toolbar">
      <ToolButton active={tool === 'select'} onClick={() => setTool('select')} label="Select / Move" shortcut="V" testId="tool-select">
        <MousePointer2 size={18} />
      </ToolButton>
      <ToolButton active={tool === 'text'} onClick={() => setTool('text')} label="Text" shortcut="T" testId="tool-text">
        <Type size={18} />
      </ToolButton>

      <ToolButton active={tool === 'pen'} onClick={() => setTool(tool === 'pen' ? 'select' : 'pen')} label="Pen: draw freehand lines" shortcut="P" testId="tool-pen">
        <Pencil size={18} />
      </ToolButton>

      <div className="relative" ref={flyoutRef}>
        <ToolButton active={tool === 'shape' || shapesOpen} onClick={() => setShapesOpen((o) => !o)} label="Shapes" shortcut="S" testId="tool-shapes">
          <Shapes size={18} />
        </ToolButton>
        {shapesOpen && (
          <div className="absolute top-0 left-12 z-40 w-56 rounded-lg border border-edge bg-panel p-1.5 shadow-2xl" data-testid="shapes-menu">
            <div className="px-2 pt-1 pb-1.5 text-[11px] text-gray-400">Click a shape to add it, or pick “draw” to drag it out</div>
            {SHAPE_ORDER.map((kind) => (
              <div key={kind} className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid={`shape-${kind}`}
                  className={cx(
                    'flex flex-1 items-center gap-2 rounded px-2 py-1.5 text-left text-[12px] text-gray-200 hover:bg-panel-3',
                    tool === 'shape' && shapeKind === kind && 'bg-accent/20',
                  )}
                  onClick={() => {
                    addShape(kind);
                    setTool('select');
                    setShapesOpen(false);
                  }}
                >
                  {SHAPE_ICONS[kind]}
                  {SHAPE_LABELS[kind]}
                </button>
                <button
                  type="button"
                  data-testid={`shape-draw-${kind}`}
                  className="rounded px-1.5 py-1 text-[10px] text-gray-400 hover:bg-panel-3 hover:text-white"
                  title={`Draw a ${SHAPE_LABELS[kind].toLowerCase()} on the canvas`}
                  onClick={() => {
                    setTool('shape', kind);
                    setShapesOpen(false);
                  }}
                >
                  draw
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <ToolButton onClick={() => openDialog('icons')} label="Add icon: search 76,000+ free icons" shortcut="K" testId="tool-icons">
        <Smile size={18} />
      </ToolButton>
      <ToolButton onClick={() => imageInput.current?.click()} label="Upload image — SVGs become editable shapes" shortcut="I" testId="tool-image">
        <ImagePlus size={18} />
      </ToolButton>
      <input
        ref={imageInput}
        type="file"
        multiple
        accept={IMAGE_ACCEPT_ATTR}
        className="hidden"
        data-testid="input-image"
        onChange={async (e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) await addImageFiles(files);
        }}
      />
      <ToolButton onClick={() => openDialog('background')} label="Background" shortcut="B" testId="tool-background">
        <Wallpaper size={18} />
      </ToolButton>
    </aside>
  );
}
