/**
 * Everything a request needs between "user typed text" and "document changed".
 * Loaded with import() the first time AI is enabled, so zod and the AI code
 * stay out of the main bundle while AI is off.
 */
import type { GifDocument } from '../types/document';
import { buildContext, contextToText } from './context';
import { executePlan, type ExecResult } from './execute';
import { parsePlan } from './parse';
import { buildMessages, type ChatMessage } from './prompt';

/** System prompt + few-shot examples: identical for every request, so the worker caches them. */
export function staticPrefix(fewShots: number): ChatMessage[] {
  return buildMessages('', '', [], fewShots).slice(0, 1 + 2 * fewShots);
}
import { choosePlan } from './rules';

export function prepareMessages(doc: GifDocument, selectedIds: readonly string[], request: string, history: { user: string; answer: string }[], fewShots: number): ChatMessage[] {
  return buildMessages(contextToText(buildContext(doc, selectedIds)), request, history, fewShots);
}

export interface PipelineResult extends ExecResult {
  reply: string;
  warnings: string[];
  source: 'model' | 'rules' | 'none';
}

/** Parses model output (falling back to the keyword parser) and applies it to `doc`. */
export function applyModelOutput(raw: string, request: string, doc: GifDocument, selectedIds: readonly string[]): PipelineResult {
  const parsed = parsePlan(raw);
  const { actions, source } = choosePlan(parsed.plan.actions, request, doc, selectedIds);
  const result = executePlan(doc, actions, selectedIds);
  return { ...result, reply: parsed.plan.reply, warnings: source === 'model' ? parsed.warnings : [], source };
}
