/**
 * Everything a request needs between "user typed text" and "document changed".
 * Loaded with import() the first time AI is enabled, so zod and the AI code
 * stay out of the main bundle while AI is off.
 */
import type { GifDocument } from '../types/document';
import { buildContext, contextToText } from './context';
import { executePlan, iconKey, type ExecResult } from './execute';
import { loadCatalog, loadIconSvg, loadNames, searchIcons } from '../lib/icons';
import type { AiAction } from './schema';
import { parsePlan } from './parse';
import { buildMessages, type ChatMessage } from './prompt';

/** System prompt + few-shot examples: identical for every request, so the worker caches them. */
export function staticPrefix(fewShots: number): ChatMessage[] {
  return buildMessages('', '', [], fewShots).slice(0, 1 + 2 * fewShots);
}
import { choosePlan } from './rules';
import { fixTypos } from './text';

export function prepareMessages(doc: GifDocument, selectedIds: readonly string[], request: string, history: { user: string; answer: string }[], fewShots: number): ChatMessage[] {
  // The model sees "wiggle" even when the user typed "wigle".
  return buildMessages(contextToText(buildContext(doc, selectedIds)), fixTypos(request), history, fewShots);
}

export interface PipelineResult extends ExecResult {
  reply: string;
  warnings: string[];
  source: 'model' | 'rules' | 'none';
  /** The model answered with no actions on purpose (a refusal / explanation), rather than broken ones. */
  declined: boolean;
}

/**
 * Finds every create_icon in the icon library (public/icons): the best name
 * match across the sets, in set order (Lucide's outline icons first, which
 * also draw on nicely). "red rocket ship" falls back to its last words.
 * Returns SVG markup in currentColor, keyed by iconKey().
 */
export async function resolveIcons(actions: AiAction[]): Promise<Record<string, string>> {
  const wanted = [...new Set(actions.flatMap((a) => (a.action === 'create_icon' ? [iconKey(a.icon)] : [])))].filter(Boolean);
  if (!wanted.length) return {};
  const out: Record<string, string> = {};
  try {
    const cat = await loadCatalog();
    const lists = await Promise.all(cat.sets.map(async (s) => ({ prefix: s.prefix, names: await loadNames(s.prefix) })));
    for (const key of wanted) {
      const words = key.split('-');
      const tries = [key, key.replace(/s$/, ''), ...words.map((_, i) => words.slice(i + 1).join('-'))].filter(Boolean);
      for (const q of tries) {
        const hit = searchIcons(q, lists, 1)[0];
        if (hit && hit.score < 4000) {
          out[key] = await loadIconSvg(hit);
          break;
        }
      }
    }
  } catch {
    // The icon library isn't available (e.g. not built): create_icon reports "no icon found".
  }
  return out;
}

/** Parses model output (falling back to the keyword parser), looks up icons and applies it to `doc`. */
export async function applyModelOutput(raw: string, request: string, doc: GifDocument, selectedIds: readonly string[]): Promise<PipelineResult> {
  const parsed = parsePlan(raw);
  const { actions, source } = choosePlan(parsed.plan.actions, request, doc, selectedIds);
  const result = executePlan(doc, actions, selectedIds, { icons: await resolveIcons(actions) });
  return { ...result, reply: parsed.plan.reply, warnings: source === 'model' ? parsed.warnings : [], source, declined: parsed.plan.actions.length === 0 && parsed.warnings.length === 0 };
}
