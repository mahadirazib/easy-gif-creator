"""
Exports a merged (base + LoRA) model to the ONNX layout Transformers.js loads,
with the quantised variants the app asks for:

    <dest>/config.json, generation_config.json, tokenizer*.json
    <dest>/onnx/model.onnx            fp32 (reference, not shipped)
    <dest>/onnx/model_quantized.onnx  int8 / "q8"  → used on WASM
    <dest>/onnx/model_q4.onnx         4-bit        → WebGPU without fp16
    <dest>/onnx/model_q4f16.onnx      4-bit + fp16 → WebGPU (default)

    python ai-training/export_onnx.py --model ai-training/out/smollm2-motion/merged \
        --dest public/models/easy-motion-lora

Then in the app: AI panel → Model → Custom → "/models/easy-motion-lora".
"""
import argparse
import shutil
import subprocess
import sys
from pathlib import Path


def run(cmd):
    print("+", " ".join(map(str, cmd)))
    subprocess.check_call(cmd)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--model", required=True, help="merged HF model folder")
    p.add_argument("--dest", default="public/models/easy-motion-lora")
    p.add_argument("--skip-fp16", action="store_true", help="don't build model_q4f16.onnx")
    p.add_argument("--keep-fp32", action="store_true", help="keep onnx/model.onnx (large) in dest")
    args = p.parse_known_args()[0]  # tolerate Jupyter's extra arguments

    dest = Path(args.dest)
    onnx_dir = dest / "onnx"
    tmp = dest / "_export"
    if tmp.exists():
        shutil.rmtree(tmp)

    # 1. fp32 ONNX with KV cache (decoder with past = fast generation).
    run([sys.executable, "-m", "optimum.exporters.onnx", "--model", args.model, "--task", "text-generation-with-past", str(tmp)])

    onnx_dir.mkdir(parents=True, exist_ok=True)
    for f in tmp.iterdir():
        if f.suffix in (".json", ".txt", ".model", ".jinja"):
            shutil.copy(f, dest / f.name)
    # Newer transformers save the chat template as chat_template.jinja; Transformers.js reads it
    # only from tokenizer_config.json ("Cannot use apply_chat_template()" otherwise).
    tpl, cfg_path = dest / "chat_template.jinja", dest / "tokenizer_config.json"
    if tpl.exists() and cfg_path.exists():
        import json

        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        if not cfg.get("chat_template"):
            cfg["chat_template"] = tpl.read_text(encoding="utf-8")
            cfg_path.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
            print("copied chat_template.jinja into tokenizer_config.json")
    fp32 = onnx_dir / "model.onnx"
    shutil.copy(tmp / "model.onnx", fp32)
    if (tmp / "model.onnx_data").exists():
        shutil.copy(tmp / "model.onnx_data", onnx_dir / "model.onnx_data")

    from onnxruntime.quantization import QuantType, quantize_dynamic
    from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer
    import onnx

    # 2. int8 dynamic quantisation ("q8").
    quantize_dynamic(str(fp32), str(onnx_dir / "model_quantized.onnx"), weight_type=QuantType.QInt8, extra_options={"MatMulConstBOnly": True})
    print("wrote model_quantized.onnx")

    # 3. 4-bit block quantisation of MatMul weights ("q4").
    m = onnx.load(str(fp32), load_external_data=True)
    q = MatMulNBitsQuantizer(m, block_size=32, is_symmetric=True)
    q.process()
    onnx.save_model(q.model.model, str(onnx_dir / "model_q4.onnx"))
    print("wrote model_q4.onnx")

    # 4. q4 + fp16 activations ("q4f16") for WebGPU with shader-f16.
    if not args.skip_fp16:
        from onnxconverter_common.float16 import convert_float_to_float16

        m16 = convert_float_to_float16(onnx.load(str(onnx_dir / "model_q4.onnx")), keep_io_types=True, disable_shape_infer=True)
        onnx.save_model(m16, str(onnx_dir / "model_q4f16.onnx"))
        print("wrote model_q4f16.onnx")

    if not args.keep_fp32:
        fp32.unlink()
        (onnx_dir / "model.onnx_data").unlink(missing_ok=True)
    shutil.rmtree(tmp)
    print(f"\ndone → {dest}\nIn the app: AI panel → Model → Custom → '/models/{dest.name}' (or upload the folder to a Hugging Face repo and enter its id).")


if __name__ == "__main__":
    main()
