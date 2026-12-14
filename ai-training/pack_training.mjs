#!/usr/bin/env node
/**
 * Builds the upload bundle for a cloud GPU: the training scripts, that
 * platform's notebook and freshly generated data.
 *
 *   npm run ai:kaggle   → ai-training/ai-training-kaggle.zip (kaggle_train.ipynb)
 *   npm run ai:colab    → ai-training/ai-training-colab.zip  (colab_train.ipynb)
 *   (add e.g. -- --count 8000 for more examples)
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const stage = join(here, 'out', 'colab-kit');
const target = process.argv[2];
if (target !== 'kaggle' && target !== 'colab') throw new Error('usage: node ai-training/pack_training.mjs kaggle|colab [generator options]');
const notebook = `${target}_train.ipynb`;
const zip = join(here, `ai-training-${target}.zip`);
const extra = process.argv.slice(3);

execFileSync(process.execPath, [join(here, 'generate_dataset.mjs'), ...extra], { stdio: 'inherit', cwd: resolve(here, '..') });

rmSync(stage, { recursive: true, force: true });
mkdirSync(join(stage, 'data'), { recursive: true });
for (const f of ['train_lora.py', 'export_onnx.py', 'requirements.txt', notebook]) cpSync(join(here, f), join(stage, f));
for (const f of ['train.jsonl', 'val.jsonl']) cpSync(join(here, 'data', f), join(stage, 'data', f));

rmSync(zip, { force: true });
const files = ['train_lora.py', 'export_onnx.py', 'requirements.txt', notebook, 'data'];
// Windows' bsdtar and macOS tar write zips with -a; elsewhere use zip.
try {
  // On Windows, call System32's bsdtar: Git Bash's GNU tar can't write zips and reads "C:" as a host.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  execFileSync(tar, ['-a', '-c', '-f', zip, ...files], { cwd: stage, stdio: 'pipe' });
  if (!existsSync(zip)) throw new Error('tar wrote no zip');
} catch {
  execFileSync('zip', ['-q', '-r', zip, ...files], { cwd: stage, stdio: 'inherit' });
}
rmSync(stage, { recursive: true, force: true });
const next = {
  kaggle: 'upload it as a private Kaggle Dataset, import kaggle_train.ipynb as a notebook (GPU T4 x2, Internet on, dataset as input), Save & Run All.',
  colab: 'open colab_train.ipynb in Colab (File → Upload notebook), pick a T4 GPU, Run all, upload this zip when asked.',
};
console.log(`
${zip}
Next: ${next[target]}`);
