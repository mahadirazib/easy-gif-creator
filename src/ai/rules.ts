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
import { DRAW_EFFECTS, SHAPES } from './schema';
import { resolvePosition, resolveTarget } from './execute';
import { fixTypos, maskQuotes, normPhrase, phraseMap, phraseRegex } from './text';
import { CREATE_VERBS, EFFECT_VOCAB, NOT_ICONS, OUTLINE_PHRASES, POSITION_VOCAB, REVERSE_WORDS, SHAPE_VOCAB } from './vocabulary';

// Word lists come from vocabulary.ts; these are the matchers built from them.
const SHAPE_OF = phraseMap(Object.entries(SHAPE_VOCAB).map(([k, e]) => [k as (typeof SHAPES)[number], e.say ?? []]));
const SHAPE_WORDS = phraseRegex(SHAPE_OF.keys(), '');
const EFFECT_OF = phraseMap(Object.entries(EFFECT_VOCAB).map(([k, e]) => [k as Effect, e.say ?? []]));
const EFFECT_WORDS = phraseRegex(EFFECT_OF.keys());
const POSITION_OF = new Map(Object.entries(POSITION_VOCAB).flatMap(([k, ps]) => ps.map((p) => [normPhrase(p), k as PositionWord] as const)));
const POS_WORDS = new RegExp(`\\b(?:in|at|to|on|near|into|towards?)(?: the)? (${phraseRegex(POSITION_OF.keys(), '').source})`);
const OUTLINE_WORDS = phraseRegex(OUTLINE_PHRASES);
const REVERSE = phraseRegex(REVERSE_WORDS, '');
const CREATE = new RegExp(`\\b(${CREATE_VERBS.join('|')})\\b`);

function effectFor(phrase: string, reverse: boolean): Effect | null {
  const e = EFFECT_OF.get(normPhrase(phrase)) ?? null;
  return e === 'spin' && reverse ? 'spinReverse' : e;
}

/** The clause without its effect and outline phrases, so "draw the lines" or "only strokes" can't create a line. */
function withoutEffects(low: string): string {
  return low.replace(EFFECT_WORDS, ' ').replace(OUTLINE_WORDS, ' ').replace(/\s+/g, ' ').trim();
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
  return m ? POSITION_OF.get(normPhrase(m[1])) : undefined;
}

function findEffects(text: string): Effect[] {
  const out: Effect[] = [];
  const reverse = REVERSE.test(text);
  for (const m of text.toLowerCase().matchAll(EFFECT_WORDS)) {
    const e = effectFor(m[0], reverse);
    if (e && !out.includes(e)) out.push(e);
  }
  return out;
}

/** Effects become `animate` actions; a second looping effect becomes keyframes (a layer has one preset). */
function effectActions(target: string, effects: Effect[], doc: Pick<GifDocument, 'duration'>): AiAction[] {
  const out: AiAction[] = [];
  let preset = false;
  for (const e of effects) {
    // Fades and line drawing combine with a preset; only one looping preset per layer.
    const combines = e === 'fadeIn' || e === 'fadeOut' || (DRAW_EFFECTS as readonly string[]).includes(e);
    if (combines || !preset) {
      out.push({ action: 'animate', target, effect: e });
      if (!combines) preset = true;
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
    .split(new RegExp(`(?:[.;!?]|,?\\s+then\\s+|,\\s*and\\s+|\\s+and\\s+(?=(?:${[...CREATE_VERBS, 'move', 'rotate', 'spin', 'delete', 'remove', 'animate'].join('|')})\\b))`, 'i'))
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Unquoted text after "add the text …" / "a title saying …", up to a position or the end. */
const UNQUOTED_TEXT = /\b(?:add|write|type|put|insert|create)\s+(?:a |the |some )?(?:text|title|label|caption|heading|words?)\s+(?:saying\s+|that says\s+|reading\s+)?(.+?)(?=\s+(?:at|in|on|to)\s+(?:the\s+)?(?:center|centre|middle|top|bottom|left|right)\b|\s+in\s+[a-z]+$|$)/i;

export function rulePlan(request: string, doc: GifDocument, selectedIds: readonly string[]): AiAction[] {
  // Quoted text is masked so "Spin to Win!" can't add a spin or split the clause at "!".
  const { masked, quotes } = maskQuotes(fixTypos(request));
  const actions: AiAction[] = [];
  let last: string | null = null; // most recently mentioned target
  let subject: string | null = null; // the "thing" talked about: a group like "car" rather than its wheels
  let counter = 0;
  for (const clause of clauses(masked)) {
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

    // Create. Effect / outline phrases are taken out first ("draw the lines" animates, it doesn't add a line).
    const rest = withoutEffects(low);
    const create = rest.match(CREATE);
    const shapeM = rest.match(SHAPE_WORDS);
    const outline = OUTLINE_WORDS.test(low);
    OUTLINE_WORDS.lastIndex = 0;
    const quoteM = clause.match(/"#q(\d+)"/);
    const quoted = quoteM ? quotes[Number(quoteM[1])] : undefined;
    // `make "Sale" red` edits an existing layer; `make a "Sale" text` / `add "Sale"` creates one.
    const editsExisting = quoted !== undefined && !!resolveTarget(doc, quoted, selectedIds, []).length && !/\b(add|create|write|type|insert)\b/.test(low);
    const text = quoted !== undefined && !editsExisting ? quoted : !quoteM ? clause.match(UNQUOTED_TEXT)?.[1]?.trim() : undefined;
    if (create && text) {
      const name = text.length > 24 ? text.slice(0, 24) : text;
      counter++;
      actions.push({ action: 'create_text', text, name, ...(color ? { color } : {}), ...(at ? { at } : {}) });
      last = name;
      actions.push(...effectActions(name, effects, doc));
      continue;
    }
    // "a tree icon", or any object that isn't a built-in shape ("draw a tree", "add a house"): the icon library.
    const icon = create && (findIcon(rest) ?? (!shapeM ? findObject(rest) : null));
    if (icon) {
      const name = icon.replace(/\b\w/g, (c) => c.toUpperCase());
      const size = /\b(small|tiny|little)\b/.test(low) ? 'small' : /\b(large|big|huge)\b/.test(low) ? 'large' : undefined;
      counter++;
      actions.push({ action: 'create_icon', icon, name, ...(color ? { color } : {}), ...(size ? { size } : {}), ...(at ? { at } : {}), ...(outline ? { outline: true } : {}) });
      last = name;
      actions.push(...effectActions(name, effects, doc));
      continue;
    }
    if (create && shapeM && (/\b(add|create|draw|insert|put|place|generate|include)\b/.test(rest) || /\b(a|an|one)\s/.test(rest))) {
      const shape = SHAPE_OF.get(normPhrase(shapeM[0]))!;
      const word = normPhrase(shapeM[0]).replace(/(es|s)$/, '');
      const size = /\b(small|tiny|little)\b/.test(low) ? 'small' : /\b(large|big|huge)\b/.test(low) ? 'large' : 'medium';
      const name = `${word.replace(/\b\w/g, (c) => c.toUpperCase())} ${++counter}`;
      actions.push({ action: 'create_shape', shape, size, name, ...(color ? { color } : {}), ...(at ? { at } : {}), ...(outline ? { outline: true } : {}) });
      last = name;
      actions.push(...effectActions(name, effects, doc));
      continue;
    }

    // Find what the clause is about: "the wheels", "my car", "it"…
    const guessed = quoted !== undefined && editsExisting ? quoted : guessTarget(clause, doc, selectedIds);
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
      const to = off(move[2]) ?? 'center';
      const via = pathVia(low, from, to, doc);
      actions.push({ action: 'move', target, to, ...(from ? { from } : {}), ...(via ? { via } : {}) });
      const rest = effects.filter((e) => !(e === 'spin' && /\bmove\b/.test(low) && !/\b(spin|rotat)/.test(low)));
      actions.push(...effectActions(target, rest, doc));
      continue;
    }
    if (outline || /\b(fill it|filled|solid fill|add (?:a |the )?fill)\b/.test(low)) actions.push({ action: 'update', target, outline, ...(color ? { color } : {}) });
    else if (color && /\b(make|turn|color|colour|change|set|paint)\b/.test(low)) actions.push({ action: 'update', target, color });
    else if (at && /\b(move|put|place|position)\b/.test(low)) actions.push({ action: 'update', target, at });
    actions.push(...effectActions(target, effects, doc));
  }
  return actions;
}

const ADJECTIVES = /^(small|tiny|little|large|big|huge|medium|new|nice|cute|simple|cool|beautiful|pretty|single|another|bright|dark|light|thin|thick|bold|my|me|us|please|then|and|very|really|quick|simple)$/;

/**
 * "draw a tree at the center" → "tree": the object after a create verb and an
 * article, without colours and adjectives. Null for built-in shapes, text and
 * words in NOT_ICONS ("add background music" must stay a refusal).
 */
function findObject(rest: string): string | null {
  const verbs = CREATE_VERBS.join('|');
  const m = rest.match(new RegExp(`\\b(?:${verbs})\\s+(?:me\\s+|us\\s+)?(?:an?|the|one|some|two|three)\\s+((?:[a-z]+\\s+){0,3}?[a-z]+)(?=\\s+(?:at|in|on|to|that|which|who|with|and|near|from|for|over|under|above|below|beside|next|inside|then)\\b|\\s*,|\\s*$)`));
  if (!m) return null;
  const words = m[1].split(' ').filter((w) => !ADJECTIVES.test(w) && !(w.length > 2 && parseColor(w)));
  if (!words.length || words.some((w) => NOT_ICONS.includes(w)) || SHAPE_OF.has(words.join(' '))) return null;
  return words.slice(-2).join(' ');
}

/** "add a red rocket icon" → "rocket"; "an icon of a shopping cart" → "shopping cart". */
function findIcon(low: string): string | null {
  const skip = /^(add|create|draw|insert|put|place|make|write|a|an|the|some|small|tiny|little|large|big|huge|medium|new|nice|cute|simple|me|us|please|then|and)$/;
  for (const re of [/\bicons? (?:of|for|showing) (?:an? |the )?([a-z]+(?: [a-z]+)?)/, /\b((?:[a-z]+ ){0,3}[a-z]+) icons?\b/]) {
    const m = low.match(re);
    const words = m ? m[1].split(' ').filter((w) => !skip.test(w) && !(w.length > 2 && parseColor(w))) : [];
    if (words.length) return words.slice(-2).join(' ');
  }
  return null;
}

/** In-between points for "in an arc" / "zigzag" moves (centre px, like the executor expects). */
function pathVia(low: string, from: PositionWord | undefined, to: PositionWord, doc: GifDocument): ({ x: number; y: number } | PositionWord)[] | undefined {
  const arc = /\b(arc|curve|curved|hop|jump over|rainbow)\b/.test(low);
  const zig = /\b(zig ?zag|zig-zag|wave|wavy|snake)\b/.test(low);
  if (!arc && !zig) return undefined;
  const p = (w: PositionWord | undefined) => (w ? resolvePosition(w, doc, 0, 0) : { x: doc.width / 2, y: doc.height / 2 });
  const a = p(from);
  const b = p(to);
  const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  const lerp = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  if (arc) {
    const m = lerp(0.5);
    return [horizontal ? { x: Math.round(m.x), y: Math.round(Math.max(doc.height * 0.1, Math.min(a.y, b.y) - doc.height * 0.3)) } : { x: Math.round(Math.max(doc.width * 0.1, Math.min(a.x, b.x) - doc.width * 0.3)), y: Math.round(m.y) }];
  }
  const amp = (horizontal ? doc.height : doc.width) * 0.15;
  return [0.2, 0.4, 0.6, 0.8].map((t, i) => {
    const q = lerp(t);
    const d = i % 2 ? amp : -amp;
    return horizontal ? { x: Math.round(q.x), y: Math.round(q.y + d) } : { x: Math.round(q.x + d), y: Math.round(q.y) };
  });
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
  const asked: Effect[] = findEffects(maskQuotes(fixTypos(request)).masked.toLowerCase()).filter((e) => e !== 'none');
  if (!asked.length) return actions;
  const combines = (e: Effect) => e === 'fadeIn' || e === 'fadeOut' || (DRAW_EFFECTS as readonly string[]).includes(e);
  if (!actions.some((a) => a.action === 'animate')) {
    // The model created something but forgot the effects: animate what it created (one preset + any fades / line drawing).
    const made = [...actions].reverse().find(isCreate);
    const name = made && (made.action === 'create_text' ? (made.name ?? made.text.slice(0, 24)) : made.action === 'create_icon' ? (made.name ?? made.icon.replace(/\b\w/g, (c) => c.toUpperCase())) : made.name);
    if (!name) return actions;
    const firstPreset = asked.find((e) => !combines(e));
    return [...actions, ...asked.filter((e) => combines(e) || e === firstPreset).map((effect): AiAction => ({ action: 'animate', target: name, effect }))];
  }
  const used = new Set(actions.flatMap((a) => (a.action === 'animate' ? [a.effect] : [])));
  const unused = asked.filter((e) => !used.has(e));
  const out = actions.map((a) => {
    if (a.action !== 'animate' || asked.includes(a.effect) || a.effect === 'none') return a;
    const swap = unused.shift();
    return swap ? { ...a, effect: swap } : a;
  });
  // A requested fade or line drawing the model left out: add it to the layer it animated.
  const target = out.find((a): a is Extract<AiAction, { action: 'animate' }> => a.action === 'animate')?.target;
  const now = new Set(out.flatMap((a) => (a.action === 'animate' ? [a.effect] : [])));
  for (const e of asked) if (target && combines(e) && !now.has(e)) out.push({ action: 'animate', target, effect: e });
  return out;
}

/** Words that ask for each keyframed property; keyframes nobody asked for are copied from the few-shot examples. */
const PROPERTY_WORDS: Record<string, RegExp> = {
  x: /\b(move|moves|moving|left|right|across|slide|arc|path|position|horizontal|x|zig|zag|wave|curve|go|goes|travel|fly|flies|jump|bob|bounce)/,
  y: /\b(move|moves|moving|up|down|top|bottom|rise|fall|drop|arc|path|position|vertical|y|zig|zag|wave|curve|go|goes|travel|fly|flies|jump|bob|hover|float|bounce)/,
  scale: /\b(pulse|pulsing|grow|grows|shrink|scale|size|bigger|smaller|larger|zoom|pop|beat|throb|heart|double|half|[0-9.]+ ?x\b)/,
  rotation: /\b(rotat|spin|turn|tilt|swing|degree|angle|rock|twist|flip|°)/,
  opacity: /\b(fade|blink|opacity|appear|disappear|transparent|visible|invisible|flash|flicker|hide|show)/,
  color: /\b(colou?r|turn|change|red|blue|green|yellow|orange|purple|pink|white|black|gr[ae]y|gold|teal|navy|cyan|magenta|lime|#[0-9a-f]{3,6})/,
  drawStart: /\b(draw|drawn|outline|trace|erase|sketch|line)/,
  drawEnd: /\b(draw|drawn|outline|trace|erase|sketch|line)/,
};

/** Removes keyframes for properties the request never mentions (small models copy them from the examples). */
export function dropUnaskedKeyframes(actions: AiAction[], request: string): AiAction[] {
  const low = maskQuotes(fixTypos(request)).masked.toLowerCase();
  return actions.filter((a) => a.action !== 'keyframes' || PROPERTY_WORDS[a.property].test(low));
}

type Create = Extract<AiAction, { action: 'create_shape' | 'create_text' | 'create_icon' }>;
const isCreate = (a: AiAction): a is Create => a.action === 'create_shape' || a.action === 'create_text' || a.action === 'create_icon';

/**
 * Cross-checks what the model creates against what the request literally asks
 * for. Small models copy the few-shot examples (an extra circle, "bottom"
 * instead of "center", a shape instead of quoted text), while the keyword rules
 * read "add "70% Off" at the center" exactly. Returns null when the two
 * disagree on what to create, so the rules plan is used instead.
 */
function alignCreates(model: AiAction[], rules: AiAction[], request: string): AiAction[] | null {
  const wanted = rules.filter(isCreate);
  if (!wanted.length) return model;
  const made = model.filter(isCreate);
  if (made.length !== wanted.length) return /\b(two|three|four|five|six|seven|eight|nine|ten|several|some|many|few|\d+)\b/i.test(maskQuotes(request).masked) ? model : null;
  if (made.some((m, i) => m.action !== wanted[i].action)) return null;
  let i = 0;
  return model.map((a) => {
    if (!isCreate(a)) return a;
    const r = wanted[i++];
    const out: Create = { ...a, ...(r.at ? { at: r.at } : {}), ...(r.color ? { color: r.color } : {}), ...('outline' in r && r.outline ? { outline: true } : {}) } as Create;
    if (out.action === 'create_shape' && r.action === 'create_shape') out.shape = r.shape;
    // The user's exact text; the old text stays as the name so later actions still find the layer.
    if (out.action === 'create_text' && r.action === 'create_text' && out.text !== r.text) return { ...out, text: r.text, name: out.name ?? out.text.slice(0, 24) };
    return out;
  });
}

/**
 * Model + rules: if the model's plan is empty use the rules; otherwise keep the
 * model's plan (with effects checked against the request). Small models
 * sometimes return chatter without actions.
 */
export function choosePlan(modelActions: AiAction[], request: string, doc: GifDocument, selectedIds: readonly string[]): { actions: AiAction[]; source: 'model' | 'rules' | 'none' } {
  const rules = rulePlan(request, doc, selectedIds);
  if (modelActions.length) {
    const aligned = alignCreates(modelActions, rules, request);
    if (aligned) {
      const cleaned = dropUnaskedKeyframes(aligned, request);
      if (cleaned.length) return { actions: correctEffects(cleaned, request), source: 'model' };
    }
  }
  return rules.length ? { actions: rules, source: 'rules' } : { actions: [], source: 'none' };
}
