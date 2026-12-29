# -*- coding: utf-8 -*-
"""
Unified QLoRA SFT + CPU merge + GGUF (+ vision mmproj) + Q4_K_M quantization pipeline
for Pokat's Pebble 1.0 model family (Mini 0.8B, Lite 2B, Pro 4B).

Strictly keeps all HF/Torch caches, temp files, LoRA checkpoints, and merged models on D:/PokatTrain,
and publishes verified Q4_K_M GGUF + mmproj files to D:/PokatAI/gguf/.

Usage:
  D:/PokatTrain/venv/Scripts/python.exe training/train_pebble_family.py --tier mini
  D:/PokatTrain/venv/Scripts/python.exe training/train_pebble_family.py --tier lite
  D:/PokatTrain/venv/Scripts/python.exe training/train_pebble_family.py --tier pro
  D:/PokatTrain/venv/Scripts/python.exe training/train_pebble_family.py --all
"""
from __future__ import annotations

import argparse
import gc
import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any

# Force all caches and temporary data onto D:/PokatTrain before importing torch/transformers/hf
os.environ["HF_HOME"] = "D:/PokatTrain/cache/hf"
os.environ["TORCH_HOME"] = "D:/PokatTrain/cache/torch"
os.environ["TMP"] = "D:/PokatTrain/tmp"
os.environ["TEMP"] = "D:/PokatTrain/tmp"
os.environ["TOKENIZERS_PARALLELISM"] = "false"
Path("D:/PokatTrain/tmp").mkdir(parents=True, exist_ok=True)
Path("D:/PokatTrain/cache/hf").mkdir(parents=True, exist_ok=True)
Path("D:/PokatTrain/cache/torch").mkdir(parents=True, exist_ok=True)

import torch
from datasets import Dataset
from huggingface_hub import snapshot_download
from peft import LoraConfig, PeftModel, get_peft_model, prepare_model_for_kbit_training
from transformers import (
    AutoModelForImageTextToText,
    AutoTokenizer,
    BitsAndBytesConfig,
    DataCollatorForSeq2Seq,
    Trainer,
    TrainingArguments,
)

TIERS: dict[str, dict[str, Any]] = {
    "mini": {
        "base_model": "Qwen/Qwen3.5-0.8B",
        "display_name": "Pebble 1.0 Mini",
        "model_id": "pebble-mini",
        "lora_r": 16,
        "lora_alpha": 32,
        "epochs": 2,
        "lr": 2.0e-4,
        "max_len": 1024,
        "prefer_4bit": False,  # 0.8B fits effortlessly in bf16 LoRA and trains faster + cleaner
    },
    "lite": {
        "base_model": "Qwen/Qwen3.5-2B",
        "display_name": "Pebble 1.0 Lite",
        "model_id": "pebble-lite",
        "lora_r": 24,
        "lora_alpha": 48,
        "epochs": 2,
        "lr": 1.5e-4,
        "max_len": 1024,
        "prefer_4bit": True,
    },
    "pro": {
        "base_model": "Qwen/Qwen3.5-4B",
        "display_name": "Pebble 1.0 Pro",
        "model_id": "pebble-pro",
        "lora_r": 32,
        "lora_alpha": 64,
        "epochs": 2,
        "lr": 1.2e-4,
        "max_len": 1024,
        "prefer_4bit": True,
    },
}

CONVERT_SCRIPT = Path("D:/PokatTrain/tools/llama.cpp/convert_hf_to_gguf.py")
QUANTIZE_EXE = Path("D:/PokatAI/engine/llama-quantize.exe")
GGUF_OUT_DIR = Path("D:/PokatAI/gguf")
DATA_ROOT = Path("D:/PokatTrain/data")
OUT_ROOT = Path("D:/PokatTrain/output")
PYTHON_EXE = Path("D:/PokatTrain/venv/Scripts/python.exe")

# Target all Qwen3.5 language_model attention, GatedDeltaNet, and MLP projections (skip visual.*)
LORA_TARGET_MODULES = [
    "q_proj",
    "k_proj",
    "v_proj",
    "o_proj",
    "in_proj_qkv",
    "in_proj_z",
    "out_proj",
    "gate_proj",
    "up_proj",
    "down_proj",
]

ASSISTANT_SPAN_RE = re.compile(r"<\|im_start\|>assistant\n(.*?<\|im_end\|>)", re.DOTALL)


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def tokenize_with_assistant_mask(
    tokenizer: Any,
    row: dict[str, Any],
    max_len: int,
) -> dict[str, list[int]] | None:
    text = tokenizer.apply_chat_template(
        row["messages"],
        tools=row.get("tools") or None,
        tokenize=False,
        add_generation_prompt=False,
    )
    spans = [(m.start(1), m.end(1)) for m in ASSISTANT_SPAN_RE.finditer(text)]
    if not spans:
        return None

    enc = tokenizer(
        text,
        truncation=True,
        max_length=max_len,
        padding=False,
        add_special_tokens=False,
        return_offsets_mapping=True,
    )
    input_ids = enc["input_ids"]
    offsets = enc["offset_mapping"]
    labels = [-100] * len(input_ids)

    unmasked = 0
    for idx, (s, e) in enumerate(offsets):
        if e <= s:
            continue
        for sp_s, sp_e in spans:
            if e > sp_s and s < sp_e:
                labels[idx] = input_ids[idx]
                unmasked += 1
                break

    if unmasked == 0:
        return None

    return {
        "input_ids": input_ids,
        "attention_mask": enc["attention_mask"],
        "labels": labels,
    }


def free_vram_gb() -> float:
    if not torch.cuda.is_available():
        return 0.0
    free_b, _total_b = torch.cuda.mem_get_info()
    return free_b / (1024 ** 3)


def verify_gguf_magic(path: Path, min_bytes: int = 10_000_000) -> None:
    if not path.exists():
        raise RuntimeError(f"Expected GGUF missing: {path}")
    sz = path.stat().st_size
    if sz < min_bytes:
        raise RuntimeError(f"GGUF suspiciously small ({sz} bytes): {path}")
    with path.open("rb") as f:
        magic = f.read(4)
    if magic != b"GGUF":
        raise RuntimeError(f"Invalid GGUF magic {magic!r} in {path}")


def copy_missing_hf_metadata(snapshot_dir: Path, merged_dir: Path) -> None:
    names = [
        "preprocessor_config.json",
        "video_preprocessor_config.json",
        "chat_template.jinja",
        "tokenizer_config.json",
        "tokenizer.json",
        "vocab.json",
        "merges.txt",
        "added_tokens.json",
        "special_tokens_map.json",
    ]
    for name in names:
        src = snapshot_dir / name
        dst = merged_dir / name
        if src.exists() and not dst.exists():
            shutil.copy2(src, dst)


def find_language_lora_targets(model: Any) -> list[str]:
    # Collect exact linear module names strictly under language_model (never visual.*)
    # so PEFT never attaches LoRA adapters to the vision encoder!
    exact_names: list[str] = []
    target_set = set(LORA_TARGET_MODULES)
    for mod_name, module in model.named_modules():
        if "visual" in mod_name.split("."):
            continue
        if isinstance(module, torch.nn.Linear):
            leaf = mod_name.split(".")[-1]
            if leaf in target_set:
                exact_names.append(mod_name)
    if not exact_names:
        raise RuntimeError("No Qwen3.5 language_model linear targets found for LoRA!")
    return exact_names


def train_and_export(tier: str, skip_train: bool = False) -> dict[str, Any]:
    cfg = TIERS[tier]
    base_model = cfg["base_model"]
    display_name = cfg["display_name"]
    model_id = cfg["model_id"]

    data_dir = DATA_ROOT / f"pebble-1.0-{tier}"
    tier_out = OUT_ROOT / f"pebble-1.0-{tier}"
    lora_dir = tier_out / "lora"
    merged_dir = tier_out / "merged"
    ckpt_dir = tier_out / "checkpoints"
    report_path = tier_out / "training_report.json"

    f16_gguf = tier_out / f"{model_id}-f16.gguf"
    final_gguf_tmp = GGUF_OUT_DIR / f"{model_id}.new.gguf"
    final_gguf = GGUF_OUT_DIR / f"{model_id}.gguf"
    mmproj_tmp = GGUF_OUT_DIR / f"{model_id}.mmproj.new.gguf"
    mmproj_final = GGUF_OUT_DIR / f"{model_id}.mmproj.gguf"

    tier_out.mkdir(parents=True, exist_ok=True)
    GGUF_OUT_DIR.mkdir(parents=True, exist_ok=True)

    if not skip_train:
        t0 = time.time()
        avail_vram = free_vram_gb()
        max_len = cfg["max_len"]
        if tier == "pro" and avail_vram < 7.5:
            max_len = 768
            print(f"[{tier}] Free VRAM is {avail_vram:.2f} GiB (< 7.5), lowering max_len to {max_len}", flush=True)

        print(f"=== [{tier}] {display_name} | base={base_model} | free_vram={avail_vram:.2f} GiB ===", flush=True)
        train_rows = load_jsonl(data_dir / "train.jsonl")
        eval_rows = load_jsonl(data_dir / "eval.jsonl")
        print(f"[{tier}] Loaded train={len(train_rows)}, eval={len(eval_rows)}", flush=True)

        # Download/cache HF snapshot once so metadata files are ready for merge
        snapshot_dir = Path(snapshot_download(base_model))

        tokenizer = AutoTokenizer.from_pretrained(str(snapshot_dir), trust_remote_code=False)
        if tokenizer.pad_token is None:
            tokenizer.pad_token = tokenizer.eos_token

        # Tokenize and verify assistant-only masking
        tokenized_train = []
        skipped_train = 0
        for r in train_rows:
            t = tokenize_with_assistant_mask(tokenizer, r, max_len)
            if t is not None:
                tokenized_train.append(t)
            else:
                skipped_train += 1

        tokenized_eval = []
        for r in eval_rows:
            t = tokenize_with_assistant_mask(tokenizer, r, max_len)
            if t is not None:
                tokenized_eval.append(t)

        print(f"[{tier}] Tokenized train={len(tokenized_train)} (skipped={skipped_train}), eval={len(tokenized_eval)}", flush=True)
        if not tokenized_train:
            raise RuntimeError(f"[{tier}] No valid tokenized training rows!")

        # Preview masking sanity on sample 0
        sample = tokenized_train[0]
        unmasked_cnt = sum(1 for x in sample["labels"] if x != -100)
        print(f"[{tier}] Sample 0 mask check: total_tok={len(sample['input_ids'])}, assistant_tok={unmasked_cnt}", flush=True)

        use_4bit = bool(cfg["prefer_4bit"])
        model = None
        if use_4bit:
            try:
                bnb_cfg = BitsAndBytesConfig(
                    load_in_4bit=True,
                    bnb_4bit_quant_type="nf4",
                    bnb_4bit_use_double_quant=True,
                    bnb_4bit_compute_dtype=torch.bfloat16,
                    llm_int8_skip_modules=["visual", "lm_head", "mtp"],
                )
                model = AutoModelForImageTextToText.from_pretrained(
                    str(snapshot_dir),
                    quantization_config=bnb_cfg,
                    device_map={"": 0},
                    dtype=torch.bfloat16,
                    attn_implementation="sdpa",
                    use_kernels=False,
                    trust_remote_code=False,
                )
                model = prepare_model_for_kbit_training(
                    model,
                    use_gradient_checkpointing=True,
                    gradient_checkpointing_kwargs={"use_reentrant": False},
                )
                print(f"[{tier}] Loaded 4-bit QLoRA successfully.", flush=True)
            except Exception as e:
                print(f"[{tier}] 4-bit load failed ({e}); falling back to bf16 LoRA...", flush=True)
                use_4bit = False
                torch.cuda.empty_cache()

        if model is None:
            model = AutoModelForImageTextToText.from_pretrained(
                str(snapshot_dir),
                device_map={"": 0},
                dtype=torch.bfloat16,
                attn_implementation="sdpa",
                use_kernels=False,
                trust_remote_code=False,
            )
            model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
            print(f"[{tier}] Loaded bf16 LoRA successfully.", flush=True)

        model.config.use_cache = False
        if hasattr(model.config, "text_config"):
            model.config.text_config.use_cache = False

        # Freeze vision tower explicitly & attach LoRA strictly to language_model linear layers
        for name, param in model.named_parameters():
            param.requires_grad = False

        target_names = find_language_lora_targets(model)
        print(f"[{tier}] Attaching LoRA (r={cfg['lora_r']}, alpha={cfg['lora_alpha']}) to {len(target_names)} language linear layers (visual excluded).", flush=True)
        lora_cfg = LoraConfig(
            r=cfg["lora_r"],
            lora_alpha=cfg["lora_alpha"],
            lora_dropout=0.05,
            bias="none",
            task_type="CAUSAL_LM",
            target_modules=target_names,
        )
        model = get_peft_model(model, lora_cfg)
        model.print_trainable_parameters()

        train_ds = Dataset.from_list(tokenized_train)
        eval_ds = Dataset.from_list(tokenized_eval)
        collator = DataCollatorForSeq2Seq(
            tokenizer=tokenizer,
            model=model,
            padding=True,
            label_pad_token_id=-100,
        )

        if ckpt_dir.exists():
            shutil.rmtree(ckpt_dir)
        if lora_dir.exists():
            shutil.rmtree(lora_dir)
        lora_dir.mkdir(parents=True, exist_ok=True)

        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats()

        total_steps = max(1, (len(tokenized_train) // 8) * cfg["epochs"])
        warmup_steps = max(3, int(total_steps * 0.06))

        t_args = TrainingArguments(
            output_dir=str(ckpt_dir),
            per_device_train_batch_size=1,
            per_device_eval_batch_size=1,
            gradient_accumulation_steps=8,
            num_train_epochs=cfg["epochs"],
            learning_rate=cfg["lr"],
            lr_scheduler_type="cosine",
            warmup_steps=warmup_steps,
            logging_steps=10,
            eval_strategy="epoch",
            save_strategy="no",
            bf16=True,
            fp16=False,
            optim="paged_adamw_8bit" if use_4bit else "adamw_torch",
            report_to="none",
            dataloader_pin_memory=False,
            gradient_checkpointing=True,
            gradient_checkpointing_kwargs={"use_reentrant": False},
            remove_unused_columns=False,
        )

        trainer = Trainer(
            model=model,
            args=t_args,
            train_dataset=train_ds,
            eval_dataset=eval_ds,
            data_collator=collator,
        )
        trainer.train()

        model.save_pretrained(str(lora_dir))
        tokenizer.save_pretrained(str(lora_dir))

        train_losses = [h["loss"] for h in trainer.state.log_history if "loss" in h]
        eval_losses = [h["eval_loss"] for h in trainer.state.log_history if "eval_loss" in h]
        peak_vram_gb = round(torch.cuda.max_memory_allocated() / (1024 ** 3), 2)
        runtime_sec = round(time.time() - t0, 1)

        report: dict[str, Any] = {
            "tier": tier,
            "display_name": display_name,
            "model_id": model_id,
            "base_model": base_model,
            "use_4bit_qlora": use_4bit,
            "lora_r": cfg["lora_r"],
            "lora_alpha": cfg["lora_alpha"],
            "lora_target_count": len(target_names),
            "max_len": max_len,
            "train_examples": len(tokenized_train),
            "eval_examples": len(tokenized_eval),
            "epochs": cfg["epochs"],
            "steps": trainer.state.global_step,
            "initial_loss": round(train_losses[0], 4) if train_losses else None,
            "final_train_loss": round(train_losses[-1], 4) if train_losses else None,
            "eval_loss_history": [round(x, 4) for x in eval_losses],
            "final_eval_loss": round(eval_losses[-1], 4) if eval_losses else None,
            "peak_vram_gb": peak_vram_gb,
            "runtime_sec": runtime_sec,
            "gpu": torch.cuda.get_device_name(0),
            "lora_dir": str(lora_dir),
        }
        report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[{tier}] TRAIN_DONE: {json.dumps(report, ensure_ascii=False)}", flush=True)

        # Free GPU VRAM completely before CPU merge
        del trainer, model, train_ds, eval_ds
        gc.collect()
        torch.cuda.empty_cache()
        if ckpt_dir.exists():
            shutil.rmtree(ckpt_dir, ignore_errors=True)
    else:
        snapshot_dir = Path(snapshot_download(base_model))
        report = json.loads(report_path.read_text(encoding="utf-8"))

    # --- CPU Merge ---
    print(f"[{tier}] Merging LoRA adapter into CPU bf16 base model...", flush=True)
    t_merge = time.time()
    if merged_dir.exists():
        shutil.rmtree(merged_dir)
    merged_dir.mkdir(parents=True, exist_ok=True)

    cpu_base = AutoModelForImageTextToText.from_pretrained(
        str(snapshot_dir),
        dtype=torch.bfloat16,
        device_map="cpu",
        low_cpu_mem_usage=True,
        use_kernels=False,
        trust_remote_code=False,
    )
    merged = PeftModel.from_pretrained(cpu_base, str(lora_dir)).merge_and_unload()
    merged.save_pretrained(str(merged_dir), safe_serialization=True, max_shard_size="2GB")
    tok = AutoTokenizer.from_pretrained(str(lora_dir), trust_remote_code=False)
    tok.save_pretrained(str(merged_dir))
    copy_missing_hf_metadata(snapshot_dir, merged_dir)
    del merged, cpu_base
    gc.collect()
    print(f"[{tier}] Merge completed in {time.time() - t_merge:.1f}s -> {merged_dir}", flush=True)

    # --- Export text GGUF (f16) ---
    print(f"[{tier}] Converting merged model to f16 GGUF...", flush=True)
    t_conv = time.time()
    if f16_gguf.exists():
        f16_gguf.unlink()
    subprocess.run(
        [
            str(PYTHON_EXE),
            str(CONVERT_SCRIPT),
            str(merged_dir),
            "--outfile",
            str(f16_gguf),
            "--outtype",
            "f16",
            "--model-name",
            display_name,
        ],
        check=True,
    )
    verify_gguf_magic(f16_gguf, min_bytes=500_000_000)

    # --- Export vision mmproj GGUF (f16) ---
    print(f"[{tier}] Exporting vision mmproj GGUF...", flush=True)
    if mmproj_tmp.exists():
        mmproj_tmp.unlink()
    subprocess.run(
        [
            str(PYTHON_EXE),
            str(CONVERT_SCRIPT),
            str(merged_dir),
            "--mmproj",
            "--outfile",
            str(mmproj_tmp),
            "--outtype",
            "f16",
            "--model-name",
            f"{display_name} Vision",
        ],
        check=True,
    )
    verify_gguf_magic(mmproj_tmp, min_bytes=100_000_000)
    os.replace(mmproj_tmp, mmproj_final)

    # --- Quantize text GGUF -> Q4_K_M ---
    print(f"[{tier}] Quantizing f16 GGUF -> Q4_K_M...", flush=True)
    if final_gguf_tmp.exists():
        final_gguf_tmp.unlink()
    subprocess.run(
        [
            str(QUANTIZE_EXE),
            str(f16_gguf),
            str(final_gguf_tmp),
            "Q4_K_M",
        ],
        check=True,
    )
    verify_gguf_magic(final_gguf_tmp, min_bytes=200_000_000)
    os.replace(final_gguf_tmp, final_gguf)

    # Clean up large temporary merged + f16 files (keep lora/ and report!)
    if f16_gguf.exists():
        f16_gguf.unlink()
    if merged_dir.exists():
        shutil.rmtree(merged_dir, ignore_errors=True)

    gguf_mb = round(final_gguf.stat().st_size / (1024 ** 2), 1)
    mmproj_mb = round(mmproj_final.stat().st_size / (1024 ** 2), 1)
    report["gguf_path"] = str(final_gguf)
    report["gguf_mb"] = gguf_mb
    report["mmproj_path"] = str(mmproj_final)
    report["mmproj_mb"] = mmproj_mb
    report["export_sec"] = round(time.time() - t_conv, 1)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"[{tier}] EXPORT_DONE: {final_gguf} ({gguf_mb} MiB) + {mmproj_final} ({mmproj_mb} MiB)", flush=True)
    return report


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tier", choices=["mini", "lite", "pro"])
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--skip-train", action="store_true")
    args = ap.parse_args()

    if not args.all and not args.tier:
        ap.error("Specify --tier mini|lite|pro or --all")

    targets = ["mini", "lite", "pro"] if args.all else [args.tier]
    for t in targets:
        train_and_export(t, skip_train=args.skip_train)


if __name__ == "__main__":
    main()
