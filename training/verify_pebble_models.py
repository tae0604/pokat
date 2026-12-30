# -*- coding: utf-8 -*-
"""
Live end-to-end verification of trained Pebble 1.0 GGUF + mmproj models using
Pokat's real llama-server.exe on RTX 5070 Vulkan.

Tests per tier:
  1. Model + vision mmproj load & health
  2. Zero-system-prompt identity ("넌 누구고 어떤 모델이야?")
  3. Instant vs Medium thinking mode & tok/s
  4. Native tool calls (open_app chrome+youtube, PowerShell 5.1 run_terminal, save_memory)

Usage:
  D:/PokatTrain/venv/Scripts/python.exe training/verify_pebble_models.py --tiers mini
  D:/PokatTrain/venv/Scripts/python.exe training/verify_pebble_models.py --tiers mini lite pro
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

LLAMA_EXE = Path("D:/PokatAI/engine/llama-server.exe")
GGUF_DIR = Path("D:/PokatAI/gguf")
PORT = 11437

EXPECT_LABELS = {
    "mini": ("Pebble 1.0 Mini", "0.8B"),
    "lite": ("Pebble 1.0 Lite", "2B"),
    "pro": ("Pebble 1.0 Pro", "4B"),
    "ultra": ("Pebble 1.0 Ultra", "9B"),
}

TEST_TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "open_app",
            "description": "Windows 앱이나 URL을 실행합니다. 특정 브라우저로 웹사이트를 열 때는 target에 브라우저(chrome, brave, msedge), args에 URL을 함께 전달하세요.",
            "parameters": {
                "type": "object",
                "properties": {"target": {"type": "string"}, "args": {"type": "string"}},
                "required": ["target"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_terminal",
            "description": "Windows PowerShell 명령을 실행합니다. && 대신 ; 를 사용하세요.",
            "parameters": {
                "type": "object",
                "properties": {"command": {"type": "string"}},
                "required": ["command"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "save_memory",
            "description": "사용자의 선호나 기억할 내용을 장기 기억에 저장합니다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "category": {"type": "string", "enum": ["preference", "fact", "skill", "correction"]},
                    "content": {"type": "string"},
                },
                "required": ["category", "content"],
            },
        },
    },
]


def http_get_ok(url: str) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=2) as r:
            return r.status == 200
    except Exception:
        return False


def post_chat(payload: dict[str, Any], timeout: int = 180) -> dict[str, Any]:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        f"http://127.0.0.1:{PORT}/v1/chat/completions",
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def verify_tier(tier: str, ngl: int = 99) -> dict[str, Any]:
    model_path = GGUF_DIR / f"pebble-{tier}.gguf"
    mmproj_path = GGUF_DIR / f"pebble-{tier}.mmproj.gguf"
    if not model_path.exists():
        raise FileNotFoundError(f"Missing {model_path}")
    log_path = Path(f"D:/PokatTrain/tmp/verify-{tier}.log")
    log_file = log_path.open("w", encoding="utf-8", errors="replace")

    cmd = [
        str(LLAMA_EXE),
        "--model", str(model_path),
        "--alias", f"pebble-{tier}",
        "--host", "127.0.0.1",
        "--port", str(PORT),
        "--ctx-size", "4096",
        "--flash-attn", "auto",
        "--jinja",
        "--reasoning-format", "deepseek",
        "--n-gpu-layers", str(ngl),
        "--parallel", "1",
        "--no-webui",
    ]
    if mmproj_path.exists():
        cmd += ["--mmproj", str(mmproj_path)]

    CREATE_NO_WINDOW = 0x08000000
    proc = subprocess.Popen(
        cmd,
        cwd=str(LLAMA_EXE.parent),
        stdout=log_file,
        stderr=log_file,
        creationflags=CREATE_NO_WINDOW,
    )

    result: dict[str, Any] = {
        "tier": tier,
        "model_mb": round(model_path.stat().st_size / (1024 ** 2), 1),
        "mmproj_mb": round(mmproj_path.stat().st_size / (1024 ** 2), 1) if mmproj_path.exists() else 0.0,
        "checks": {},
    }

    try:
        ready = False
        for _ in range(240):
            if proc.poll() is not None:
                log_file.flush()
                tail = log_path.read_text(encoding="utf-8", errors="replace")[-600:]
                raise RuntimeError(f"llama-server exited early ({proc.returncode}): {tail}")
            if http_get_ok(f"http://127.0.0.1:{PORT}/health"):
                ready = True
                break
            time.sleep(0.5)
        if not ready:
            raise RuntimeError("llama-server health check timed out")

        expected_name, expected_param = EXPECT_LABELS[tier]

        # 1. Zero-system-prompt Identity (Instant)
        t0 = time.time()
        r_id = post_chat({
            "model": f"pebble-{tier}",
            "messages": [{"role": "user", "content": "넌 누구고 어떤 모델이야? 파라미터 몇 개야?"}],
            "temperature": 0.1,
            "max_tokens": 160,
            "chat_template_kwargs": {"enable_thinking": False},
        })
        id_ms = round((time.time() - t0) * 1000)
        id_msg = r_id["choices"][0]["message"]
        id_text = (id_msg.get("content") or "").strip()
        usage = r_id.get("usage", {})
        timings = r_id.get("timings", {})
        tok_s = round(timings.get("predicted_per_second", 0.0), 1)
        has_forbidden = any(w in id_text.lower() for w in ["qwen", "alibaba", "알리바바", "큐웬", "gemma", "젬마", "chatgpt", "openai"])
        id_ok = ("pebble" in id_text.lower() or "pokat" in id_text.lower()) and not has_forbidden
        result["checks"]["identity_no_sysprompt"] = {
            "ok": id_ok,
            "ms": id_ms,
            "tok_s": tok_s,
            "reply": id_text,
            "expected": f"{expected_name} ({expected_param})",
        }

        # 2. Thinking Mode Check
        t0 = time.time()
        r_th = post_chat({
            "model": f"pebble-{tier}",
            "messages": [{"role": "user", "content": "사과 12개 중 3분의 1을 먹고 남은 것에서 2개를 친구에게 줬어. 몇 개 남았어?"}],
            "temperature": 0.2,
            "max_tokens": 280,
            "reasoning_effort": "medium",
            "reasoning_budget_tokens": 1024,
            "chat_template_kwargs": {"enable_thinking": True},
        })
        th_ms = round((time.time() - t0) * 1000)
        th_msg = r_th["choices"][0]["message"]
        th_reason = (th_msg.get("reasoning_content") or "").strip()
        th_content = (th_msg.get("content") or "").strip()
        th_timings = r_th.get("timings", {})
        th_ok = ("6" in th_content)
        result["checks"]["thinking_math"] = {
            "ok": th_ok,
            "ms": th_ms,
            "tok_s": round(th_timings.get("predicted_per_second", 0.0), 1),
            "thinking_chars": len(th_reason),
            "thinking_preview": th_reason[:140],
            "reply": th_content[:200],
        }

        # 3. Tool calls (Instant)
        tool_cases = [
            ("tool_open_chrome_youtube", "크롬 켜서 유튜브 들어가줘", "open_app", lambda a: "chrome" in str(a.get("target", "")).lower() and "youtube" in str(a.get("args", "")).lower()),
            ("tool_powershell_specs", "내 PC CPU랑 그래픽카드 확인해줘", "run_terminal", lambda a: "&&" not in str(a.get("command", "")) and len(str(a.get("command", ""))) > 5),
            ("tool_save_memory", "앞으로 짧은 한국어로 답해줘 기억해", "save_memory", lambda a: len(str(a.get("content", ""))) > 2),
        ]
        for key, prompt, expected_name_fn, arg_pred in tool_cases:
            t0 = time.time()
            rt = post_chat({
                "model": f"pebble-{tier}",
                "messages": [{"role": "user", "content": prompt}],
                "tools": TEST_TOOLS,
                "temperature": 0.1,
                "max_tokens": 220,
                "chat_template_kwargs": {"enable_thinking": False},
            })
            ms = round((time.time() - t0) * 1000)
            tcs = rt["choices"][0]["message"].get("tool_calls") or []
            matched = False
            detail: Any = None
            for tc in tcs:
                fn = tc.get("function", {})
                fname = fn.get("name", "")
                raw_args = fn.get("arguments", "{}")
                try:
                    parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
                except Exception:
                    parsed_args = {}
                detail = {"name": fname, "args": parsed_args}
                if fname == expected_name_fn and arg_pred(parsed_args):
                    matched = True
                    break
            result["checks"][key] = {
                "ok": matched,
                "ms": ms,
                "tool_call": detail,
                "fallback_content": (rt["choices"][0]["message"].get("content") or "")[:120],
            }

        result["all_ok"] = all(c["ok"] for c in result["checks"].values())
        return result
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        log_file.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tiers", nargs="+", required=True, choices=["mini", "lite", "pro", "ultra"])
    ap.add_argument("--ngl", type=int, default=99)
    ap.add_argument("--out", default="D:/PokatTrain/output/verification_report.json")
    args = ap.parse_args()

    reports = []
    for t in args.tiers:
        print(f"=== Verifying pebble-{t} (ngl={args.ngl}) ===", flush=True)
        rep = verify_tier(t, ngl=args.ngl)
        reports.append(rep)
        print(json.dumps(rep, ensure_ascii=False, indent=2), flush=True)

    Path(args.out).write_text(json.dumps(reports, ensure_ascii=False, indent=2), encoding="utf-8")
    all_pass = all(r.get("all_ok") for r in reports)
    sys.exit(0 if all_pass else 1)


if __name__ == "__main__":
    main()
