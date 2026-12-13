/**
 * Request text helpers shared by the prompt and the keyword fallback:
 * quoted text ("70% Off") is protected so its words never count as effects,
 * colours or clause breaks, and misspelt effect words ("wigle") are fixed
 * before the model or the rules see them.
 */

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

/** Words the effect names are compared against: base forms and common inflections. */
const EFFECT_VOCAB = [
  'wiggle', 'wiggles', 'wiggling', 'wobble', 'wobbles', 'wobbling',
  'bounce', 'bounces', 'bouncing', 'pulse', 'pulses', 'pulsing', 'pulsate',
  'rotate', 'rotates', 'rotating', 'spinning', 'shake', 'shakes', 'shaking',
  'blink', 'blinks', 'blinking', 'float', 'floats', 'floating', 'shrink', 'shrinking',
  'flicker', 'vibrate', 'clockwise', 'counterclockwise',
];

/** Real words one typo away from an effect word: never "corrected". */
const REAL_WORDS = new Set([
  'shape', 'shapes', 'shade', 'share', 'shame', 'snake', 'stake', 'shale', 'shave', 'shaky', 'shakes',
  'blind', 'brink', 'clink', 'bling', 'flat', 'bloat', 'gloat', 'flout', 'flour', 'flats',
  'ounce', 'pounce', 'bounced', 'pulses', 'pulsed', 'purse', 'giggle', 'jiggle', 'goggle', 'waggle', 'wiggly',
  'rotated', 'rotator', 'notate', 'shrinks', 'shrank', 'spanning', 'spinning', 'skinning', 'sinning', 'pinning',
  'locks', 'floated', 'blinked', 'bobble', 'nobble', 'hobble', 'cobble', 'wobbly', 'wobbled',
]);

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

/** Common misspellings that are more than one typo away. */
const KNOWN_TYPOS: Record<string, string> = { wigel: 'wiggle', wiggel: 'wiggle', wobbel: 'wobble', bounse: 'bounce', bouce: 'bounce', pluse: 'pulse', roatate: 'rotate', rotaite: 'rotate', shaek: 'shake' };

/** Fixes misspelt effect words outside quotes: "make it wigle" → "make it wiggle". */
export function fixTypos(request: string): string {
  const { masked, quotes } = maskQuotes(request);
  const fixed = masked.replace(/[A-Za-z]{4,}/g, (word) => {
    const low = word.toLowerCase();
    if (KNOWN_TYPOS[low]) return KNOWN_TYPOS[low];
    if (EFFECT_VOCAB.includes(low) || REAL_WORDS.has(low) || low.length < 5) return word;
    const hit = EFFECT_VOCAB.find((v) => typoDistance(low, v) === 1);
    return hit ?? word;
  });
  return unmask(fixed, quotes);
}
