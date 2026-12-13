import { useRef } from 'react';
import { Download, FilePlus2, FolderOpen, Keyboard, Maximize, Redo2, Save, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import { openProjectFile, saveProject } from '../store/actions';
import { Button } from './ui';
import { AiToggle } from './AiPanel';

export function Header() {
  const doc = useEditor((s) => s.doc);
  const zoom = useEditor((s) => s.zoom);
  const dirty = useEditor((s) => s.dirty);
  const canUndo = useEditor((s) => s.history.past.length > 0);
  const canRedo = useEditor((s) => s.history.future.length > 0);
  const { setZoom, requestFit, openDialog, undo, redo } = useEditor.getState();
  const openInput = useRef<HTMLInputElement>(null);

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-edge bg-panel px-3" data-testid="header">
      <div className="mr-2 flex items-center gap-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-md bg-gradient-to-br from-indigo-500 to-fuchsia-500 text-[10px] font-black text-white">GIF</div>
        <span className="text-[14px] font-semibold whitespace-nowrap text-white">Easy Motion Creator</span>
      </div>

      <div className="flex items-center gap-1">
        <Button size="sm" onClick={() => openDialog('newDocument')} data-testid="btn-new" title="New document (Alt+N)">
          <FilePlus2 size={14} /> New
        </Button>
        <Button size="sm" onClick={() => openInput.current?.click()} data-testid="btn-open" title="Open project (Ctrl+O)">
          <FolderOpen size={14} /> Open
        </Button>
        <Button size="sm" onClick={saveProject} data-testid="btn-save" title="Save project as .json (Ctrl+S)">
          <Save size={14} /> Save{dirty ? '*' : ''}
        </Button>
        <input
          ref={openInput}
          type="file"
          accept=".json,application/json"
          className="hidden"
          data-testid="input-open-project"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) await openProjectFile(file);
          }}
        />
      </div>

      <div className="mx-1 h-6 w-px bg-edge" />
      <AiToggle />

      <div className="mx-1 h-6 w-px bg-edge" />
      <Button variant="ghost" size="icon" onClick={undo} disabled={!canUndo} aria-label="Undo" title="Undo (Ctrl+Z)" data-testid="btn-undo">
        <Undo2 size={15} />
      </Button>
      <Button variant="ghost" size="icon" onClick={redo} disabled={!canRedo} aria-label="Redo" title="Redo (Ctrl+Shift+Z)" data-testid="btn-redo">
        <Redo2 size={15} />
      </Button>

      <div className="flex-1" />

      <div className="rounded bg-panel-2 px-2 py-1 text-[12px] text-gray-300 tabular-nums" data-testid="doc-dimensions">
        {doc.width} × {doc.height} px
      </div>

      <div className="flex items-center gap-0.5 rounded border border-edge bg-panel-2 p-0.5">
        <Button variant="ghost" size="icon" onClick={() => setZoom(Math.round(zoom * 0.8 * 100) / 100)} aria-label="Zoom out" title="Zoom out (Ctrl+-)" data-testid="btn-zoom-out">
          <ZoomOut size={15} />
        </Button>
        <button
          type="button"
          className="w-12 text-center text-[12px] text-gray-200 tabular-nums hover:text-white"
          onClick={() => setZoom(1)}
          title="Actual size (Ctrl+1)"
          data-testid="zoom-level"
        >
          {Math.round(zoom * 100)}%
        </button>
        <Button variant="ghost" size="icon" onClick={() => setZoom(Math.round(zoom * 1.25 * 100) / 100)} aria-label="Zoom in" title="Zoom in (Ctrl++)" data-testid="btn-zoom-in">
          <ZoomIn size={15} />
        </Button>
        <Button variant="ghost" size="icon" onClick={requestFit} aria-label="Fit to screen" title="Fit to screen (Ctrl+0)" data-testid="btn-zoom-fit">
          <Maximize size={14} />
        </Button>
      </div>

      <Button variant="ghost" size="icon" onClick={() => openDialog('shortcuts')} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
        <Keyboard size={15} />
      </Button>
      <Button variant="primary" onClick={() => openDialog('export')} data-testid="btn-export">
        <Download size={15} /> Export
      </Button>
    </header>
  );
}
