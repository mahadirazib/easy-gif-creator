"""
LoRA fine-tune of a small instruct model on the synthetic action dataset.

    python ai-training/train_lora.py \
        --base HuggingFaceTB/SmolLM2-360M-Instruct \
        --data ai-training/data --out ai-training/out/smollm2-motion

Writes:
    <out>/adapter/   the LoRA adapter (small, shareable)
    <out>/merged/    base + adapter merged into a normal HF model (input for export_onnx.py)

Uses Unsloth when installed (`--unsloth`, faster, less VRAM), plain PEFT
otherwise. A 360M model trains in ~15-30 min on a single consumer GPU
(6000 examples, 2 epochs); CPU works but is slow.
"""
import argparse
import json
import math
import random
from pathlib import Path

import torch
from datasets import load_dataset
from peft import LoraConfig, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer, DataCollatorForSeq2Seq, Trainer, TrainingArguments


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--base", default="HuggingFaceTB/SmolLM2-360M-Instruct")
    p.add_argument("--data", default="ai-training/data")
    p.add_argument("--out", default="ai-training/out/smollm2-motion")
    p.add_argument("--epochs", type=float, default=2)
    p.add_argument("--lr", type=float, default=2e-4)
    p.add_argument("--batch", type=int, default=8)
    p.add_argument("--grad-accum", type=int, default=2)
    p.add_argument("--rank", type=int, default=16)
    p.add_argument("--alpha", type=int, default=32)
    p.add_argument("--max-len", type=int, default=1536)
    p.add_argument("--resume", action="store_true", help="continue from the newest checkpoint in <out>/checkpoints (after a disconnect)")
    p.add_argument("--save-steps", type=int, default=100, help="save a checkpoint every N steps (a disconnect loses at most this much)")
    p.add_argument("--no-checkpointing", action="store_true", help="faster, but needs far more GPU memory (OOM on a 16 GB T4)")
    p.add_argument("--unsloth", action="store_true", help="use Unsloth's FastLanguageModel if installed")
    p.add_argument("--eval-samples", type=int, default=50, help="greedy-decode this many val examples after training")
    # parse_known_args: ignore the extra arguments Jupyter / Colab pass when the code runs in a cell.
    return p.parse_known_args()[0]


def load_model(args):
    if args.unsloth:
        from unsloth import FastLanguageModel  # type: ignore

        model, tok = FastLanguageModel.from_pretrained(args.base, max_seq_length=args.max_len, load_in_4bit=False)
        model = FastLanguageModel.get_peft_model(
            model,
            r=args.rank,
            lora_alpha=args.alpha,
            lora_dropout=0.0,
            target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        )
        return model, tok
    tok = AutoTokenizer.from_pretrained(args.base)
    dtype = torch.bfloat16 if torch.cuda.is_available() and torch.cuda.is_bf16_supported() else torch.float32
    model = AutoModelForCausalLM.from_pretrained(args.base, torch_dtype=dtype)
    cfg = LoraConfig(
        r=args.rank,
        lora_alpha=args.alpha,
        lora_dropout=0.05,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        task_type="CAUSAL_LM",
    )
    model = get_peft_model(model, cfg)
    if not args.no_checkpointing:
        # Recompute activations in the backward pass instead of keeping them: ~1/4 the memory, ~30% slower.
        model.enable_input_require_grads()
    model.print_trainable_parameters()
    return model, tok


def tokenize_fn(tok, max_len):
    """Loss only on the assistant answer: the prompt tokens get label -100."""

    def fn(example):
        msgs = example["messages"]
        prompt = tok.apply_chat_template(msgs[:-1], tokenize=False, add_generation_prompt=True)
        full = prompt + msgs[-1]["content"] + (tok.eos_token or "")
        p_ids = tok(prompt, add_special_tokens=False)["input_ids"]
        ids = tok(full, add_special_tokens=False)["input_ids"][:max_len]
        labels = [-100] * min(len(p_ids), len(ids)) + ids[len(p_ids):]
        return {"input_ids": ids, "attention_mask": [1] * len(ids), "labels": labels[: len(ids)]}

    return fn


def quick_eval(model, tok, val_path: Path, n: int):
    """Valid-JSON rate and exact action-match rate on a few validation examples."""
    rows = [json.loads(l) for l in val_path.read_text(encoding="utf-8").splitlines() if l.strip()]
    random.Random(0).shuffle(rows)
    rows = rows[:n]
    model.eval()
    ok_json = exact = 0
    for r in rows:
        msgs = r["messages"]
        enc = tok.apply_chat_template(msgs[:-1], add_generation_prompt=True, return_tensors="pt", return_dict=True)
        ids = enc["input_ids"].to(model.device)
        with torch.no_grad():
            out = model.generate(ids, max_new_tokens=400, do_sample=False)
        text = tok.decode(out[0][ids.shape[1]:], skip_special_tokens=True)
        try:
            got = json.loads(text[text.index("{"): text.rindex("}") + 1])
            ok_json += 1
            if got.get("actions") == json.loads(msgs[-1]["content"])["actions"]:
                exact += 1
        except (ValueError, json.JSONDecodeError):
            pass
    print(f"eval on {len(rows)} val examples: valid JSON {ok_json}/{len(rows)}, exact actions {exact}/{len(rows)}")


def main():
    args = parse_args()
    out = Path(args.out)
    data = Path(args.data)
    model, tok = load_model(args)
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token

    ds = load_dataset("json", data_files={"train": str(data / "train.jsonl"), "val": str(data / "val.jsonl")})
    ds = ds.map(tokenize_fn(tok, args.max_len), remove_columns=ds["train"].column_names)

    steps_per_epoch = math.ceil(len(ds["train"]) / (args.batch * args.grad_accum))
    targs = TrainingArguments(
        output_dir=str(out / "checkpoints"),
        num_train_epochs=args.epochs,
        learning_rate=args.lr,
        per_device_train_batch_size=args.batch,
        per_device_eval_batch_size=args.batch,
        gradient_accumulation_steps=args.grad_accum,
        lr_scheduler_type="cosine",
        warmup_ratio=0.05,
        logging_steps=max(1, steps_per_epoch // 10),
        eval_strategy="epoch",
        save_strategy="steps",
        save_steps=args.save_steps,
        save_total_limit=2,
        bf16=torch.cuda.is_available() and torch.cuda.is_bf16_supported(),
        # T4 (free Colab) has no bf16: mixed fp16 on top of the fp32 weights.
        fp16=torch.cuda.is_available() and not torch.cuda.is_bf16_supported(),
        report_to=[],
        gradient_checkpointing=not args.no_checkpointing,
        gradient_checkpointing_kwargs={"use_reentrant": False},
        group_by_length=True,
        ddp_find_unused_parameters=False,  # multi-GPU (torchrun): LoRA has no unused parameters  # batches of similar length waste less padding
    )
    trainer = Trainer(
        model=model,
        args=targs,
        train_dataset=ds["train"],
        eval_dataset=ds["val"],
        data_collator=DataCollatorForSeq2Seq(tok, padding=True, label_pad_token_id=-100),
    )
    ckpt_dir = out / "checkpoints"
    has_ckpt = ckpt_dir.exists() and any(ckpt_dir.glob("checkpoint-*"))
    if args.resume and not has_ckpt:
        print(f"--resume: no checkpoint in {ckpt_dir}, starting from the beginning")
    # With --resume, training continues from the newest checkpoint (same data, same settings).
    # If that checkpoint is already at the end (e.g. --epochs 1 after a full first epoch), it goes straight to merging.
    trainer.train(resume_from_checkpoint=True if args.resume and has_ckpt else None)
    # With several GPUs (torchrun), every process trains; only the first one saves, evaluates and merges.
    if not trainer.is_world_process_zero():
        return

    model.save_pretrained(out / "adapter")
    tok.save_pretrained(out / "adapter")
    if args.eval_samples > 0:
        quick_eval(model, tok, data / "val.jsonl", args.eval_samples)

    merged = model.merge_and_unload()
    merged = merged.to(torch.float32)  # ONNX export wants fp32 weights
    merged.save_pretrained(out / "merged", safe_serialization=True)
    tok.save_pretrained(out / "merged")
    print(f"\nadapter → {out / 'adapter'}\nmerged  → {out / 'merged'}\nnext: python ai-training/export_onnx.py --model {out / 'merged'}")


if __name__ == "__main__":
    main()
