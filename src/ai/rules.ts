/**
 * Deterministic fallback planner. When the small model returns nothing usable,
 * a keyword parser still handles the common requests ("add a red circle at the
 * top and make it bounce", "spin the wheels", "move the car from left to
 * right"). It also double-checks the model: effects the user clearly asked for
 * but the model forgot are added (see mergeMissingEffects).
 */
import type { GifDocument } from '../types/document';
import { parseColor } from '../lib/svgColor';
import type { AiAction, Effect, PositionWord } from './schema';
import { EffectSchema, PositionSchema, ShapeSchema } from './schema';
import { resolveTarget } from './execute';

const SHAPE_WORDS = /\b(square|rectangle|rect|box|rounded rectangle|circle|ellipse|oval|dot|ball|triangle|star|polygon|hexagon|pentagon|heart|arrow|line)s?\b/;
const EFFECT_WORDS =
  /\b(spin(?:s|ning)?|rotat(?:e|es|ing)|turn(?:s|ing)?|pulse(?:s)?|pulsat(?:e|es|ing)|bounc(?:e|es|ing)|jump(?:s|ing)?|blink(?:s|ing)?|flash(?:es|ing)?|shak(?:e|es|ing)|wiggl(?:e|es|ing)|wobbl(?:e|es|ing)|float(?:s|ing)?|hover(?:s|ing)?|fade(?:s)? ?in|fade(?:s)? ?out|zoom(?:s)? ?in|zoom(?:s)? ?out|grow(?:s|ing)?|shrink(?:s|ing)?|slide(?:s)? in(?: from(?: the)? (?:left|right|top|bottom))?)\b/g;
const POS_WORDS = /\b(?:in|at|to|on)(?: the)? (center|centre|middle|top[- ]left|top[- ]right|bottom[- ]left|bottom[- ]right|top|bottom|left|right)\b/;

function effectFor(word: string, reverse: boolean): Effect | null {
  const w = word.replace(/\s+/g, '');
  if (/^(spin|rotat|turn)/.test(w)) return reverse ? 'spinReverse' : 'spin';
  if (/^slide/.test(w)) {
    const dir = /right/.test(word) ? 'Right' : /top/.test(word) ? 'Top' : /bottom/.test(word) ? 'Bottom' : 'Left';
    return `slideIn${dir}` as Effect;
  }
  const r = EffectSchema.safeParse(w.replace(/(ing|es|s)$/, '').replace(/at$/, 'e'));
  if (r.success) return r.data;
  const r2 = EffectSchema.safeParse(w.replace(/(ing|s)$/, ''));
  return r2.success ? r2.data : null;
}

function findColor(text: string): string | undefined {
  const m = text.match(/#[0-9a-f]{3,8}\b/i);
  if (m) return m[0];
  for (const w of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    if (w.length > 2 && w !== 'none' && w !== 'transparent' && parseColor(w)) return w;
  }
  return undefined;
}

function findPosition(text: string): PositionWord | undefined {
  const m = text.toLowerCase().match(POS_WORDS);
  if (!m) return undefined;
  const r = PositionSchema.safeParse(m[1]);
  return r.success && typeof r.data === 'string' ? r.data : undefined;
}

function findEffects(text: string): Effect[] {
  const out: Effect[] = [];
  const reverse = /counter[- ]?clockwise|anti[- ]?clockwise|reverse/.test(text);
  for (const m of text.toLowerCase().matchAll(EFFECT_WORDS)) {
    const e = effectFor(m[1], reverse);
    if (e && !out.includes(e)) out.push(e);
  }
  return out;
}

/** Effects become `animate` actions; a second looping effect becomes keyframes (a layer has one preset). */
function effectActions(target: string, effects: Effect[], doc: Pick<GifDocument, 'duration'>): AiAction[] {
  const out: AiAction[] = [];
  let preset = false;
  for (const e of effects) {
    if (e === 'fadeIn' || e === 'fadeOut' || !preset) {
      out.push({ action: 'animate', target, effect: e });
      if (e !== 'fadeIn' && e !== 'fadeOut') preset = true;
    } else if (e === 'pulse') {
      const d = doc.duration;
      out.push({ action: 'keyframes', target, property: 'scale', frames: [0, 0.25, 0.5, 0.75, 1].map((f, i) => ({ time: Math.round(d * f * 100) / 100, value: i % 2 ? 1.2 : 1 })) });
    } else if (e === 'spin' || e === 'spinReverse') {
      out.push({ action: 'keyframes', target, property: 'rotation', frames: [{ time: 0, value: 0, easing: 'linear' }, { time: doc.duration, value: e === 'spin' ? 360 : -360 }] });
    }
  }
  return out;
}

/** Splits "x and y, then z" into clauses. */
function clauses(text: string): string[] {
  return text
    .split(/(?:[.;!?]|,?\s+then\s+|,\s*and\s+|\s+and\s+(?=(?:add|create|make|draw|put|place|insert|move|rotate|spin|delete|remove)\b))/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function rulePlan(request: string, doc: GifDocument, selectedIds: readonly string[]): AiAction[] {
  const actions: AiAction[] = [];
  let last: string | null = null; // most recently mentioned target
  let subject: string | null = null; // the "thing" talked about: a group like "car" rather than its wheels
  let counter = 0;
  for (const clause of clauses(request)) {
    const low = clause.toLowerCase();
    const color = findColor(clause);
    const at = findPosition(clause);
    const effects = findEffects(low);

    // Canvas changes.
    const dur = low.match(/(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds)\b/);
    if (/\b(background|canvas)\b/.test(low) && (color || dur)) {
      actions.push({ action: 'canvas', ...(color && /background/.test(low) ? { background: color } : {}), ...(dur && /duration|long|canvas/.test(low) ? { duration: Number(dur[1]) } : {}) });
      continue;
    }

    // Create.
    const create = low.match(/\b(add|create|draw|insert|put|place|make)\b/);
    const shapeM = low.match(SHAPE_WORDS);
    const textM = clause.match(/\b(?:text|title|label|caption|words?)\b[^"'“]*["'“]([^"'”]+)["'”]/i) ?? clause.match(/\b(?:add|write|type)\s+["'“]([^"'”]+)["'”]/i);
    if (create && textM) {
      const name = `Text ${++counter}`;
      actions.push({ action: 'create_text', text: textM[1], name, ...(color ? { color } : {}), ...(at ? { at } : {}) });
      last = name;
      actions.push(...effectActions(name, effects, doc));
      continue;
    }
    if (create && shapeM && (/\b(add|create|draw|insert|put|place)\b/.test(low) || /\b(a|an|one)\s/.test(low))) {
      const shape = ShapeSchema.parse(shapeM[1].replace(/\s+/g, ''));
      const size = /\b(small|tiny|little)\b/.test(low) ? 'small' : /\b(large|big|huge)\b/.test(low) ? 'large' : 'medium';
      const name = `${shapeM[1].replace(/\b\w/g, (c) => c.toUpperCase())} ${++counter}`;
      actions.push({ action: 'create_shape', shape, size, name, ...(color ? { color } : {}), ...(at ? { at } : {}) });
      last = name;
      actions.push(...effectActions(name, effects, doc));
      continue;
    }

    // Find what the clause is about: "the wheels", "my car", "it"…
    const guessed = guessTarget(clause, doc, selectedIds);
    const pronoun = /\b(it|them|this|that)\b/i.test(clause);
    const target: string | null = guessed ?? (pronoun ? (subject ?? last) : last);
    if (!target) continue;
    last = target;
    const words = ` ${low.replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ')} `;
    const mentionedGroup = doc.groups.find((g) => {
      const n = g.name.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
      return n.length > 0 && words.includes(` ${n} `);
    });
    subject = mentionedGroup?.name ?? (guessed ? target : subject);

    if (/\b(delete|remove)\b/.test(low)) {
      actions.push({ action: 'delete', target });
      continue;
    }
    const move = low.match(/\bmove\b.*?(?:from(?: the)? (left|right|top|bottom|center|centre|middle))?\s*(?:to|towards)(?: the)? (left|right|top|bottom|center|centre|middle)/);
    if (move) {
      const off = (w: string | undefined) => (w ? ((/^(left|right|top|bottom)$/.test(w) && /across|offscreen|off screen|off-screen/.test(low) ? `offscreen-${w}` : w) as PositionWord) : undefined);
      const from = off(move[1]);
      actions.push({ action: 'move', target, to: off(move[2]) ?? 'center', ...(from ? { from } : {}) });
      const rest = effects.filter((e) => !(e === 'spin' && /\bmove\b/.test(low) && !/\b(spin|rotat)/.test(low)));
      actions.push(...effectActions(target, rest, doc));
      continue;
    }
    if (color && /\b(make|turn|color|colour|change|set|paint)\b/.test(low)) actions.push({ action: 'update', target, color });
    else if (at && /\b(move|put|place|position)\b/.test(low)) actions.push({ action: 'update', target, at });
    actions.push(...effectActions(target, effects, doc));
  }
  return actions;
}

/** Longest phrase in the clause that resolves to existing layers. */
function guessTarget(clause: string, doc: GifDocument, selectedIds: readonly string[]): string | null {
  const words = clause
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !/^(the|a|an|my|of|it|and|to|from|make|let|please|uploaded|svg|with|in|on|at|its|their|them)$/.test(w));
  for (let len = Math.min(3, words.length); len >= 1; len--) {
    for (let i = 0; i + len <= words.length; i++) {
      const phrase = words.slice(i, i + len).join(' ');
      if (findEffects(phrase).length || /^(move|add|create|spin|rotate|left|right|top|bottom|center|centre|middle|color|colour|red|blue|green|yellow)$/.test(phrase)) continue;
      if (resolveTarget(doc, phrase, selectedIds, []).length) return phrase;
    }
  }
  if (/\b(it|this|that|them|selected|selection)\b/i.test(clause) && selectedIds.length) return 'selected';
  return null;
}

/**
 * Small models sometimes pick the wrong effect ("bounces" → spin). If the
 * request names effects and an animate action uses one that wasn't asked for,
 * swap in an asked-for effect the plan doesn't use yet.
 */
export function correctEffects(actions: AiAction[], request: string): AiAction[] {
  const asked = findEffects(request.toLowerCase());
  if (!asked.length) return actions;
  const used = new Set(actions.flatMap((a) => (a.action === 'animate' ? [a.effect] : [])));
  const unused = asked.filter((e) => !used.has(e));
  return actions.map((a) => {
    if (a.action !== 'animate' || asked.includes(a.effect) || a.effect === 'none') return a;
    const swap = unused.shift();
    return swap ? { ...a, effect: swap } : a;
  });
}

/**
 * Model + rules: if the model's plan is empty use the rules; otherwise keep the
 * model's plan (with effects checked against the request). Small models
 * sometimes return chatter without actions.
 */
export function choosePlan(modelActions: AiAction[], request: string, doc: GifDocument, selectedIds: readonly string[]): { actions: AiAction[]; source: 'model' | 'rules' | 'none' } {
  if (modelActions.length) return { actions: correctEffects(modelActions, request), source: 'model' };
  const rules = rulePlan(request, doc, selectedIds);
  return rules.length ? { actions: rules, source: 'rules' } : { actions: [], source: 'none' };
}
