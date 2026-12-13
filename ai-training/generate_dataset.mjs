#!/usr/bin/env node
/**
 * Writes ai-training/data/train.jsonl and val.jsonl (chat format) for LoRA
 * fine-tuning. Uses Vite's SSR module loader to run the app's TypeScript
 * (schema, prompt, context, executor) directly, so there's no second copy of
 * the schema to keep in sync.
 *
 *   node ai-training/generate_dataset.mjs --count 6000 --seed 42 --val 0.05
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { JSDOM } from 'jsdom';

// Icons are validated through the app's SVG importer, which needs a DOMParser.
globalThis.DOMParser = new JSDOM('').window.DOMParser;

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
};
const count = Number(arg('count', 6000));
const seed = Number(arg('seed', 42));
const valShare = Number(arg('val', 0.05));
const outDir = resolve(arg('out', resolve(here, 'data')));

const server = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const { generate } = await server.ssrLoadModule('/ai-training/src/generate.ts');
  const { examples, rejected } = generate(count, seed);
  const nVal = Math.max(1, Math.round(examples.length * valShare));
  const val = examples.slice(0, nVal);
  const train = examples.slice(nVal);
  mkdirSync(outDir, { recursive: true });
  const toJsonl = (xs) => xs.map((x) => JSON.stringify(x)).join('\n') + '\n';
  writeFileSync(resolve(outDir, 'train.jsonl'), toJsonl(train));
  writeFileSync(resolve(outDir, 'val.jsonl'), toJsonl(val));
  console.log(`wrote ${train.length} train + ${val.length} val examples to ${outDir} (${rejected} draws rejected by validation)`);
  console.log('\nsample:\n' + JSON.stringify(train[0], null, 2));
} finally {
  await server.close();
}
