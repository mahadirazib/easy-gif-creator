/**
 * Request text helpers shared by the prompt and the keyword fallback:
 * quoted text ("70% Off") is protected so its words never count as effects,
 * colours or clause breaks, and misspelt effect words ("wigle") are fixed
 * before the model or the rules see them.
 */
import { NOT_TYPOS, TYPOS, TYPO_TARGETS } from './vocabulary';

/** Matches "double", “curly” and 'single' quoted text (single quotes only at word edges, so "it's" is safe). */
const QUOTED = /["“”]([^"“”]+)["“”]|(^|[\s(])['‘]([^'‘’]+)['’](?=$|[\s.,!?;:)])/g;

export interface Masked {
  /** The request with each quoted text replaced by `"#q0"`, `"#q1"`… */
  masked: string;
  quotes: string[];
}

export function maskQuotes(text: string): Masked {
  const quotes: string[] = [];
  const masked = text.replace(QUOTED, (_m, dq: string | undefined, pre: string | undefined, sq: string | undefined) => {
    quotes.push((dq ?? sq ?? '').trim());
    return `${pre ?? ''}"#q${quotes.length - 1}"`;
  });
  return { masked, quotes };
}

export function unmask(text: string, quotes: readonly string[]): string {
  return text.replace(/"#q(\d+)"/g, (m, i: string) => (quotes[Number(i)] !== undefined ? `"${quotes[Number(i)]}"` : m));
}

const TYPO_WORDS = new Set(TYPO_TARGETS);
const REAL_WORDS = new Set(NOT_TYPOS);

/** Damerau-Levenshtein distance capped at 2 (enough to spot one typo). */
function typoDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Fixes misspelt effect words outside quotes: "make it wigle" → "make it wiggle". */
export function fixTypos(request: string): string {
  const { masked, quotes } = maskQuotes(request);
  const fixed = masked.replace(/[A-Za-z]{4,}/g, (word) => {
    const low = word.toLowerCase();
    if (TYPOS[low]) return TYPOS[low];
    if (TYPO_WORDS.has(low) || REAL_WORDS.has(low) || low.length < 5) return word;
    const hit = TYPO_TARGETS.find((v) => typoDistance(low, v) === 1);
    return hit ?? word;
  });
  return unmask(fixed, quotes);
}

// ---- phrase matching (built from vocabulary.ts) -------------------------------------------

/** Lower case, single spaces, hyphens as spaces: the form phrases are compared in. */
export function normPhrase(s: string): string {
  return s.toLowerCase().replace(/[\s-]+/g, ' ').trim();
}

/** A word with its usual endings: spin → spins, spinning, spinned (harmless), spinning; box → boxes. */
export function wordForms(w: string): string[] {
  const out = new Set([w]);
  if (/[^e]e$/.test(w)) {
    out.add(`${w}s`).add(`${w.slice(0, -1)}ing`).add(`${w}d`);
  } else if (/(s|sh|ch|x|z|o)$/.test(w)) {
    out.add(`${w}es`).add(`${w}ing`).add(`${w}ed`);
  } else if (/[^aeiou]y$/.test(w)) {
    out.add(`${w.slice(0, -1)}ies`).add(`${w}ing`).add(`${w.slice(0, -1)}ied`);
  } else {
    out.add(`${w}s`).add(`${w}ing`).add(`${w}ed`);
    // Short consonant-vowel-consonant words double the last letter: spin → spinning, hop → hopped.
    if (w.length <= 4 && /[^aeiou][aeiou][^aeiouwxy]$/.test(w)) out.add(`${w}${w.at(-1)}ing`).add(`${w}${w.at(-1)}ed`);
  }
  return [...out];
}

/** Every form of a phrase: the first word inflected ("animate the stroke" → "animates the stroke", "animating the stroke"…). */
export function phraseForms(phrase: string): string[] {
  const [first, ...rest] = normPhrase(phrase).split(' ');
  return wordForms(first).map((f) => [f, ...rest].join(' '));
}

/** phrase (all forms, normalised) → value. Earlier entries win on clashes. */
export function phraseMap<T>(entries: Iterable<[T, readonly string[]]>): Map<string, T> {
  const map = new Map<string, T>();
  for (const [value, phrases] of entries) for (const p of phrases) for (const f of phraseForms(p)) if (!map.has(f)) map.set(f, value);
  return map;
}

/** One regex matching any of the phrases as whole words, longest first. Spaces and hyphens are interchangeable. */
export function phraseRegex(phrases: Iterable<string>, flags = 'g'): RegExp {
  const alts = [...new Set([...phrases].map(normPhrase))].sort((a, b) => b.length - a.length).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[\\s-]+'));
  return new RegExp(`\\b(?:${alts.join('|')})\\b`, flags);
}
