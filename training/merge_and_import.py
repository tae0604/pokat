# -*- coding: utf-8 -*-
"""
Merges D:/PokatTrain/output/pebble-lora into the base model on CPU,
converts/quantizes to Ollama (pebble-trained), and verifies import.
"""
import json
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path

os.environ.setdefault("HF_HOME", "D:/PokatTrain/cache/hf")
os.environ.setdefault("TORCH_HOME", "D:/PokatTrain/cache/torch")
os.environ.setdefault("TMP", "D:/PokatTrain/tmp")
os.environ.setdefault("TEMP", "D:/PokatTrain/tmp")

import torch
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer

REPORT_PATH = Path("D:/PokatTrain/output/training_report.json")
LORA_DIR = Path("D:/PokatTrain/output/pebble-lora")
MERGED_DIR = Path("D:/PokatTrain/output/pebble-merged")
GGUF_PATH = Path("D:/PokatTrain/output/pebble-trained-q8_0.gguf")
MODELFILE_PATH = Path("D:/PokatTrain/output/Modelfile")
OLLAMA_EXE = Path("D:/PokatAI/ollama/ollama.exe")
CONVERT_SCRIPT = Path("D:/PokatTrain/tools/convert_hf_to_gguf.py")

QWEN3_SYSTEM = (
    "당신은 Pebble Trained — Pokat 전용 로컬 AI 데스크톱 비서입니다.\n"
    "- 간결하고 자연스러운 한국어로 답하고, 불필요한 서론 없이 바로 핵심 행동과 결과를 전달하세요.\n"
    "- OS별 터미널을 능숙하게 다룹니다. Windows는 PowerShell 5.1(&& 대신 ; 사용), macOS는 zsh, Linux는 bash를 정확히 사용하세요.\n"
    "- 특정 브라우저로 웹사이트를 열 때는 반드시 open_app(target, args)로 브라우저와 URL을 함께 전달하세요.\n"
    "- 클릭 전에는 inspect_ui로 정확한 0~1000 좌표와 isAd 광고 여부를 확인하고 광고(isAd: true)는 절대 클릭하지 마세요.\n"
    "- 선호/환경/습관/교정 사항은 save_memory로 장기 기억에 저장하세요."
)

QWEN3_TEMPLATE = '''{{- if or .System .Tools }}<|im_start|>system
{{- if .System }}
{{ .System }}
{{- end }}
{{- if .Tools }}

# Tools

You may call one or more functions to assist with the user query.

You are provided with function signatures within <tools></tools> XML tags:
<tools>
{{- range .Tools }}
{"type": "function", "function": {{ .Function }}}
{{- end }}
</tools>

For each function call, return a json object with function name and arguments within <tool_call></tool_call> XML tags:
<tool_call>
{"name": <function-name>, "arguments": <args-json-object>}
</tool_call>
{{- end }}<|im_end|>
{{- end }}
{{- range $i, $_ := .Messages }}
{{- $last := eq (len (slice $.Messages $i)) 1 -}}
{{- if eq .Role "user" }}<|im_start|>user
{{ .Content }}<|im_end|>
{{- else if eq .Role "assistant" }}<|im_start|>assistant
{{- if .Content }}
{{ .Content }}
{{- end }}
{{- range .ToolCalls }}
<tool_call>
{"name": "{{ .Function.Name }}", "arguments": {{ .Function.Arguments }}}
</tool_call>
{{- end }}
{{- if not $last }}<|im_end|>
{{- end }}
{{- else if eq .Role "tool" }}<|im_start|>user
<tool_response>
{{ .Content }}
</tool_response><|im_end|>
{{- end }}
{{- if and (ne .Role "assistant") $last }}<|im_start|>assistant
{{ end }}
{{- end }}'''


def write_modelfile(from_target: str):
    content = f'''FROM {from_target}
TEMPLATE {{{{ .Prompt }}}}
RENDERER qwen3-vl-instruct
PARSER qwen3-vl-instruct
SYSTEM """{QWEN3_SYSTEM}"""
PARAMETER temperature 0.2
PARAMETER top_p 0.9
PARAMETER repeat_penalty 1.05
PARAMETER num_ctx 16384
PARAMETER stop "<|im_end|>"
'''
    MODELFILE_PATH.write_text(content, encoding="utf-8")


def main():
    report = json.loads(REPORT_PATH.read_text(encoding="utf-8"))
    base_model = report["base_model"]
    print(f"Merging {base_model} + {LORA_DIR} on CPU...")

    if MERGED_DIR.exists():
        shutil.rmtree(MERGED_DIR)
    MERGED_DIR.mkdir(parents=True, exist_ok=True)

    base = AutoModelForCausalLM.from_pretrained(
        base_model,
        dtype=torch.bfloat16,
        device_map="cpu",
        low_cpu_mem_usage=True,
        use_kernels=False,
    )
    merged = PeftModel.from_pretrained(base, str(LORA_DIR)).merge_and_unload()
    merged.save_pretrained(str(MERGED_DIR), safe_serialization=True, max_shard_size="2GB")
    tok = AutoTokenizer.from_pretrained(str(LORA_DIR))
    tok.save_pretrained(str(MERGED_DIR))
    print(f"Merged model saved to {MERGED_DIR}", flush=True)

    import gc
    del merged, base
    gc.collect()

    ollama_cmd = str(OLLAMA_EXE) if OLLAMA_EXE.exists() else "ollama"
    ollama_env = os.environ.copy()
    ollama_env["OLLAMA_HOST"] = "http://127.0.0.1:11434"

    # Attempt 1: Native Ollama safetensors import + Q4_K_M quantize
    write_modelfile(str(MERGED_DIR))
    print("Trying native Ollama safetensors create (-q q4_K_M)...", flush=True)
    res = subprocess.run(
        [ollama_cmd, "create", "pebble-trained", "-f", str(MODELFILE_PATH), "-q", "q4_K_M"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=ollama_env,
    )
    print(res.stdout, flush=True)
    if res.returncode != 0:
        print(f"Native safetensors import failed (code={res.returncode}): {res.stderr}", flush=True)
        # Attempt 2: Convert HF safetensors -> GGUF (q8_0) via llama.cpp convert_hf_to_gguf.py
        if not CONVERT_SCRIPT.exists():
            CONVERT_SCRIPT.parent.mkdir(parents=True, exist_ok=True)
            url = "https://raw.githubusercontent.com/ggml-org/llama.cpp/master/convert_hf_to_gguf.py"
            print(f"Downloading {url} ...", flush=True)
            urllib.request.urlretrieve(url, str(CONVERT_SCRIPT))

        # Check gguf converter also needs conversion helper package or standalone
        print(f"Converting {MERGED_DIR} -> {GGUF_PATH} ...", flush=True)
        conv = subprocess.run(
            ["D:/PokatTrain/venv/Scripts/python.exe", str(CONVERT_SCRIPT), str(MERGED_DIR), "--outfile", str(GGUF_PATH), "--outtype", "q8_0"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        print(conv.stdout[-1200:], flush=True)
        if conv.returncode != 0:
            raise RuntimeError(f"GGUF conversion failed: {conv.stderr[-1200:]}")

        write_modelfile(str(GGUF_PATH))
        res2 = subprocess.run(
            [ollama_cmd, "create", "pebble-trained", "-f", str(MODELFILE_PATH)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=ollama_env,
        )
        print(res2.stdout, flush=True)
        if res2.returncode != 0:
            raise RuntimeError(f"Ollama GGUF create failed: {res2.stderr}")

    print("IMPORT_OK: pebble-trained registered in Ollama!")


if __name__ == "__main__":
    main()
