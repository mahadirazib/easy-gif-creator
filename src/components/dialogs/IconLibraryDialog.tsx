import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import { addIcon } from '../../store/actions';
import { loadCatalog, loadIconSvg, loadNames, searchIcons, svgDataUrl, type IconCatalog, type IconNames, type SearchHit } from '../../lib/icons';
import { Button, ColorField, Modal, cx } from '../ui';

const PAGE = 120;

/** One result tile: fetches its drawing only once it scrolls into view. */
function IconTile({ hit, color, onPick }: { hit: SearchHit; color: string; onPick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let live = true;
    loadIconSvg(hit, color)
      .then((svg) => live && setSrc(svgDataUrl(svg)))
      .catch(() => live && setSrc(''));
    return () => {
      live = false;
    };
  }, [visible, hit, color]);
  return (
    <button
      ref={ref}
      type="button"
      data-testid="icon-result"
      data-icon={`${hit.prefix}:${hit.name}`}
      title={`${hit.name} (${hit.prefix})`}
      onClick={onPick}
      className="flex aspect-square flex-col items-center justify-center gap-1 rounded border border-edge bg-white p-1.5 hover:border-accent hover:ring-2 hover:ring-accent/40"
    >
      {src ? <img src={src} alt={hit.name} className="h-7 w-7" draggable={false} /> : <span className="h-7 w-7 animate-pulse rounded bg-gray-200" />}
      <span className="w-full truncate text-center text-[9px] leading-tight text-gray-500">{hit.name}</span>
    </button>
  );
}

export function IconLibraryDialog() {
  const closeDialog = useEditor((s) => s.closeDialog);
  const [catalog, setCatalog] = useState<IconCatalog | null>(null);
  const [lists, setLists] = useState<Record<string, IconNames>>({});
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [setFilter, setSetFilter] = useState<string>('all');
  const [color, setColor] = useState('#111827');
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    let live = true;
    loadCatalog()
      .then(async (cat) => {
        if (!live) return;
        setCatalog(cat);
        // Name lists only (no drawings); each set appears as soon as it arrives.
        await Promise.all(
          cat.sets.map((s) =>
            loadNames(s.prefix).then((n) => {
              if (live) setLists((prev) => ({ ...prev, [s.prefix]: n }));
            }),
          ),
        );
      })
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 150);
    return () => clearTimeout(t);
  }, [query]);
  useEffect(() => setShown(PAGE), [debounced, setFilter]);

  const loadedSets = useMemo(() => (catalog?.sets ?? []).filter((s) => lists[s.prefix] && (setFilter === 'all' || s.prefix === setFilter)), [catalog, lists, setFilter]);
  const hits = useMemo(() => searchIcons(debounced, loadedSets.map((s) => ({ prefix: s.prefix, names: lists[s.prefix] })), debounced.trim() ? 2000 : 600), [debounced, loadedSets, lists]);
  const loading = !error && (!catalog || Object.keys(lists).length < catalog.sets.length);
  const total = catalog?.sets.reduce((s, x) => s + x.total, 0) ?? 0;
  const active = catalog?.sets.find((s) => s.prefix === setFilter);
  const credit = (catalog?.sets ?? []).filter((s) => s.attribution && (setFilter === 'all' || s.prefix === setFilter));

  const pick = async (hit: SearchHit) => {
    const center = { x: useEditor.getState().doc.width / 2, y: useEditor.getState().doc.height / 2 };
    if (await addIcon(hit, color, center)) closeDialog();
  };

  return (
    <Modal
      title="Icon library"
      onClose={closeDialog}
      width={860}
      testId="icon-library"
      footer={
        <div className="flex w-full items-center justify-between gap-3 text-[11px] text-gray-400" data-testid="icon-license">
          <span className="truncate">
            {active ? (
              <>
                {active.name} by {active.author} ·{' '}
                <a className="underline hover:text-white" href={active.licenseUrl} target="_blank" rel="noreferrer">
                  {active.license}
                </a>
              </>
            ) : (
              'Free icon sets (MIT, ISC, Apache 2.0, CC0, CC BY 4.0). Pick a set to see its licence.'
            )}
            {credit.length > 0 && ` · ${credit.map((s) => s.name).join(', ')}: CC BY 4.0, credit "Font Awesome by Fonticons" when you publish.`}
          </span>
          <Button variant="ghost" onClick={closeDialog}>
            Close
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-end gap-2">
          <label className="relative flex-1">
            <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-gray-400" />
            <input
              autoFocus
              className="field w-full pl-8"
              placeholder={total ? `Search ${total.toLocaleString()} icons: heart, arrow left, rocket…` : 'Search icons…'}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              data-testid="icon-search"
            />
          </label>
          <div className="w-36">
            <ColorField label="Colour" value={color} onChange={setColor} testId="icon-color" />
          </div>
        </div>

        <div className="flex flex-wrap gap-1" data-testid="icon-sets">
          <button type="button" data-testid="icon-set-all" aria-pressed={setFilter === 'all'} onClick={() => setSetFilter('all')} className={chip(setFilter === 'all')}>
            All sets
          </button>
          {catalog?.sets.map((s) => (
            <button key={s.prefix} type="button" data-testid={`icon-set-${s.prefix}`} aria-pressed={setFilter === s.prefix} onClick={() => setSetFilter(s.prefix)} className={chip(setFilter === s.prefix)} title={`${s.total.toLocaleString()} icons · ${s.license}`}>
              {s.name}
              {!lists[s.prefix] && <Loader2 size={10} className="ml-1 inline animate-spin" />}
            </button>
          ))}
        </div>

        {error ? (
          <p className="rounded border border-red-500/40 bg-red-500/10 p-3 text-[12px] text-red-300" data-testid="icon-error">
            {error}
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between text-[11px] text-gray-400">
              <span data-testid="icon-count">
                {debounced.trim() ? `${hits.length.toLocaleString()}${hits.length >= 2000 ? '+' : ''} icons match “${debounced.trim()}”` : active ? `${active.name}: ${active.total.toLocaleString()} icons` : 'Type to search every set'}
              </span>
              {loading && (
                <span className="flex items-center gap-1">
                  <Loader2 size={11} className="animate-spin" /> loading icon names…
                </span>
              )}
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-1.5" data-testid="icon-grid">
              {hits.slice(0, shown).map((h) => (
                <IconTile key={`${h.prefix}:${h.name}`} hit={h} color={color} onPick={() => void pick(h)} />
              ))}
            </div>
            {!loading && debounced.trim() && hits.length === 0 && <p className="py-6 text-center text-[12px] text-gray-400">No icons found. Try a simpler word.</p>}
            {hits.length > shown && (
              <Button onClick={() => setShown((n) => n + PAGE * 2)} data-testid="icon-more">
                Show more ({(hits.length - shown).toLocaleString()} left)
              </Button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

const chip = (on: boolean) =>
  cx('rounded-full border px-2.5 py-1 text-[11px] transition-colors', on ? 'border-accent bg-accent/25 text-white' : 'border-edge bg-panel-2 text-gray-300 hover:border-gray-500 hover:text-white');
