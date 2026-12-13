import type { ReactNode } from 'react';
import { Clock, Layers, SlidersHorizontal, Sparkles, SquareDashed } from 'lucide-react';
import { useEditor, type SidebarSection } from '../store/editorStore';
import { cx } from './ui';

export const SECTION_META: { id: SidebarSection; label: string; icon: ReactNode }[] = [
  { id: 'layers', label: 'Layers', icon: <Layers size={15} /> },
  { id: 'properties', label: 'Properties', icon: <SlidersHorizontal size={15} /> },
  { id: 'mask', label: 'Mask', icon: <SquareDashed size={15} /> },
  { id: 'timing', label: 'Timing & fades', icon: <Clock size={15} /> },
  { id: 'animation', label: 'Animation effect', icon: <Sparkles size={15} /> },
];

/** Icon bar above the Layers panel: shows / hides each sidebar section. */
export function SectionToggles() {
  const sections = useEditor((s) => s.sections);
  const toggle = useEditor((s) => s.toggleSection);
  return (
    <div className="flex items-center gap-0.5 border-b border-edge px-2 py-1" role="toolbar" aria-label="Show or hide panels" data-testid="section-toggles">
      {SECTION_META.map(({ id, label, icon }) => {
        const on = sections[id];
        return (
          <button
            key={id}
            type="button"
            aria-pressed={on}
            aria-label={`${on ? 'Hide' : 'Show'} ${label}`}
            title={`${on ? 'Hide' : 'Show'} ${label}`}
            data-testid={`section-toggle-${id}`}
            onClick={() => toggle(id)}
            className={cx('flex h-7 w-8 items-center justify-center rounded transition-colors', on ? 'bg-accent/25 text-white' : 'text-gray-500 hover:bg-panel-3 hover:text-gray-200')}
          >
            {icon}
          </button>
        );
      })}
    </div>
  );
}
