/**
 * Turns raw model text into a validated plan: find the JSON, repair the usual
 * small-model mistakes, then validate each action separately so one bad action
 * doesn't throw away the good ones.
 */
import { ActionSchema, normalizeActionShape, type AiAction, type AiPlan } from './schema';

/** The first balanced {...} or [...] block (ignores code fences and chatter around it). */
export function extractJson(text: string): string | null {
  const s = text.replace(/```(?:json)?/gi, '');
  const start = s.search(/[[{]/);
  if (start < 0) return null;
  const stack: string[] = [];
  let inStr: string | null = null;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === inStr) inStr = null;
      continue;
    }
    if (c === '"' || c === "'") inStr = c;
    else if (c === '{' || c === '[') stack.push(c === '{' ? '}' : ']');
    else if (c === '}' || c === ']') {
      stack.pop();
      if (stack.length === 0) return s.slice(start, i + 1);
    }
  }
  // Truncated output: close what's open.
  return s.slice(start) + (inStr ? inStr : '') + stack.reverse().join('');
}

/** Best-effort fixes: single quotes, unquoted keys, trailing commas, comments, Python literals. */
export function repairJson(text: string): string {
  let out = '';
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === '\\') {
        out += c + (text[i + 1] ?? '');
        i++;
        continue;
      }
      if (c === '"') inStr = false;
      if (c === '\n') {
        out += '\\n';
        continue;
      }
      out += c;
      continue;
    }
    if (c === '"') {
      inStr = true;
      out += c;
      continue;
    }
    if (c === "'") {
      // Single-quoted string → double-quoted.
      let j = i + 1;
      let body = '';
      while (j < text.length && text[j] !== "'") {
        if (text[j] === '"') body += '\\"';
        else if (text[j] === '\\') {
          // \' is not a JSON escape: keep the quote, drop the backslash.
          body += text[j + 1] === "'" ? "'" : text[j] + (text[j + 1] ?? '');
          j++;
        } else body += text[j];
        j++;
      }
      out += `"${body}"`;
      i = j;
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    out += c;
  }
  return out
    .replace(/([{,]\s*)([A-Za-z_][\w-]*)\s*:/g, '$1"$2":') // unquoted keys
    .replace(/,\s*([}\]])/g, '$1') // trailing commas
    .replace(/\bTrue\b/g, 'true')
    .replace(/\bFalse\b/g, 'false')
    .replace(/\bNone\b/g, 'null')
    .replace(/("\s*):\s*(?!true\b|false\b|null\b)([A-Za-z_][\w-]*)\s*(?=[,}\]])/g, '$1:"$2"') // bare word values ("at":P)
    .replace(/}\s*{/g, '},{'); // missing commas between objects
}

/** Every top-level JSON block in the text, in order. */
export function extractAllJson(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  for (let i = 0; i < 50; i++) {
    const block = extractJson(rest);
    if (block === null) break;
    out.push(block);
    const at = rest.indexOf(block);
    if (at < 0) break;
    rest = rest.slice(at + block.length);
  }
  return out;
}

function parseBlock(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    try {
      return JSON.parse(repairJson(json));
    } catch {
      return undefined;
    }
  }
}

export function parseLoose(text: string): unknown {
  const json = extractJson(text);
  if (json === null) return null;
  try {
    return JSON.parse(json);
  } catch {
    try {
      return JSON.parse(repairJson(json));
    } catch {
      return null;
    }
  }
}

export interface ParsedPlan {
  plan: AiPlan;
  /** Why some actions were dropped (shown in the chat). */
  warnings: string[];
  /** True when JSON was found at all. */
  foundJson: boolean;
}

/** Validates model output. Accepts `{reply, actions}`, a bare action array or a single action. */
export function parsePlan(text: string): ParsedPlan {
  const raw = parseLoose(text);
  const warnings: string[] = [];
  if (raw === null || raw === undefined) return { plan: { reply: '', actions: [] }, warnings: ['No JSON found in the model output.'], foundJson: false };
  let reply = '';
  let list: unknown[] = [];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === 'object') {
    // Top-level keys are matched case-insensitively ("Actions", "Reply" happen).
    const o = Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k.toLowerCase(), v]));
    if (Array.isArray(o.actions)) list = o.actions;
    else if (o.action || o.type) list = [o];
    if (typeof o.reply === 'string') reply = o.reply;
    else if (typeof o.message === 'string') reply = o.message;
  }
  // A model that wrote {"reply":…} and then the actions as separate objects.
  if (list.length === 0) {
    for (const block of extractAllJson(text.replace(/```(?:json)?/gi, '')).slice(1)) {
      const v = parseBlock(block);
      if (v && typeof v === 'object' && !Array.isArray(v) && ('action' in v || 'type' in v)) list.push(v);
      else if (Array.isArray(v)) list.push(...v);
    }
  }
  const actions: AiAction[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    let candidate = normalizeActionShape(item);
    let r = ActionSchema.safeParse(candidate);
    // Drop bad optional fields one at a time (e.g. "at":"P") rather than the whole action.
    for (let tries = 0; !r.success && tries < 4 && candidate && typeof candidate === 'object'; tries++) {
      const key = r.error.issues[0]?.path[0];
      if (typeof key !== 'string' || REQUIRED.has(key)) break;
      const { [key]: dropped, ...rest } = candidate as Record<string, unknown>;
      warnings.push(`Ignored an invalid "${key}" value (${JSON.stringify(dropped)}).`);
      candidate = rest;
      r = ActionSchema.safeParse(candidate);
    }
    if (r.success) {
      const key = JSON.stringify(r.data);
      if (seen.has(key)) continue; // repetition loops
      seen.add(key);
      actions.push(r.data);
    } else warnings.push(`Skipped an invalid action (${describeIssue(r.error.issues[0])}).`);
  }
  return { plan: { reply: reply.trim(), actions }, warnings, foundJson: true };
}

/** Fields an action can't do without. */
const REQUIRED = new Set(['action', 'target', 'shape', 'text', 'effect', 'to', 'property', 'frames']);

function describeIssue(issue: { path: PropertyKey[]; message: string } | undefined): string {
  if (!issue) return 'unknown problem';
  return `${issue.path.map(String).join('.') || 'action'}: ${issue.message}`;
}
