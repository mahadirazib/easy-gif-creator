import { useEffect, useRef } from 'react';
import type { TextLayer } from '../types/document';
import { useEditor } from '../store/editorStore';
import { textPadding } from '../engine/text';

/** In-place textarea positioned exactly over a text layer while it is being edited. */
export function TextEditorOverlay({ layer, zoom }: { layer: TextLayer; zoom: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const updateLayer = useEditor((s) => s.updateLayer);
  const setEditingText = useEditor((s) => s.setEditingText);
  const ready = useRef(false);

  useEffect(() => {
    // Focus on the next frame so the click that opened the editor can't steal focus back.
    const raf = requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.select();
      ready.current = true;
    });
    return () => cancelAnimationFrame(raf);
  }, [layer.id]);

  const finish = () => {
    if (!ready.current) return;
    const state = useEditor.getState();
    const current = state.doc.layers.find((l) => l.id === layer.id);
    if (current?.type === 'text' && current.text.trim() === '') state.removeLayers([layer.id]);
    setEditingText(null);
  };

  const pad = textPadding(layer) * zoom;
  return (
    <textarea
      ref={ref}
      data-text-editor
      data-testid="text-editor"
      value={layer.text}
      spellCheck={false}
      onChange={(e) => updateLayer(layer.id, { text: e.target.value }, `text:${layer.id}`)}
      onBlur={finish}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          ready.current = true;
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute resize-none overflow-hidden border-0 bg-transparent outline outline-1 outline-accent"
      style={{
        left: layer.x * zoom,
        top: layer.y * zoom,
        width: layer.width * zoom,
        height: layer.height * zoom,
        transform: `rotate(${layer.rotation}deg) scale(${layer.scale})`,
        transformOrigin: 'center',
        padding: `${pad}px`,
        margin: 0,
        font: `${layer.fontStyle} ${layer.fontWeight} ${layer.fontSize * zoom}px ${layer.fontFamily}`,
        lineHeight: `${layer.fontSize * layer.lineHeight * zoom}px`,
        letterSpacing: `${layer.letterSpacing * zoom}px`,
        color: layer.color,
        textAlign: layer.align,
        whiteSpace: 'pre',
        opacity: layer.opacity,
        caretColor: '#6366f1',
        boxSizing: 'border-box',
      }}
    />
  );
}
