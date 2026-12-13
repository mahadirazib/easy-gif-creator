import { Header } from './components/Header';
import { Toolbar } from './components/Toolbar';
import { AlignmentBar } from './components/AlignmentBar';
import { Stage } from './components/Stage';
import { LayersPanel } from './components/LayersPanel';
import { PropertiesPanel } from './components/PropertiesPanel';
import { SectionToggles } from './components/SectionToggles';
import { Timeline } from './components/Timeline';
import { ContextMenu } from './components/ContextMenu';
import { Toasts } from './components/Toasts';
import { NewDocumentDialog } from './components/dialogs/NewDocumentDialog';
import { ExportDialog } from './components/dialogs/ExportDialog';
import { BackgroundDialog } from './components/dialogs/BackgroundDialog';
import { ShortcutsDialog } from './components/dialogs/ShortcutsDialog';
import { IconLibraryDialog } from './components/dialogs/IconLibraryDialog';
import { useEditor } from './store/editorStore';
import { usePlayback } from './hooks/usePlayback';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { cx } from './components/ui';
import { AiPanel } from './components/AiPanel';
import { useAi } from './ai/aiStore';

export default function App() {
  const dialog = useEditor((s) => s.dialog);
  const sections = useEditor((s) => s.sections);
  // The properties area holds every section except Layers (plus the selected keyframe's editor).
  const hasKeyframe = useEditor((s) => s.selectedKeyframe !== null);
  const aiPanel = useAi((s) => s.panelOpen);
  const showProps = sections.properties || sections.mask || sections.timing || sections.animation || hasKeyframe;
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
        {aiPanel && <AiPanel />}
        <aside className="flex w-[300px] shrink-0 flex-col border-l border-edge bg-panel" data-testid="sidebar">
          <SectionToggles />
          {sections.layers && (
            <div className={cx('flex flex-col', showProps ? 'h-[38%] min-h-[160px] border-b border-edge' : 'min-h-0 flex-1')}>
              <LayersPanel />
            </div>
          )}
          {showProps && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="border-b border-edge px-3 py-2 text-[11px] font-semibold tracking-wider text-gray-400 uppercase">Properties</div>
              <PropertiesPanel />
            </div>
          )}
          {!sections.layers && !showProps && (
            <p className="px-4 py-6 text-center text-[12px] leading-relaxed text-gray-500" data-testid="sections-all-hidden">
              All panels are hidden. Use the buttons above to show Layers, Properties, Mask, Timing or Animation.
            </p>
          )}
        </aside>
      </div>
      <Timeline />

      <ContextMenu />
      <Toasts />
      {dialog === 'newDocument' && <NewDocumentDialog />}
      {dialog === 'export' && <ExportDialog />}
      {dialog === 'background' && <BackgroundDialog />}
      {dialog === 'shortcuts' && <ShortcutsDialog />}
      {dialog === 'icons' && <IconLibraryDialog />}
    </div>
  );
}
