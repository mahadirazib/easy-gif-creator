# ai-training: optional LoRA fine-tuning for the AI assistant

The app works without this folder. The default model (SmolLM2-360M-Instruct) gets few-shot examples, and its output goes through JSON repair, schema validation and a keyword fallback. A fine-tuned model is optional. It's for higher accuracy, or for dropping the few-shot examples so replies come back faster.

This folder is not part of the React build: nothing in `src/` imports it, and `tsc` / Vite don't include it.

```
ai-training/
  generate_dataset.mjs   Synthetic dataset → data/train.jsonl, data/val.jsonl (chat format)
  src/generate.ts        The templates; uses the app's own schema, prompt, context and executor
  train_lora.py          LoRA fine-tune (PEFT, or Unsloth with --unsloth), then merges the adapter
  export_onnx.py         Merged model → ONNX + q8 / q4 / q4f16 in the layout Transformers.js loads
  requirements.txt       Python deps for training and export
```

## Quickest route: Google Colab (free GPU)

1. `npm run ai:colab` builds `ai-training/ai-training-colab.zip` (fresh data + scripts + `colab_train.ipynb`).
2. In Colab: **File → Upload notebook** → `ai-training/colab_train.ipynb`, **Runtime → Change runtime type → T4 GPU**, **Run all**, and upload the zip when asked.
3. Unzip the downloaded `easy-motion-lora.zip` into `public/models/` (replacing the shipped model). It is the app's default model, so nothing else needs changing.

**Kaggle** (2× T4, runs in the background, usually faster): `npm run ai:kaggle` builds `ai-training/ai-training-kaggle.zip`; upload it as a private Dataset, import `ai-training/kaggle_train.ipynb` as a notebook, set Accelerator → GPU T4 x2 and Internet → On, add the dataset as input, then **Save Version → Save & Run All**. The model is `easy-motion-lora.zip` in the version's Output tab.

Run the scripts as files (`!python train_lora.py ...`). If you paste them into a cell instead, they ignore Jupyter's extra arguments.

## 1. Generate data (Node, uses the project's dev dependencies)

```bash
node ai-training/generate_dataset.mjs --count 6000 --seed 42
```

Every example is:

- a random canvas: sizes, shapes, text, and sometimes an imported "SVG" group with round parts tagged as wheels;
- a natural-language request;
- the exact target JSON.

The templates follow the app's animation priority: **presets first** ("swing" → wiggle, "hover" → float, "pop in" → zoomIn), **keyframes / multi-point moves only when no preset fits** (exact counts, angles, colours, arcs, zigzags), and **refusals** for what the editor can't do (sound, 3D, filters…), where the reply explains and the impossible part is left out. There are also icon (`create_icon`) and line-drawing (`drawOn`, `drawOff`, `drawOnOff`, `trace`, `drawEnd` keyframes) examples. Icons are validated with a stand-in drawing (the real icons come from the app's icon library at runtime).

The script runs each target through the app's `parsePlan` + `executePlan` and drops anything that wouldn't apply cleanly, so the data can't drift from the real schema. To teach new phrasing, add templates in `src/generate.ts`.

## 2. Fine-tune (Python, GPU recommended)

```bash
python -m venv .venv && . .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r ai-training/requirements.txt
python ai-training/train_lora.py --base HuggingFaceTB/SmolLM2-360M-Instruct --data ai-training/data --out ai-training/out/smollm2-motion
```

- Loss is computed on the assistant answer only.
- At the end the script prints the valid-JSON and exact-match rates on validation examples.
- It writes `out/.../adapter` (the LoRA) and `out/.../merged` (base + LoRA).
- Takes about 15–30 min on one consumer GPU.
- `--base onnx-community/Qwen2.5-0.5B-Instruct` also works. Use the original `Qwen/Qwen2.5-0.5B-Instruct` weights for training.

## 3. Export for the browser

```bash
python ai-training/export_onnx.py --model ai-training/out/smollm2-motion/merged --dest public/models/easy-motion-lora
```

Produces `onnx/model_quantized.onnx` (WASM), `model_q4.onnx` and `model_q4f16.onnx` (WebGPU), plus the tokenizer and config.

## 4. Use it in the app

Choose one:

- **Self-hosted (the shipped default):** the folder `public/models/easy-motion-lora/` is served as `/models/easy-motion-lora/` and listed first in `AI_MODELS` (`src/ai/models.ts`) as *Easy Motion AI*, with `fewShots: 0` because training used no examples. Its `.onnx` files are in Git LFS (`.gitattributes`). Replacing the folder with a newly trained export updates the default model.
- **Another model:** add an entry to `AI_MODELS`, with an id that is either `/models/<folder>` or a Hugging Face repo id. Users pick models from that list; the choice is stored in localStorage (`easy-motion-creator:ai-model`).

## Hooks in the app

| What | Where |
| --- | --- |
| Action schema (what the model may output) | `src/ai/schema.ts` |
| System prompt + few-shots (identical in training) | `src/ai/prompt.ts` |
| Canvas → text context (identical in training) | `src/ai/context.ts` |
| Model list, dtypes, few-shot count | `src/ai/models.ts` |
| Worker (Transformers.js, WebGPU → WASM fallback) | `src/workers/ai.worker.ts` |

If you change the schema or the prompt, regenerate the data and retrain: the tuned model learns the exact format.
