# -*- coding: utf-8 -*-
"""
Runs real 4-bit QLoRA fine-tuning on RTX 5070 (12GB VRAM, Blackwell sm_120)
strictly inside D:/PokatTrain. Saves LoRA adapter + training_report.json.
"""
import json
import os
import time
from pathlib import Path

os.environ.setdefault("HF_HOME", "D:/PokatTrain/cache/hf")
os.environ.setdefault("TORCH_HOME", "D:/PokatTrain/cache/torch")
os.environ.setdefault("TMP", "D:/PokatTrain/tmp")
os.environ.setdefault("TEMP", "D:/PokatTrain/tmp")

import torch
from datasets import Dataset
from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
from transformers import (
    AutoModelForCausalLM,
    AutoTokenizer,
    BitsAndBytesConfig,
    DataCollatorForSeq2Seq,
    Trainer,
    TrainingArguments,
)

BASE_MODEL = os.environ.get("PEBBLE_BASE_MODEL", "Qwen/Qwen3-4B-Instruct-2507")
DATA_FILES = [
    Path("D:/PokatTrain/data/pokat_sft.jsonl"),
    Path("D:/PokatTrain/data/pokat_user_memories.jsonl"),
]
OUT_DIR = Path("D:/PokatTrain/output/pebble-lora")
REPORT_PATH = Path("D:/PokatTrain/output/training_report.json")


def load_rows():
    rows = []
    for p in DATA_FILES:
        if p.exists():
            with p.open("r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    rows.append(json.loads(line))
    return rows


def main():
    t0 = time.time()
    rows = load_rows()
    print(f"Loaded {len(rows)} training examples. Base model: {BASE_MODEL}", flush=True)
    if not rows:
        raise RuntimeError("No training data found in D:/PokatTrain/data/")

    tokenizer = AutoTokenizer.from_pretrained(BASE_MODEL, trust_remote_code=False)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    # Try 4-bit QLoRA via bitsandbytes; fall back gracefully to bf16 LoRA on smaller model if needed
    use_4bit = True
    try:
        import bitsandbytes  # noqa: F401
        bnb_cfg = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_use_double_quant=True,
            bnb_4bit_compute_dtype=torch.bfloat16,
        )
        model = AutoModelForCausalLM.from_pretrained(
            BASE_MODEL,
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
    except Exception as e:
        print(f"4-bit QLoRA unavailable ({e}), trying bf16 LoRA...", flush=True)
        use_4bit = False
        model = AutoModelForCausalLM.from_pretrained(
            BASE_MODEL,
            device_map={"": 0},
            dtype=torch.bfloat16,
            attn_implementation="sdpa",
            use_kernels=False,
            trust_remote_code=False,
        )
        model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})

    lora_cfg = LoraConfig(
        r=16,
        lora_alpha=32,
        lora_dropout=0.05,
        bias="none",
        task_type="CAUSAL_LM",
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
    )
    model = get_peft_model(model, lora_cfg)
    model.config.use_cache = False
    model.print_trainable_parameters()

    max_len = 768

    def tokenize_row(ex):
        text = tokenizer.apply_chat_template(
            ex["messages"],
            tokenize=False,
            add_generation_prompt=False,
        )
        tok = tokenizer(text, truncation=True, max_length=max_len, padding=False)
        tok["labels"] = tok["input_ids"].copy()
        return tok

    ds = Dataset.from_list(rows).map(tokenize_row, remove_columns=["messages"])
    collator = DataCollatorForSeq2Seq(tokenizer=tokenizer, model=model, padding=True)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    torch.cuda.empty_cache()
    torch.cuda.reset_peak_memory_stats()

    args = TrainingArguments(
        output_dir="D:/PokatTrain/output/checkpoints",
        per_device_train_batch_size=1,
        gradient_accumulation_steps=8,
        num_train_epochs=2,
        learning_rate=2e-4,
        lr_scheduler_type="cosine",
        warmup_steps=5,
        logging_steps=5,
        save_strategy="no",
        bf16=True,
        fp16=False,
        optim="paged_adamw_8bit" if use_4bit else "adamw_torch",
        report_to="none",
        dataloader_pin_memory=False,
        gradient_checkpointing=True,
        gradient_checkpointing_kwargs={"use_reentrant": False},
    )

    trainer = Trainer(
        model=model,
        args=args,
        train_dataset=ds,
        data_collator=collator,
    )
    trainer.train()

    model.save_pretrained(str(OUT_DIR))
    tokenizer.save_pretrained(str(OUT_DIR))

    losses = [h["loss"] for h in trainer.state.log_history if "loss" in h]
    initial_loss = round(losses[0], 4) if losses else None
    final_loss = round(losses[-1], 4) if losses else None
    peak_vram_gb = round(torch.cuda.max_memory_allocated() / (1024 ** 3), 2)
    runtime_sec = round(time.time() - t0, 1)

    report = {
        "base_model": BASE_MODEL,
        "use_4bit_qlora": use_4bit,
        "examples": len(rows),
        "epochs": 2,
        "steps": trainer.state.global_step,
        "initial_loss": initial_loss,
        "final_loss": final_loss,
        "peak_vram_gb": peak_vram_gb,
        "runtime_sec": runtime_sec,
        "gpu": torch.cuda.get_device_name(0),
        "lora_dir": str(OUT_DIR),
    }
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("TRAINING_REPORT:", json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
