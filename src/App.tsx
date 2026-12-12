import { Header } from './components/Header';
import { Toolbar } from './components/Toolbar';
import { AlignmentBar } from './components/AlignmentBar';
import { Stage } from './components/Stage';
import { LayersPanel } from './components/LayersPanel';
import { PropertiesPanel } from './components/PropertiesPanel';
import { Timeline } from './components/Timeline';
import { ContextMenu } from './components/ContextMenu';
import { Toasts } from './components/Toasts';
import { NewDocumentDialog } from './components/dialogs/NewDocumentDialog';
import { ExportDialog } from './components/dialogs/ExportDialog';
import { BackgroundDialog } from './components/dialogs/BackgroundDialog';
import { ShortcutsDialog } from './components/dialogs/ShortcutsDialog';
import { useEditor } from './store/editorStore';
import { usePlayback } from './hooks/usePlayback';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';

export default function App() {
  const dialog = useEditor((s) => s.dialog);
  usePlayback();
  useKeyboardShortcuts();

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="app">
      <Header />
      <div className="flex min-h-0 flex-1">
        <Toolbar />
        <main className="flex min-w-0 flex-1 flex-col">
          <AlignmentBar />
          <Stage />
        </main>
        <aside className="flex w-[300px] shrink-0 flex-col border-l border-edge bg-panel" data-testid="sidebar">
          <div className="flex h-[38%] min-h-[160px] flex-col border-b border-edge">
            <LayersPanel />
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-b border-edge px-3 py-2 text-[11px] font-semibold tracking-wider text-gray-400 uppercase">Properties</div>
            <PropertiesPanel />
          </div>
        </aside>
      </div>
      <Timeline />

      <ContextMenu />
      <Toasts />
      {dialog === 'newDocument' && <NewDocumentDialog />}
      {dialog === 'export' && <ExportDialog />}
      {dialog === 'background' && <BackgroundDialog />}
      {dialog === 'shortcuts' && <ShortcutsDialog />}
    </div>
  );
}
