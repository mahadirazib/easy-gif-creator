/**
 * Icon library: free icon sets served as static files from public/icons/
 * (written by scripts/build-icons.mjs). Nothing is bundled: the set list and
 * the name lists are fetched when the icon modal opens, and drawings are
 * fetched in chunks of `chunk` icons only for the results that are on screen.
 */

export interface IconSet {
  prefix: string;
  name: string;
  total: number;
  /** Default viewBox size of the set. */
  width: number;
  height: number;
  author: string;
  license: string;
  licenseUrl: string;
  /** The licence asks for credit (CC BY). */
  attribution: boolean;
}

export interface IconCatalog {
  chunk: number;
  sets: IconSet[];
}

export interface IconNames {
  /** Sorted; an icon's index decides its chunk. */
  names: string[];
  /** alias → icon name */
  aliases: Record<string, string>;
}

export interface IconRef {
  prefix: string;
  name: string;
}

/** body, or [body, width, height, left, top] */
type ChunkEntry = string | [string, number, number, number, number];

const base = () => `${import.meta.env.BASE_URL ?? '/'}icons/`;

let catalog: Promise<IconCatalog> | null = null;
const nameLists = new Map<string, Promise<IconNames & { index: Map<string, number> }>>();
const chunks = new Map<string, Promise<ChunkEntry[]>>();

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn't load ${url} (${res.status}). Run "npm run icons" to build the icon library.`);
  return (await res.json()) as T;
}

/** Forget failed requests so a later attempt can retry. */
function cached<T>(map: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  let p = map.get(key);
  if (!p) {
    p = load();
    map.set(key, p);
    p.catch(() => map.delete(key));
  }
  return p;
}

export function loadCatalog(): Promise<IconCatalog> {
  if (!catalog) {
    catalog = getJson<IconCatalog>(`${base()}sets.json`);
    catalog.catch(() => (catalog = null));
  }
  return catalog;
}

export function loadNames(prefix: string): Promise<IconNames & { index: Map<string, number> }> {
  return cached(nameLists, prefix, async () => {
    const n = await getJson<IconNames>(`${base()}${prefix}/names.json`);
    return { ...n, index: new Map(n.names.map((name, i) => [name, i])) };
  });
}

/** Standalone SVG markup for an icon, drawn in `color` (icons use currentColor). */
export async function loadIconSvg(ref: IconRef, color = 'currentColor'): Promise<string> {
  const [cat, names] = await Promise.all([loadCatalog(), loadNames(ref.prefix)]);
  const set = cat.sets.find((s) => s.prefix === ref.prefix);
  const i = names.index.get(names.aliases[ref.name] ?? ref.name);
  if (!set || i === undefined) throw new Error(`Unknown icon ${ref.prefix}:${ref.name}`);
  const c = Math.floor(i / cat.chunk);
  const entries = await cached(chunks, `${ref.prefix}/${c}`, () => getJson<ChunkEntry[]>(`${base()}${ref.prefix}/${c}.json`));
  return iconSvg(entries[i % cat.chunk], set, color);
}

export function iconSvg(entry: ChunkEntry, set: Pick<IconSet, 'width' | 'height'>, color: string): string {
  const [body, w, h, l, t] = typeof entry === 'string' ? [entry, set.width, set.height, 0, 0] : entry;
  const safe = color.replace(/[^#\w(),.% -]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${l} ${t} ${w} ${h}" color="${safe}">${body}</svg>`;
}

export const svgDataUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export interface SearchHit extends IconRef {
  score: number;
}

/**
 * Ranks icon names against a query: exact name, then names starting with the
 * query, then names containing every word as a whole part ("arrow left" →
 * "arrow-big-left"), then partial matches. Aliases count as their icon.
 * Pure: `lists` are the loaded name lists in set order.
 */
export function searchIcons(query: string, lists: { prefix: string; names: IconNames }[], limit = 600): SearchHit[] {
  const q = query.trim().toLowerCase().replace(/[\s_]+/g, '-');
  const words = q.split('-').filter(Boolean);
  const hits: SearchHit[] = [];
  lists.forEach(({ prefix, names }, setIndex) => {
    const best = new Map<string, number>();
    const consider = (candidate: string, icon: string) => {
      let score: number;
      if (candidate === q) score = 0;
      else if (candidate.startsWith(q)) score = 1;
      else {
        const parts = candidate.split('-');
        if (!words.every((w) => candidate.includes(w))) return;
        score = words.every((w) => parts.includes(w)) ? 2 : words.every((w) => parts.some((p) => p.startsWith(w))) ? 3 : 4;
      }
      const prev = best.get(icon);
      if (prev === undefined || score < prev) best.set(icon, score);
    };
    if (!words.length) {
      // Browsing: the set's own order.
      names.names.slice(0, limit).forEach((name, i) => hits.push({ prefix, name, score: 10_000 + setIndex + i * 1e-6 }));
      return;
    }
    for (const n of names.names) consider(n, n);
    for (const [alias, icon] of Object.entries(names.aliases)) consider(alias, icon);
    // Earlier sets win ties; shorter names first within a score.
    for (const [name, score] of best) hits.push({ prefix, name, score: score * 1000 + setIndex * 0.01 + name.length * 0.0001 });
  });
  hits.sort((a, b) => a.score - b.score);
  return hits.slice(0, limit);
}
