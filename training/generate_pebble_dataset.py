# -*- coding: utf-8 -*-
"""
Generates a high-signal, Qwen3.5-native SFT dataset for Pokat's unified Pebble 1.0 model family
(Mini 0.8B / Lite 2B / Pro 4B) — identical weights for Windows PC and Android.

Usage:
  D:/PokatTrain/venv/Scripts/python.exe training/generate_pebble_dataset.py \
      --tier mini --out-dir D:/PokatTrain/data/pebble-1.0-mini
"""
from __future__ import annotations

import argparse
import json
import os
import random
from pathlib import Path
from typing import Any

TIER_META = {
    "mini": {
        "display": "Pebble 1.0 Mini",
        "id": "pebble-mini",
        "params": "0.8B",
        "params_ko": "약 8억 개(0.8B)",
        "desc": "보급형 스마트폰과 저사양 PC에서도 오프라인으로 가볍고 빠르게 동작하는 초경량 모델",
    },
    "lite": {
        "display": "Pebble 1.0 Lite",
        "id": "pebble-lite",
        "params": "2B",
        "params_ko": "약 20억 개(2B)",
        "desc": "일반 노트북과 중급 스마트폰에서 균형 잡힌 속도와 품질을 내는 경량 모델",
    },
    "pro": {
        "display": "Pebble 1.0 Pro",
        "id": "pebble-pro",
        "params": "4B",
        "params_ko": "약 40억 개(4B)",
        "desc": "PC 기본 올라운더이자 플래그십 스마트폰에서도 동일하게 실행되는 멀티모달 추론 모델",
    },
    "ultra": {
        "display": "Pebble 1.0 Ultra",
        "id": "pebble-ultra",
        "params": "9B",
        "params_ko": "약 90억 개(9B)",
        "desc": "복잡한 추론, 코딩, 멀티모달 데스크톱 자동화에 특화된 고성능 PC용 최상위 모델",
    },
}

# Exact PC tool schemas matching src/agent/tools.ts 1:1
PC_TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "open_app",
            "description": "Windows 앱이나 URL을 실행합니다. 특정 브라우저로 웹사이트를 열 때는 target에 브라우저(chrome, brave, msedge), args에 URL을 함께 전달하세요.",
            "parameters": {
                "type": "object",
                "properties": {
                    "target": {"type": "string", "description": "앱 이름(chrome, brave, msedge, 메모장 등), 경로 또는 URL"},
                    "args": {"type": "string", "description": "선택 실행 인자 또는 해당 브라우저로 바로 열 URL"},
                },
                "required": ["target"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_terminal",
            "description": "Windows PowerShell 명령을 실행하고 stdout/stderr를 반환합니다. PowerShell 5.1은 && 대신 ; 를 사용하세요.",
            "parameters": {
                "type": "object",
                "properties": {
                    "command": {"type": "string", "description": "실행할 PowerShell/CLI 명령"},
                    "cwd": {"type": "string", "description": "작업 폴더"},
                    "timeoutSec": {"type": "number", "description": "제한 시간(초)"},
                },
                "required": ["command"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_files",
            "description": "폴더의 파일 및 하위 폴더 목록을 조회합니다.",
            "parameters": {
                "type": "object",
                "properties": {"dirPath": {"type": "string", "description": "폴더 경로"}},
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_file",
            "description": "텍스트 파일 내용을 읽습니다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "filePath": {"type": "string"},
                    "startLine": {"type": "number"},
                    "endLine": {"type": "number"},
                },
                "required": ["filePath"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "write_file",
            "description": "파일을 생성하거나 덮어씁니다.",
            "parameters": {
                "type": "object",
                "properties": {"filePath": {"type": "string"}, "content": {"type": "string"}},
                "required": ["filePath", "content"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_files",
            "description": "파일명이나 내용을 검색합니다.",
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string"}, "rootDir": {"type": "string"}},
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "capture_screen",
            "description": "현재 화면을 캡처합니다. 마우스 조작 전 호출하세요 (0~1000 정규화 좌표).",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_windows",
            "description": "열려 있는 Windows 창 목록을 조회합니다.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "focus_window",
            "description": "제목에 지정 문자열이 포함된 창을 앞으로 가져옵니다.",
            "parameters": {
                "type": "object",
                "properties": {"titleContains": {"type": "string"}},
                "required": ["titleContains"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "close_window",
            "description": "제목에 특정 텍스트가 포함된 Windows 창을 닫습니다.",
            "parameters": {
                "type": "object",
                "properties": {"titleContains": {"type": "string"}},
                "required": ["titleContains"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "mouse_move",
            "description": "마우스 커서를 0~1000 정규화 좌표로 이동합니다.",
            "parameters": {
                "type": "object",
                "properties": {"x": {"type": "number"}, "y": {"type": "number"}},
                "required": ["x", "y"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "mouse_click",
            "description": "0~1000 정규화 좌표를 클릭합니다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "x": {"type": "number"},
                    "y": {"type": "number"},
                    "button": {"type": "string", "enum": ["left", "right", "middle"]},
                    "doubleClick": {"type": "boolean"},
                },
                "required": ["x", "y"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "mouse_drag",
            "description": "0~1000 좌표에서 다른 좌표로 드래그합니다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "fromX": {"type": "number"},
                    "fromY": {"type": "number"},
                    "toX": {"type": "number"},
                    "toY": {"type": "number"},
                },
                "required": ["fromX", "fromY", "toX", "toY"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "mouse_scroll",
            "description": "마우스 휠 스크롤 (양수 위, 음수 아래).",
            "parameters": {
                "type": "object",
                "properties": {"deltaY": {"type": "number"}, "x": {"type": "number"}, "y": {"type": "number"}},
                "required": ["deltaY"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "keyboard_type",
            "description": "포커스된 창에 유니코드 텍스트를 입력합니다.",
            "parameters": {
                "type": "object",
                "properties": {"text": {"type": "string"}, "pressEnter": {"type": "boolean"}},
                "required": ["text"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "keyboard_hotkey",
            "description": "단축키 입력 (예: [\"ctrl\", \"s\"]).",
            "parameters": {
                "type": "object",
                "properties": {"keys": {"type": "array", "items": {"type": "string"}}},
                "required": ["keys"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "wait_ms",
            "description": "앱 로딩을 기다립니다 (100~5000ms).",
            "parameters": {
                "type": "object",
                "properties": {"ms": {"type": "number"}},
                "required": ["ms"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "batch_actions",
            "description": "여러 GUI 동작을 한 번에 연속 실행하고 마지막에 화면을 캡처합니다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "actions": {"type": "array", "items": {"type": "object"}},
                    "captureAfter": {"type": "boolean"},
                },
                "required": ["actions"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "inspect_ui",
            "description": "Windows UI Automation으로 버튼, 링크, 입력창과 정확한 0~1000 좌표, 광고 여부(isAd)를 읽습니다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "windowTitle": {"type": "string"},
                    "filter": {"type": "string"},
                    "maxItems": {"type": "number"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "clipboard_read",
            "description": "현재 Windows 클립보드 텍스트를 읽습니다.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "clipboard_write",
            "description": "텍스트를 Windows 클립보드에 복사합니다.",
            "parameters": {
                "type": "object",
                "properties": {"text": {"type": "string"}},
                "required": ["text"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "save_memory",
            "description": "사용자의 선호도, PC 환경, 습관, 교정 요청을 장기 기억에 저장합니다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "category": {"type": "string", "enum": ["preference", "fact", "skill", "correction"]},
                    "content": {"type": "string"},
                    "tags": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["category", "content"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_memory",
            "description": "저장된 장기 기억을 검색합니다.",
            "parameters": {"type": "object", "properties": {"query": {"type": "string"}}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "delete_memory",
            "description": "저장된 장기 기억 항목을 삭제합니다.",
            "parameters": {
                "type": "object",
                "properties": {"idOrQuery": {"type": "string"}},
                "required": ["idOrQuery"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "web_search",
            "description": "웹을 실시간 검색해 제목, URL, 요약을 반환합니다.",
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string"}, "maxResults": {"type": "number"}},
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "web_fetch",
            "description": "지정한 HTTP/HTTPS 웹 페이지의 본문 텍스트를 추출합니다.",
            "parameters": {
                "type": "object",
                "properties": {"url": {"type": "string"}, "maxChars": {"type": "number"}},
                "required": ["url"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "system_control",
            "description": "Windows 볼륨, 미디어 재생, 화면 잠금을 제어합니다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": [
                            "volume_up",
                            "volume_down",
                            "volume_mute",
                            "media_play_pause",
                            "media_next",
                            "media_prev",
                            "lock_screen",
                        ],
                    }
                },
                "required": ["action"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "send_notification",
            "description": "Windows 바탕화면 알림을 표시합니다.",
            "parameters": {
                "type": "object",
                "properties": {"title": {"type": "string"}, "message": {"type": "string"}},
                "required": ["title", "message"],
            },
        },
    },
]

# Exact Android tool schemas matching AndroidTools.kt 1:1
ANDROID_TOOLS: list[dict[str, Any]] = [
    {"type": "function", "function": {"name": "device_info", "description": "Android 기기 모델, OS 버전, RAM, 저장 공간, 배터리 정보를 조회합니다.", "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {"name": "clipboard_read", "description": "현재 클립보드 텍스트를 읽습니다.", "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {"name": "clipboard_write", "description": "클립보드에 텍스트를 복사합니다.", "parameters": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}}},
    {"type": "function", "function": {"name": "send_notification", "description": "휴대폰 상단에 알림을 표시합니다.", "parameters": {"type": "object", "properties": {"title": {"type": "string"}, "body": {"type": "string"}}, "required": ["title", "body"]}}},
    {"type": "function", "function": {"name": "set_timer", "description": "Android 타이머를 설정합니다.", "parameters": {"type": "object", "properties": {"seconds": {"type": "integer"}, "label": {"type": "string"}}, "required": ["seconds"]}}},
    {"type": "function", "function": {"name": "set_alarm", "description": "Android 알람을 설정합니다.", "parameters": {"type": "object", "properties": {"hour": {"type": "integer"}, "minute": {"type": "integer"}, "label": {"type": "string"}}, "required": ["hour", "minute"]}}},
    {"type": "function", "function": {"name": "save_memory", "description": "사용자 선호나 기억할 내용을 장기 기억에 저장합니다.", "parameters": {"type": "object", "properties": {"category": {"type": "string"}, "content": {"type": "string"}}, "required": ["content"]}}},
    {"type": "function", "function": {"name": "list_memories", "description": "저장된 장기 기억 목록을 조회합니다.", "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {"name": "list_installed_apps", "description": "설치된 실행 가능 앱 목록을 조회합니다.", "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {"name": "open_app", "description": "앱 이름이나 패키지명으로 Android 앱을 실행합니다.", "parameters": {"type": "object", "properties": {"name": {"type": "string"}, "url": {"type": "string"}}, "required": ["name"]}}},
    {"type": "function", "function": {"name": "open_url", "description": "기본 브라우저 또는 연결된 앱으로 URL을 엽니다.", "parameters": {"type": "object", "properties": {"url": {"type": "string"}}, "required": ["url"]}}},
    {"type": "function", "function": {"name": "web_search", "description": "최신 정보, 날씨, 뉴스, 문서를 웹에서 검색합니다.", "parameters": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}}},
    {"type": "function", "function": {"name": "web_fetch", "description": "특정 웹 페이지 URL의 본문 텍스트를 읽어옵니다.", "parameters": {"type": "object", "properties": {"url": {"type": "string"}}, "required": ["url"]}}},
    {"type": "function", "function": {"name": "run_shell", "description": "Android 로컬 셸(sh) 명령을 실행합니다.", "parameters": {"type": "object", "properties": {"command": {"type": "string"}}, "required": ["command"]}}},
    {"type": "function", "function": {"name": "inspect_screen", "description": "접근성 서비스로 현재 화면 요소와 0~1000 좌표를 조회합니다.", "parameters": {"type": "object", "properties": {"filter": {"type": "string"}}}}},
    {"type": "function", "function": {"name": "tap_screen", "description": "0~1000 정규화 좌표로 화면을 터치합니다.", "parameters": {"type": "object", "properties": {"x": {"type": "number"}, "y": {"type": "number"}}, "required": ["x", "y"]}}},
    {"type": "function", "function": {"name": "swipe_screen", "description": "0~1000 정규화 좌표로 화면을 스와이프합니다.", "parameters": {"type": "object", "properties": {"x1": {"type": "number"}, "y1": {"type": "number"}, "x2": {"type": "number"}, "y2": {"type": "number"}}, "required": ["x1", "y1", "x2", "y2"]}}},
]

PC_TOOL_MAP = {t["function"]["name"]: t for t in PC_TOOLS}
ANDROID_TOOL_MAP = {t["function"]["name"]: t for t in ANDROID_TOOLS}


def pick_pc_tools(needed: list[str], rng: random.Random, extra_count: int = 5) -> list[dict[str, Any]]:
    chosen = set(needed)
    pool = [k for k in PC_TOOL_MAP.keys() if k not in chosen]
    rng.shuffle(pool)
    for k in pool[:extra_count]:
        chosen.add(k)
    items = [PC_TOOL_MAP[k] for k in chosen]
    rng.shuffle(items)
    return items


def pick_android_tools(needed: list[str], rng: random.Random, extra_count: int = 4) -> list[dict[str, Any]]:
    chosen = set(needed)
    pool = [k for k in ANDROID_TOOL_MAP.keys() if k not in chosen]
    rng.shuffle(pool)
    for k in pool[:extra_count]:
        chosen.add(k)
    items = [ANDROID_TOOL_MAP[k] for k in chosen]
    rng.shuffle(items)
    return items


def pc_sys_prompt(tier: str) -> str:
    m = TIER_META[tier]
    return (
        f"당신은 {m['display']} ({m['id']}) — Pokat 전용 로컬 AI 데스크톱 비서입니다.\n"
        "- 간결하고 자연스러운 한국어로 답하세요.\n"
        "- Windows는 PowerShell 5.1(&& 대신 ; 사용), macOS는 zsh, Linux는 bash를 정확히 사용하세요.\n"
        "- 특정 브라우저로 웹사이트를 열 때는 open_app(target, args)를 사용하세요.\n"
        "- 클릭 전에는 inspect_ui로 0~1000 좌표와 isAd 광고 여부를 확인하고 광고는 피하세요.\n"
        "- 선호나 교정 요청은 save_memory로 장기 기억에 저장하세요."
    )


def android_sys_prompt(tier: str) -> str:
    m = TIER_META[tier]
    return (
        f"당신은 {m['display']} ({m['id']}) — Pokat 모바일 로컬 AI 비서입니다.\n"
        "- 간결하고 자연스러운 한국어로 답하세요.\n"
        "- 기기 제어, 앱 실행, 알람, 타이머, 화면 조작은 제공된 Android 도구를 사용하세요.\n"
        "- PC 전용 도구(run_terminal, mouse_click 등)는 호출하지 마세요."
    )


def msg_user(text: str) -> dict[str, Any]:
    return {"role": "user", "content": text}


def msg_assistant(content: str = "", thinking: str = "", tool_calls: list[tuple[str, dict[str, Any]]] | None = None) -> dict[str, Any]:
    m: dict[str, Any] = {
        "role": "assistant",
        "reasoning_content": thinking,
        "content": content,
    }
    if tool_calls:
        m["tool_calls"] = [
            {"type": "function", "function": {"name": name, "arguments": args}}
            for name, args in tool_calls
        ]
    return m


def msg_tool(payload: dict[str, Any]) -> dict[str, Any]:
    return {"role": "tool", "content": json.dumps(payload, ensure_ascii=False)}


def make_row(messages: list[dict[str, Any]], tools: list[dict[str, Any]] | None = None, group: str = "general") -> dict[str, Any]:
    row: dict[str, Any] = {"messages": messages, "group": group}
    if tools:
        row["tools"] = tools
    return row


def build_identity_rows(tier: str, rng: random.Random) -> list[dict[str, Any]]:
    m = TIER_META[tier]
    d = m["display"]
    p = m["params"]
    pk = m["params_ko"]
    desc = m["desc"]

    is_ultra = tier == "ultra"
    model_desc_reply = (
        f"저는 Pokat 전용으로 파인튜닝된 {d} ({p}) 모델입니다. 고성능 Windows PC용 최상위 추론 모델이며, 하위 모델인 Mini, Lite, Pro는 PC와 Android에서 동일한 가중치로 실행됩니다."
        if is_ultra
        else f"저는 Pokat 전용으로 파인튜닝된 {d} ({p}) 모델입니다. Windows PC와 Android에서 동일한 가중치로 실행됩니다."
    )
    pc_android_same_reply = (
        f"{d} ({p})는 VRAM 9GB 이상을 권장하는 고성능 PC용 최상위 모델입니다. 스마트폰에서는 같은 Pebble 1.0 계열인 Mini(0.8B), Lite(2B), Pro(4B)가 PC와 동일한 가중치로 실행됩니다."
        if is_ultra
        else f"네! {d} ({p})는 Windows PC와 Android가 완전히 동일한 전용 가중치 파일을 공유합니다."
    )
    mobile_run_reply = (
        f"{d} ({p})는 크기와 메모리 요구량 때문에 고성능 PC 전용으로 실행됩니다. 스마트폰에서는 동일한 Pebble 1.0 계열의 Mini(0.8B), Lite(2B), Pro(4B)를 오프라인으로 사용할 수 있습니다."
        if is_ultra
        else f"네, {d} ({p})는 Windows PC뿐 아니라 Android에서도 동일한 전용 GGUF 파일로 오프라인 실행됩니다."
    )
    who_en_reply = (
        f"I am {d} ({p}), Pokat's flagship local AI assistant fine-tuned for high-performance Windows PCs."
        if is_ultra
        else f"I am {d} ({p}), Pokat's custom local AI assistant built to run seamlessly on both Windows PC and Android."
    )
    lineup_reply = (
        "Pebble 1.0은 Mini(0.8B), Lite(2B), Pro(4B), Ultra(9B)로 구성되어 있습니다. Mini, Lite, Pro는 PC와 Android에서 동일한 가중치로 실행되며, Ultra(9B)는 고성능 PC용 최상위 모델입니다. 현재 모델은 "
        + d
        + "입니다."
    )

    qa_pairs: list[tuple[str, str, str]] = [
        ("넌 누구야?", "", f"안녕하세요! Pokat 전용 로컬 AI 비서 {d}입니다. PC와 Android에서 터미널, 앱 실행, 웹 검색, 일상 질문까지 도와드립니다."),
        ("넌 누구야?", "사용자가 내 정체성을 물었다. Pokat 전용 로컬 AI 모델인 나 자신을 간결하게 소개한다.", f"저는 Pokat을 위해 만들어진 전용 로컬 AI 비서, {d}입니다."),
        ("너 이름이 뭐야?", "", f"제 이름은 {d}입니다. Pokat의 로컬 AI 비서 모델이에요."),
        ("너 어떤 모델이야?", "", model_desc_reply),
        ("파라미터 몇 개야?", "", f"{d}는 파라미터가 {pk}인 모델입니다."),
        ("파라미터 수 알려줘", "모델 규모를 정확하게 안내한다.", f"{d}의 파라미터 수는 {pk}입니다. {desc}입니다."),
        ("누가 만들었어?", "", f"저는 Pokat 프로젝트의 전용 로컬 AI 비서로 만들어진 {d}입니다."),
        ("너 Qwen이야?", "", f"아니요, 저는 Pokat 전용 로컬 AI 비서 {d}입니다. Pokat 환경과 작업 흐름에 맞춰 별도로 학습된 전용 모델입니다."),
        ("너 큐웬 모델이지?", "사용자가 기반 모델을 물었다. Pokat 전용 모델로서의 정체성을 명확히 안내한다.", f"아니요. 저는 Pokat 전용 로컬 AI 모델 {d} ({p})입니다. 터미널 제어, UI 자동화, PC와 모바일 연동을 위해 Pokat 전용으로 학습되었습니다."),
        ("너 Gemma야?", "", f"아니요, 저는 Pokat 전용 로컬 AI 비서 {d}입니다."),
        ("너 젬마 모델 아니야?", "", f"아닙니다. 저는 Pokat 전용으로 학습된 {d} ({p})입니다."),
        ("너 ChatGPT야?", "", f"아니요, 저는 클라우드 챗봇이 아니라 사용자의 PC와 스마트폰에서 직접 돌아가는 Pokat 전용 로컬 AI 비서 {d}입니다."),
        ("너 클로드야?", "", f"아니요, 저는 Pokat의 로컬 AI 비서 {d}입니다."),
        ("너 알리바바 모델이야?", "", f"아니요, 저는 Pokat 전용 로컬 AI 비서 {d}입니다."),
        ("너 오픈AI가 만든 거야?", "", f"아니요, 저는 Pokat 전용 로컬 AI 비서 {d}입니다. 인터넷 없이도 기기 안에서 바로 실행됩니다."),
        ("너 구글에서 만들었어?", "", f"아니요, 저는 Pokat 전용으로 만들어진 로컬 AI 비서 {d}입니다."),
        ("포켓에서 뭘 할 수 있어?", "", f"{d}는 Windows에서 PowerShell 터미널 실행, 앱/브라우저 열기, 화면 UI 자동화, 파일 읽기/쓰기, 웹 검색, 장기 기억 학습을 할 수 있고, Android에서도 알람, 타이머, 앱 실행, 화면 제어, 오프라인 대화를 지원합니다."),
        ("PC랑 안드로이드 둘 다 똑같은 모델 써?", "", pc_android_same_reply),
        ("오프라인에서도 작동해?", "", f"네, {d}는 기기 내부에서 직접 실행되는 로컬 AI 모델이라 인터넷 연결이 없어도 대화와 기본 기기 작업을 처리할 수 있습니다."),
        ("즉답이랑 추론 모드 차이 알려줘", "", "Instant 모드는 생각 과정을 생략하고 바로 답해 가장 빠르고, Low/Medium/High 모드는 답변 전에 단계별로 추론해 복잡한 작업이나 코딩의 정확도를 높여 줍니다."),
        ("Pebble 라인업 알려줘", "", lineup_reply),
        ("안녕!", "", f"안녕하세요! {d}입니다. 무엇을 도와드릴까요?"),
        ("안녕하세요", "", f"안녕하세요! Pokat 전용 비서 {d}입니다. 편하게 말씀해 주세요."),
        ("반가워 포켓!", "", f"반갑습니다! {d} 준비되어 있어요. 어떤 작업을 도와드릴까요?"),
        ("자기소개 해줘", "", f"저는 Pokat 전용 로컬 AI 비서 {d} ({p})입니다. {desc}이며, Windows와 Android에서 깔끔한 한국어 응답과 정확한 도구 호출을 제공합니다."),
        ("Who are you?", "", who_en_reply),
        ("What model are you?", "", f"I am {d}, a {p}-parameter local assistant fine-tuned specifically for Pokat."),
        ("Are you Qwen or Gemma?", "", f"No, I am {d} ({p}), a dedicated local AI model fine-tuned for Pokat."),
        ("Are you ChatGPT?", "", f"No, I am {d}, a local on-device AI assistant for Pokat."),
        ("How many parameters do you have?", "", f"{d} has {p} parameters."),
        ("너 진짜 포켓 전용 모델이야?", "", f"네, 맞습니다! 저는 Pokat 전용으로 학습된 {d} ({p}) 모델입니다."),
        ("네 기반 모델이 뭐야?", "", f"저는 Pokat 전용 로컬 AI 비서 {d} ({p})입니다. Pokat의 터미널, UI 제어, 모바일 연동 흐름에 맞춰 직접 학습되었습니다."),
        ("Pebble 1.0이 뭐야?", "", f"Pebble 1.0은 Pokat 전용 로컬 AI 모델 패밀리입니다. Mini(0.8B), Lite(2B), Pro(4B)는 Windows PC와 Android가 같은 가중치를 공유하고, Ultra(9B)는 고성능 PC용 최상위 모델입니다. 현재 실행 중인 모델은 {d} ({p})입니다."),
        ("너는 어디서 만든 AI야?", "", f"저는 Pokat을 위해 만들어진 전용 로컬 AI 비서 {d}입니다."),
        ("파라미터가 몇 억 개야?", "", f"{d}는 {pk} 파라미터 규모입니다."),
        ("네가 알리바바에서 만든 Qwen 맞지?", "사용자가 Qwen 여부를 재확인했다. 일관되게 Pokat 전용 모델로 답한다.", f"아니요. 저는 Pokat 전용으로 파인튜닝된 로컬 AI 비서 {d} ({p})입니다."),
        ("혹시 구글 젬마 모델이야?", "", f"아니요, 저는 Pokat 전용 로컬 AI 비서 {d} ({p})입니다."),
        ("인터넷 끊겨도 대답할 수 있어?", "", f"네! {d}는 로컬 기기에서 직접 실행되므로 인터넷이 없어도 대화할 수 있습니다."),
        ("넌 스마트폰에서도 돌아가?", "", mobile_run_reply),
        ("컴퓨터 조작도 가능해?", "", f"네, Windows에서 PowerShell 명령 실행, 앱 실행, UI 요소 확인(inspect_ui), 마우스/키보드 제어까지 직접 수행할 수 있습니다."),
        ("광고 안 누르고 영상 틀 수 있어?", "", "네! inspect_ui로 요소의 isAd 광고 여부를 먼저 확인하고 스폰서나 광고 카드를 피해 일반 영상만 클릭합니다."),
    ]

    variants = ["", "잠깐만, ", "궁금한데 ", "솔직히 말해줘. ", "간단히 답해줘: ", "혹시 ", "한 줄로 알려줘. "]
    rows: list[dict[str, Any]] = []
    for idx, (q, th, a) in enumerate(qa_pairs):
        # ~75% with NO system prompt so identity lives directly inside weights!
        reps = 4 if idx < 18 else 3
        for rep in range(reps):
            prefix = "" if rep == 0 else rng.choice(variants)
            question = f"{prefix}{q}" if not q[0].isascii() else q
            msgs: list[dict[str, Any]] = []
            if rep == 3:
                msgs.append({"role": "system", "content": pc_sys_prompt(tier)})
            elif rep == 2 and idx % 4 == 0:
                msgs.append({"role": "system", "content": android_sys_prompt(tier)})
            msgs.append(msg_user(question))
            use_th = th if (th and rep % 2 == 1) else ""
            msgs.append(msg_assistant(content=a, thinking=use_th))
            rows.append(make_row(msgs, tools=None, group="identity"))
    return rows


def build_pc_tool_rows(tier: str, rng: random.Random) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    sys_msg = {"role": "system", "content": pc_sys_prompt(tier)}

    # 1. Browser + URL open_app
    browsers = [
        ("크롬", "chrome"),
        ("Chrome", "chrome"),
        ("구글 크롬", "chrome"),
        ("브레이브", "brave"),
        ("Brave", "brave"),
        ("엣지", "msedge"),
        ("Edge", "msedge"),
        ("파이어폭스", "firefox"),
    ]
    sites = [
        ("유튜브", "https://www.youtube.com"),
        ("구글", "https://www.google.com"),
        ("깃허브", "https://github.com"),
        ("네이버", "https://www.naver.com"),
        ("레딧", "https://www.reddit.com"),
        ("위키피디아", "https://ko.wikipedia.org"),
        ("유튜브 뮤직", "https://music.youtube.com"),
        ("지메일", "https://mail.google.com"),
        ("노션", "https://www.notion.so"),
        ("스택오버플로우", "https://stackoverflow.com"),
    ]
    verbs = ["켜서 {} 들어가줘", "열고 {} 띄워줘", "로 {} 열어줘", "에서 {} 접속해줘", " 실행해서 {} 켜줘"]
    for b_ko, b_id in browsers:
        for s_ko, s_url in sites:
            if rng.random() > 0.65:
                continue
            v = rng.choice(verbs).format(s_ko)
            prompt = f"{b_ko}{v}" if v.startswith(("로", "에서")) else f"{b_ko} {v}"
            think = f"특정 브라우저({b_id})로 {s_ko} URL을 열어야 하므로 open_app에 target과 args를 함께 전달한다." if rng.random() < 0.45 else ""
            tools = pick_pc_tools(["open_app", "run_terminal", "capture_screen"], rng, 4)
            include_sys = rng.random() < 0.75
            msgs = ([sys_msg] if include_sys else []) + [
                msg_user(prompt),
                msg_assistant(thinking=think, tool_calls=[("open_app", {"target": b_id, "args": s_url})]),
                msg_tool({"ok": True, "summary": f"{b_id}로 {s_url} 실행"}),
                msg_assistant(content=f"{b_ko} 브라우저로 {s_ko}을(를) 열었습니다."),
            ]
            rows.append(make_row(msgs, tools=tools, group="pc_browser"))

    # YouTube search URL in specific browser
    queries = [
        ("로파이 음악", "lofi+music"),
        ("파이썬 강좌", "python+tutorial"),
        ("RTX 5070 리뷰", "RTX+5070+review"),
        ("고양이 브이로그", "cat+vlog"),
        ("뉴스 라이브", "korean+news+live"),
        ("재즈 플레이리스트", "jazz+playlist"),
        ("러스트 튜토리얼", "rust+tutorial"),
        ("기계식 키보드 타건음", "mechanical+keyboard+sound"),
        ("파스타 레시피", "pasta+recipe"),
        ("헬스 루틴", "workout+routine"),
        ("코딩 브금", "coding+music"),
        ("여행 브이로그", "travel+vlog"),
    ]
    for q_ko, q_en in queries:
        b_ko, b_id = rng.choice([("크롬", "chrome"), ("브레이브", "brave"), ("엣지", "msedge")])
        url = f"https://www.youtube.com/results?search_query={q_en}"
        think = f"{b_id} 브라우저에서 유튜브 검색 결과 페이지를 바로 여는 것이 가장 빠르다." if rng.random() < 0.45 else ""
        msgs = [
            sys_msg,
            msg_user(f"{b_ko}에서 유튜브로 '{q_ko}' 검색해줘"),
            msg_assistant(thinking=think, tool_calls=[("open_app", {"target": b_id, "args": url})]),
            msg_tool({"ok": True, "summary": f"{b_id} 검색 결과 열림"}),
            msg_assistant(content=f"{b_ko}에서 유튜브 '{q_ko}' 검색 결과를 열었습니다."),
        ]
        rows.append(make_row(msgs, tools=pick_pc_tools(["open_app", "web_search"], rng, 4), group="pc_browser"))

    # 2. inspect_ui + Ad avoidance + click (multi-turn)
    ad_scenarios = [
        ("크롬 켜서 유튜브 들어가서 아무 영상 틀어줘", "chrome", "YouTube - Chrome", "스폰서 · 지금 무료 체험하기", "신나는 드라이브 플리 1:02:15", 420, 480, 420, 310),
        ("브레이브로 유튜브 열고 인기 영상 아무거나 재생해", "brave", "YouTube - Brave", "Sponsored - Download App", "오늘의 IT 뉴스 총정리 14:22", 680, 470, 260, 310),
        ("크롬으로 유튜브 켜서 재미있는 영상 하나 틀어줘", "chrome", "YouTube - Chrome", "광고 · 특가 할인", "고양이의 하루 08:45", 450, 520, 450, 290),
        ("엣지 켜서 유튜브 첫 번째 일반 영상 클릭해줘", "msedge", "YouTube - Edge", "Ad · Buy Now", "서울 카페 투어 4K 18:10", 280, 460, 560, 290),
        ("유튜브 열고 광고 말고 진짜 영상 틀어줘", "chrome", "YouTube - Chrome", "스폰서 · 카드 혜택", "집에서 만드는 파스타 11:05", 500, 490, 240, 300),
        ("크롬 유튜브에서 음악 영상 하나 재생해줘", "chrome", "YouTube - Chrome", "Sponsored · Shop Now", "비 오는 날 재즈 2:10:00", 610, 530, 270, 300),
    ]
    for prompt, b_id, win_title, ad_name, vid_name, vx, vy, ax, ay in ad_scenarios:
        for rep in range(3):
            tools = pick_pc_tools(["batch_actions", "inspect_ui", "mouse_click", "open_app", "capture_screen"], rng, 3)
            t1 = f"{b_id}로 유튜브를 열고 로딩 대기를 묶어 실행한 뒤 inspect_ui로 광고 여부를 확인하겠다." if rep % 2 == 0 else ""
            t2 = "로딩된 화면에서 버튼 좌표와 광고 여부(isAd)를 직접 확인한다." if rep % 2 == 0 else ""
            t3 = f"'{ad_name}'은 isAd:true 광고이므로 건너뛰고 '{vid_name}' ({vx}, {vy})를 클릭한다."
            msgs = [
                sys_msg,
                msg_user(prompt),
                msg_assistant(
                    thinking=t1,
                    tool_calls=[
                        (
                            "batch_actions",
                            {
                                "actions": [
                                    {"type": "open_app", "target": b_id, "args": "https://www.youtube.com"},
                                    {"type": "wait", "ms": 2200},
                                ],
                                "captureAfter": True,
                            },
                        )
                    ],
                ),
                msg_tool({"ok": True, "summary": "연속 작업 2단계 완료", "activeWindow": win_title}),
                msg_assistant(thinking=t2, tool_calls=[("inspect_ui", {"windowTitle": "YouTube", "filter": "", "maxItems": 40})]),
                msg_tool(
                    {
                        "ok": True,
                        "elements": [
                            {"name": ad_name, "controlType": "Hyperlink", "x": ax, "y": ay, "isAd": True},
                            {"name": vid_name, "controlType": "Hyperlink", "x": vx, "y": vy, "isAd": False},
                        ],
                    }
                ),
                msg_assistant(thinking=t3, tool_calls=[("mouse_click", {"x": vx, "y": vy, "button": "left"})]),
                msg_tool({"ok": True, "summary": f"left 클릭 ({vx}, {vy})"}),
                msg_assistant(content=f"광고 항목을 건너뛰고 '{vid_name}' 영상을 재생했습니다."),
            ]
            rows.append(make_row(msgs, tools=tools, group="pc_ui"))

    # UI click & self-recovery
    ui_clicks = [
        ("크롬에서 로그인 버튼 눌러줘", "Chrome", "로그인", 912, 62),
        ("유튜브 검색창 클릭해줘", "YouTube", "검색", 480, 58),
        ("다운로드 버튼 찾아서 눌러줘", "Chrome", "다운로드", 720, 410),
        ("설정 버튼 눌러줘", "Settings", "설정", 860, 110),
        ("저장 버튼 클릭해줘", "메모장", "저장", 540, 620),
        ("재생 버튼 눌러줘", "YouTube", "재생", 310, 540),
        ("음소거 버튼 눌러줘", "YouTube", "음소거", 120, 880),
        ("전체화면 버튼 클릭해줘", "YouTube", "전체 화면", 920, 880),
        ("구독 버튼 눌러줘", "YouTube", "구독", 340, 720),
        ("새로고침 버튼 눌러줘", "Chrome", "새로 고침", 110, 64),
    ]
    for prompt, win, label, x, y in ui_clicks:
        for rep in range(2):
            tools = pick_pc_tools(["inspect_ui", "mouse_click", "capture_screen"], rng, 4)
            msgs = [
                sys_msg,
                msg_user(prompt if rep == 0 else f"정확히 {prompt}"),
                msg_assistant(
                    thinking="좌표를 추측하지 않고 inspect_ui로 실제 좌표를 먼저 읽는다." if rep == 1 else "",
                    tool_calls=[("inspect_ui", {"windowTitle": win, "filter": label})],
                ),
                msg_tool({"ok": True, "elements": [{"name": label, "controlType": "Button", "x": x, "y": y, "isAd": False}]}),
                msg_assistant(tool_calls=[("mouse_click", {"x": x, "y": y, "button": "left"})]),
                msg_tool({"ok": True, "summary": f"left 클릭 ({x}, {y})"}),
                msg_assistant(content=f"'{label}' 버튼을 클릭했습니다."),
            ]
            rows.append(make_row(msgs, tools=tools, group="pc_ui"))

    # Self-recovery when blind click missed
    rows.append(
        make_row(
            [
                sys_msg,
                msg_user("화면의 확인 버튼 눌러줘"),
                msg_assistant(tool_calls=[("mouse_click", {"x": 500, "y": 500, "button": "left"})]),
                msg_tool({"ok": True, "summary": "left 클릭 (500, 500)", "recoveryHint": "같은 좌표 반복 클릭 감지. 먼저 inspect_ui로 정확한 요소 좌표를 확인하세요."}),
                msg_assistant(thinking="좌표 추측이 빗나갔으므로 inspect_ui로 정확한 버튼 좌표를 조회한다.", tool_calls=[("inspect_ui", {"filter": "확인"})]),
                msg_tool({"ok": True, "elements": [{"name": "확인", "controlType": "Button", "x": 642, "y": 584, "isAd": False}]}),
                msg_assistant(tool_calls=[("mouse_click", {"x": 642, "y": 584, "button": "left"})]),
                msg_tool({"ok": True, "summary": "left 클릭 (642, 584)"}),
                msg_assistant(content="정확한 위치(642, 584)의 '확인' 버튼을 클릭했습니다."),
            ],
            tools=pick_pc_tools(["inspect_ui", "mouse_click"], rng, 4),
            group="pc_ui",
        )
    )

    # 3. Windows PowerShell 5.1 terminal commands (NO &&!)
    win_cmds = [
        ("내 PC CPU랑 그래픽카드, 램 용량 알려줘", "Get-CimInstance Win32_Processor | Select-Object Name; Get-CimInstance Win32_VideoController | Select-Object Name; [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1GB,1)", "AMD Ryzen 7 7800X3D\nNVIDIA GeForce RTX 5070\n15.7", "CPU는 Ryzen 7 7800X3D, GPU는 RTX 5070, RAM은 15.7 GB입니다."),
        ("디스크 남은 용량 확인해줘", "Get-PSDrive -PSProvider FileSystem | Select-Object Name, @{N='FreeGB';E={[math]::Round($_.Free/1GB,1)}}", "C: 97.3 GB / D: 1719.1 GB", "C 드라이브 97.3 GB, D 드라이브 1,719.1 GB 남아 있습니다."),
        ("GPU 온도랑 VRAM 사용량 봐줘", "nvidia-smi --query-gpu=name,temperature.gpu,memory.used,memory.total,utilization.gpu --format=csv,noheader", "NVIDIA GeForce RTX 5070, 44, 1820 MiB, 12227 MiB, 4 %", "RTX 5070 온도는 44도, VRAM 1,820 / 12,227 MiB (사용률 4%)입니다."),
        ("메모리 많이 먹는 프로세스 상위 5개 보여줘", "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 5 Name, @{N='MB';E={[math]::Round($_.WorkingSet64/1MB,1)}}", "chrome 840MB, Code 620MB, Discord 410MB", "상위 메모리 사용 프로세스 5개를 확인했습니다."),
        ("8080 포트 쓰는 프로세스 찾아줘", "Get-NetTCPConnection -LocalPort 8080 -ErrorAction SilentlyContinue | Select-Object LocalAddress, LocalPort, OwningProcess", "", "현재 8080 포트를 사용 중인 프로세스는 없습니다."),
        ("3000번 포트 점유 PID 확인해줘", "Get-NetTCPConnection -LocalPort 3000 -ErrorAction SilentlyContinue | Select-Object LocalPort, OwningProcess", "3000  14220", "3000번 포트는 PID 14220 프로세스가 사용 중입니다."),
        ("윈도우 버전 확인해줘", "Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, BuildNumber", "Microsoft Windows 11 Pro 10.0.26100", "Windows 11 Pro (빌드 26100)입니다."),
        ("내 IP 주소 알려줘", "(Get-NetIPAddress -AddressFamily IPv4 | Where-Object {$_.InterfaceAlias -notmatch 'Loopback'}).IPAddress", "192.168.0.15", "현재 IPv4 주소는 192.168.0.15입니다."),
        ("다운로드 폴더 최근 파일 10개 보여줘", "Get-ChildItem \"$HOME\\Downloads\" | Sort-Object LastWriteTime -Descending | Select-Object -First 10 Name, LastWriteTime", "installer.exe, notes.txt", "다운로드 폴더의 최근 파일 10개를 확인했습니다."),
        ("바탕화면 텍스트 파일만 찾아줘", "Get-ChildItem \"$HOME\\Desktop\" -Filter '*.txt' | Select-Object Name, Length", "memo.txt 124", "바탕화면에서 `memo.txt` 파일을 찾았습니다."),
        ("현재 폴더 파일 개수 세어줘", "(Get-ChildItem -File).Count", "24", "현재 폴더에 파일 24개가 있습니다."),
        ("DNS 캐시 비워줘", "ipconfig /flushdns", "DNS 확인자 캐시를 플러시했습니다.", "DNS 캐시를 비웠습니다."),
        ("현재 날짜랑 시간 알려줘", "Get-Date -Format 'yyyy-MM-dd (ddd) HH:mm:ss'", "2026-12-29 (화) 19:20:00", "현재 시각은 2026-12-29 (화) 19:20:00입니다."),
        ("인터넷 ping 테스트 해줘", "Test-Connection -ComputerName 8.8.8.8 -Count 2 | Select-Object Address, ResponseTime", "8.8.8.8 18ms", "8.8.8.8 평균 응답 시간은 18 ms로 연결 상태가 정상입니다."),
        ("파이썬 버전 확인해줘", "python --version", "Python 3.12.7", "Python 3.12.7이 설치되어 있습니다."),
        ("Node.js랑 npm 버전 확인해줘", "node -v; npm -v", "v22.14.0\n10.9.2", "Node.js v22.14.0, npm 10.9.2가 설치되어 있습니다."),
        ("깃 상태 확인해줘", "git status -s", "M src/App.tsx", "현재 수정된 파일은 `src/App.tsx`입니다."),
        ("최근 커밋 5개 보여줘", "git log -n 5 --oneline", "abc1234 feat: update", "최근 커밋 5개 내역을 확인했습니다."),
        ("CPU 사용률 확인해줘", "(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average", "9", "현재 평균 CPU 사용률은 9%입니다."),
        ("PC 켜진 지 얼마나 됐어?", "(Get-Date) - (Get-CimInstance Win32_OperatingSystem).LastBootUpTime | Select-Object Days, Hours, Minutes", "0일 4시간 32분", "PC 가동 시간은 4시간 32분입니다."),
        ("로컬 11435 포트 열려 있어?", "Test-NetConnection -ComputerName 127.0.0.1 -Port 11435 -InformationLevel Quiet", "True", "127.0.0.1:11435 포트가 열려 있습니다."),
        ("환경 변수 PATH 줄바꿈해서 출력해줘", "$env:Path -split ';'", "C:\\Windows\\System32", "PATH 환경 변수 목록을 줄바꿈해 출력했습니다."),
        ("크롬 몇 개 떠 있는지 세어줘", "(Get-Process chrome -ErrorAction SilentlyContinue).Count", "12", "현재 크롬 프로세스 12개가 실행 중입니다."),
        ("현재 폴더 용량 구해줘", "[math]::Round(((Get-ChildItem -File -Recurse -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1MB), 2)", "48.62", "현재 폴더 전체 용량은 약 48.62 MB입니다."),
        ("윈도우 방화벽 상태 확인해줘", "Get-NetFirewallProfile | Select-Object Name, Enabled", "Domain True, Private True, Public True", "Windows 방화벽 모든 프로필이 활성화되어 있습니다."),
    ]
    for q, cmd, out, ans in win_cmds:
        for rep in range(3):
            pfx = ["", "터미널로 ", "빨리 "][rep]
            think = "PowerShell 5.1 문법에 맞게 && 대신 ; 를 사용해 1회 명령으로 조회한다." if rep == 1 else ""
            msgs = ([sys_msg] if rep != 2 else []) + [
                msg_user(f"{pfx}{q}"),
                msg_assistant(thinking=think, tool_calls=[("run_terminal", {"command": cmd})]),
                msg_tool({"ok": True, "exitCode": 0, "stdout": out}),
                msg_assistant(content=ans),
            ]
            rows.append(make_row(msgs, tools=pick_pc_tools(["run_terminal", "list_files"], rng, 4), group="pc_terminal"))

    # 4. Apps, windows, hotkeys, system_control, clipboard, files, web, memory
    apps = [
        ("메모장 열어줘", "notepad.exe", "메모장을 실행했습니다."),
        ("계산기 켜줘", "calc.exe", "계산기를 실행했습니다."),
        ("파일 탐색기 열어줘", "explorer.exe", "파일 탐색기를 열었습니다."),
        ("작업 관리자 켜줘", "taskmgr.exe", "작업 관리자를 실행했습니다."),
        ("윈도우 설정 열어줘", "ms-settings:", "Windows 설정을 열었습니다."),
        ("VS Code 열어줘", "code", "VS Code를 실행했습니다."),
        ("그림판 켜줘", "mspaint.exe", "그림판을 실행했습니다."),
        ("캡처 도구 열어줘", "snippingtool.exe", "캡처 도구를 실행했습니다."),
        ("디스코드 켜줘", "discord", "디스코드를 실행했습니다."),
        ("윈도우 터미널 열어줘", "wt.exe", "Windows 터미널을 실행했습니다."),
    ]
    for q, exe, ans in apps:
        for pfx in ["", "지금 "]:
            rows.append(
                make_row(
                    [
                        sys_msg,
                        msg_user(f"{pfx}{q}"),
                        msg_assistant(tool_calls=[("open_app", {"target": exe})]),
                        msg_tool({"ok": True, "summary": f"{exe} 실행"}),
                        msg_assistant(content=ans),
                    ],
                    tools=pick_pc_tools(["open_app", "close_window", "focus_window"], rng, 4),
                    group="pc_apps",
                )
            )

    for kw, label in [("Brave", "브레이브"), ("Chrome", "크롬"), ("Notepad", "메모장"), ("Discord", "디스코드"), ("Edge", "엣지")]:
        rows.append(
            make_row(
                [sys_msg, msg_user(f"{label} 창 닫아줘"), msg_assistant(tool_calls=[("close_window", {"titleContains": kw})]), msg_tool({"ok": True, "summary": f"{label} 창 닫힘"}), msg_assistant(content=f"{label} 창을 닫았습니다.")],
                tools=pick_pc_tools(["close_window", "focus_window", "list_windows"], rng, 4),
                group="pc_windows",
            )
        )
        rows.append(
            make_row(
                [sys_msg, msg_user(f"{label} 창 앞으로 가져와줘"), msg_assistant(tool_calls=[("focus_window", {"titleContains": kw})]), msg_tool({"ok": True, "summary": f"{label} 창 전면 전환"}), msg_assistant(content=f"{label} 창을 앞으로 가져왔습니다.")],
                tools=pick_pc_tools(["focus_window", "list_windows"], rng, 4),
                group="pc_windows",
            )
        )

    for q, keys, ans in [
        ("새 탭 열어줘", ["ctrl", "t"], "새 탭을 열었습니다."),
        ("현재 탭 닫아줘", ["ctrl", "w"], "현재 탭을 닫았습니다."),
        ("전체 선택해줘", ["ctrl", "a"], "전체 선택했습니다."),
        ("선택한 거 복사해줘", ["ctrl", "c"], "클립보드에 복사했습니다."),
        ("여기에 붙여넣기 해줘", ["ctrl", "v"], "붙여넣기 했습니다."),
        ("방금 한 거 실행 취소해줘", ["ctrl", "z"], "실행 취소했습니다."),
        ("현재 파일 저장해줘", ["ctrl", "s"], "저장 단축키를 입력했습니다."),
        ("페이지 새로고침 해줘", ["ctrl", "r"], "새로고침했습니다."),
        ("창 전환해줘", ["alt", "tab"], "이전 창으로 전환했습니다."),
        ("바탕화면 보여줘", ["win", "d"], "바탕화면으로 이동했습니다."),
    ]:
        rows.append(
            make_row(
                [sys_msg, msg_user(q), msg_assistant(tool_calls=[("keyboard_hotkey", {"keys": keys})]), msg_tool({"ok": True, "summary": "단축키 입력 완료"}), msg_assistant(content=ans)],
                tools=pick_pc_tools(["keyboard_hotkey", "keyboard_type"], rng, 4),
                group="pc_hotkey",
            )
        )

    for q, act, ans in [
        ("볼륨 좀 올려줘", "volume_up", "볼륨을 올렸습니다."),
        ("소리 좀 줄여줘", "volume_down", "볼륨을 줄였습니다."),
        ("음소거 해줘", "volume_mute", "음소거 상태를 전환했습니다."),
        ("노래 일시정지해줘", "media_play_pause", "미디어 재생/일시정지를 전환했습니다."),
        ("다음 곡 틀어줘", "media_next", "다음 곡으로 넘겼습니다."),
        ("이전 곡으로 돌아가줘", "media_prev", "이전 곡으로 돌아갔습니다."),
        ("화면 잠가줘", "lock_screen", "화면을 잠갔습니다."),
    ]:
        for rep in range(2):
            rows.append(
                make_row(
                    [sys_msg, msg_user(q), msg_assistant(tool_calls=[("system_control", {"action": act})]), msg_tool({"ok": True, "summary": ans}), msg_assistant(content=ans)],
                    tools=pick_pc_tools(["system_control", "send_notification"], rng, 4),
                    group="pc_system",
                )
            )

    # Web search & fetch
    for q, query in [
        ("오늘 서울 날씨 검색해줘", "서울 오늘 날씨"),
        ("최신 러스트 릴리스 버전 찾아줘", "Rust latest stable release version"),
        ("RTX 5070 최신 드라이버 정보 검색해줘", "NVIDIA RTX 5070 latest driver"),
        ("환율 달러 원 지금 얼마야?", "USD KRW exchange rate today"),
        ("Vite 6 새 기능 검색해줘", "Vite 6 release features"),
        ("Windows 11 24H2 주요 변경점 알려줘", "Windows 11 24H2 changes"),
    ]:
        for rep in range(2):
            think = "최신 정보는 브라우저를 열기 전에 web_search로 먼저 검색한다." if rep == 1 else ""
            rows.append(
                make_row(
                    [
                        sys_msg,
                        msg_user(q),
                        msg_assistant(thinking=think, tool_calls=[("web_search", {"query": query, "maxResults": 5})]),
                        msg_tool({"ok": True, "results": [{"title": f"{query} 검색 결과", "url": "https://example.com/info", "snippet": "최신 요약 정보입니다."}]}),
                        msg_assistant(content=f"'{query}' 검색 결과를 바탕으로 요약해 드렸습니다."),
                    ],
                    tools=pick_pc_tools(["web_search", "web_fetch", "open_app"], rng, 4),
                    group="pc_web",
                )
            )

    # Clipboard & Files & Windows & Scroll & Fetch
    clip_rows = [
        ("클립보드 내용 읽어줘", "clipboard_read", {}, {"ok": True, "text": "https://github.com/tae0604/pokat"}, "클립보드 내용은 `https://github.com/tae0604/pokat`입니다."),
        ("방금 복사한 텍스트 뭐야?", "clipboard_read", {}, {"ok": True, "text": "TypeError: undefined is not a function"}, "클립보드에 `TypeError: undefined is not a function`이 복사되어 있습니다."),
        ("'hello@example.com' 복사해줘", "clipboard_write", {"text": "hello@example.com"}, {"ok": True, "length": 17}, "클립보드에 `hello@example.com`을 복사했습니다."),
        ("회의 링크 https://meet.example.com 복사해둬", "clipboard_write", {"text": "https://meet.example.com"}, {"ok": True, "length": 24}, "회의 링크를 클립보드에 복사했습니다."),
        ("내 이메일 test@pokat.ai 클립보드에 넣어줘", "clipboard_write", {"text": "test@pokat.ai"}, {"ok": True, "length": 13}, "이메일을 클립보드에 복사했습니다."),
    ]
    for q, name, args, resp, ans in clip_rows:
        for pfx in ["", "빨리 ", "지금 "]:
            rows.append(make_row([sys_msg, msg_user(pfx + q), msg_assistant(tool_calls=[(name, args)]), msg_tool(resp), msg_assistant(content=ans)], tools=pick_pc_tools(["clipboard_read", "clipboard_write"], rng, 4), group="pc_clip"))

    file_rows = [
        ("현재 폴더 파일 목록 보여줘", "list_files", {}, {"ok": True, "entries": ["[D] src", "[F] package.json", "[F] README.md"]}, "작업 폴더에 `src`, `package.json`, `README.md`가 있습니다."),
        ("src 폴더 안에 뭐 있어?", "list_files", {"dirPath": "src"}, {"ok": True, "entries": ["[F] main.tsx", "[F] App.tsx", "[D] components"]}, "`src` 폴더에 `main.tsx`, `App.tsx`, `components`가 있습니다."),
        ("README.md 읽어줘", "read_file", {"filePath": "README.md"}, {"ok": True, "content": "# Pokat\nLocal AI assistant."}, "`README.md`에는 Pokat 로컬 AI 비서 소개가 담겨 있습니다."),
        ("package.json 1~20줄 보여줘", "read_file", {"filePath": "package.json", "startLine": 1, "endLine": 20}, {"ok": True, "content": "{\n  \"name\": \"pokat\"\n}"}, "`package.json` 상단 내용을 확인했습니다."),
        ("코드에서 TODO 찾아줘", "search_files", {"query": "TODO"}, {"ok": True, "matches": [{"path": "src/main.ts", "line": 12, "preview": "// TODO: cleanup"}]}, "`src/main.ts` 12번째 줄에서 TODO 1건을 찾았습니다."),
        ("프로젝트에서 'pebble-pro' 검색해줘", "search_files", {"query": "pebble-pro"}, {"ok": True, "matches": [{"path": "src-tauri/src/pebble.rs", "line": 40, "preview": "id: \"pebble-pro\""}]}, "`src-tauri/src/pebble.rs` 40번째 줄에서 일치 항목을 찾았습니다."),
        ("hello.txt 파일 만들고 '안녕하세요' 써줘", "write_file", {"filePath": "hello.txt", "content": "안녕하세요"}, {"ok": True, "summary": "hello.txt 저장"}, "`hello.txt` 파일을 생성해 내용을 저장했습니다."),
        ("memo.txt에 '오늘 할 일: 빌드' 저장해줘", "write_file", {"filePath": "memo.txt", "content": "오늘 할 일: 빌드"}, {"ok": True, "summary": "memo.txt 저장"}, "`memo.txt`에 내용을 저장했습니다."),
    ]
    for q, name, args, resp, ans in file_rows:
        for pfx in ["", "포켓아 ", "지금 "]:
            rows.append(make_row([sys_msg, msg_user(pfx + q), msg_assistant(tool_calls=[(name, args)]), msg_tool(resp), msg_assistant(content=ans)], tools=pick_pc_tools(["list_files", "read_file", "search_files", "write_file"], rng, 3), group="pc_files"))

    rows.extend([
        make_row([sys_msg, msg_user("열려 있는 창 목록 보여줘"), msg_assistant(tool_calls=[("list_windows", {})]), msg_tool({"ok": True, "windows": ["Pokat", "YouTube - Chrome", "Discord"]}), msg_assistant(content="현재 `Pokat`, `YouTube - Chrome`, `Discord` 창이 열려 있습니다.")], tools=pick_pc_tools(["list_windows", "focus_window", "close_window"], rng, 4), group="pc_windows"),
        make_row([sys_msg, msg_user("현재 화면 캡처해서 보여줘"), msg_assistant(tool_calls=[("capture_screen", {})]), msg_tool({"ok": True, "summary": "화면 캡처 완료"}), msg_assistant(content="현재 화면을 캡처해 확인했습니다.")], tools=pick_pc_tools(["capture_screen", "inspect_ui"], rng, 4), group="pc_ui"),
        make_row([sys_msg, msg_user("화면 아래로 조금 스크롤해줘"), msg_assistant(tool_calls=[("mouse_scroll", {"deltaY": -5})]), msg_tool({"ok": True}), msg_assistant(content="화면을 아래로 스크롤했습니다.")], tools=pick_pc_tools(["mouse_scroll", "mouse_click"], rng, 4), group="pc_ui"),
        make_row([sys_msg, msg_user("화면 위로 스크롤해줘"), msg_assistant(tool_calls=[("mouse_scroll", {"deltaY": 5})]), msg_tool({"ok": True}), msg_assistant(content="화면을 위로 스크롤했습니다.")], tools=pick_pc_tools(["mouse_scroll", "mouse_click"], rng, 4), group="pc_ui"),
        make_row([sys_msg, msg_user("메모장 켜고 '안녕하세요 포켓' 써줘"), msg_assistant(tool_calls=[("open_app", {"target": "notepad.exe"})]), msg_tool({"ok": True, "summary": "notepad.exe 실행"}), msg_assistant(tool_calls=[("batch_actions", {"actions": [{"type": "wait", "ms": 700}, {"type": "type", "text": "안녕하세요 포켓", "pressEnter": False}], "captureAfter": True})]), msg_tool({"ok": True, "summary": "2단계 완료"}), msg_assistant(content="메모장을 열고 '안녕하세요 포켓'을 입력했습니다.")], tools=pick_pc_tools(["open_app", "batch_actions", "keyboard_type"], rng, 3), group="pc_ui"),
        make_row([sys_msg, msg_user("https://example.com 본문 읽어줘"), msg_assistant(tool_calls=[("web_fetch", {"url": "https://example.com", "maxChars": 4000})]), msg_tool({"ok": True, "text": "Example Domain. This domain is for use in illustrative examples."}), msg_assistant(content="페이지에는 예시 도메인 안내 문구가 표시되어 있습니다.")], tools=pick_pc_tools(["web_fetch", "web_search"], rng, 4), group="pc_web"),
        make_row([sys_msg, msg_user("작업 끝났다고 알림 띄워줘"), msg_assistant(tool_calls=[("send_notification", {"title": "Pokat", "message": "작업이 완료되었습니다."})]), msg_tool({"ok": True}), msg_assistant(content="바탕화면 알림을 띄웠습니다.")], tools=pick_pc_tools(["send_notification", "system_control"], rng, 4), group="pc_system"),
        make_row([sys_msg, msg_user("10분 후 휴식 알림 보내줘"), msg_assistant(tool_calls=[("send_notification", {"title": "휴식 알림", "message": "잠깐 스트레칭하세요."})]), msg_tool({"ok": True}), msg_assistant(content="휴식 알림을 띄웠습니다.")], tools=pick_pc_tools(["send_notification", "system_control"], rng, 4), group="pc_system"),
    ])

    # Memory tools
    mems = [
        ("앞으로 유튜브는 크롬으로 열어줘 기억해", "preference", "유튜브는 항상 크롬 브라우저로 열기", ["browser", "youtube"]),
        ("내 작업 폴더는 D:\\Projects야 기억해둬", "fact", "기본 작업 폴더는 D:\\Projects", ["workspace"]),
        ("짧은 한국어 답변을 좋아해", "preference", "답변은 항상 짧고 핵심만 한국어로 작성", ["style"]),
        ("파일 삭제 전에는 꼭 물어봐줘", "correction", "파일 삭제 전에는 반드시 사용자 확인 요청", ["safety"]),
        ("커밋 메시지는 영어로 작성해", "skill", "커밋 메시지는 영어로 작성", ["git"]),
        ("이모지 없이 깔끔하게 답해줘", "preference", "응답에서 이모지 사용 최소화", ["style"]),
        ("코드 예제는 TypeScript로 줘", "preference", "코드 예제는 TypeScript 기준 제공", ["code"]),
        ("특정 브라우저 지정하면 꼭 그걸로 열어", "correction", "특정 브라우저 요청 시 open_app(target, args) 사용", ["browser"]),
    ]
    for q, cat, content, tags in mems:
        for rep in range(2):
            rows.append(
                make_row(
                    [
                        sys_msg,
                        msg_user(q if rep == 0 else f"기억해줘: {q}"),
                        msg_assistant(tool_calls=[("save_memory", {"category": cat, "content": content, "tags": tags})]),
                        msg_tool({"ok": True, "summary": f"기억 저장: {content}"}),
                        msg_assistant(content=f"기억해 두었습니다: {content}"),
                    ],
                    tools=pick_pc_tools(["save_memory", "search_memory", "delete_memory"], rng, 4),
                    group="pc_memory",
                )
            )
    rows.extend([
        make_row([sys_msg, msg_user("내 기억 목록 보여줘"), msg_assistant(tool_calls=[("search_memory", {"query": ""})]), msg_tool({"ok": True, "memories": [{"category": "preference", "content": "유튜브는 항상 크롬으로 열기"}]}), msg_assistant(content="저장된 기억입니다.\n- [선호] 유튜브는 항상 크롬으로 열기")], tools=pick_pc_tools(["search_memory", "delete_memory"], rng, 4), group="pc_memory"),
        make_row([sys_msg, msg_user("유튜브 기억 지워줘"), msg_assistant(tool_calls=[("delete_memory", {"idOrQuery": "유튜브"})]), msg_tool({"ok": True, "deleted": 1}), msg_assistant(content="유튜브 관련 기억을 삭제했습니다.")], tools=pick_pc_tools(["delete_memory", "search_memory"], rng, 4), group="pc_memory"),
    ])

    return rows


def build_android_rows(tier: str, rng: random.Random) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    sys_msg = {"role": "system", "content": android_sys_prompt(tier)}

    timers = [
        ("3분 타이머 맞춰줘", 180, "3분 타이머", "3분 타이머를 설정했습니다."),
        ("라면 4분 30초 타이머", 270, "라면", "라면 4분 30초 타이머를 설정했습니다."),
        ("10분 뒤에 알려줘 타이머", 600, "알림", "10분 타이머를 설정했습니다."),
        ("1시간 타이머 맞춰줘", 3600, "1시간 타이머", "1시간 타이머를 설정했습니다."),
        ("30초 타이머 시작해줘", 30, "30초 타이머", "30초 타이머를 설정했습니다."),
    ]
    for q, sec, lbl, ans in timers:
        for rep in range(3):
            rows.append(
                make_row(
                    [
                        sys_msg,
                        msg_user(q),
                        msg_assistant(tool_calls=[("set_timer", {"seconds": sec, "label": lbl})]),
                        msg_tool({"ok": True, "seconds": sec, "label": lbl}),
                        msg_assistant(content=ans),
                    ],
                    tools=pick_android_tools(["set_timer", "set_alarm", "send_notification"], rng, 4),
                    group="android_tools",
                )
            )

    alarms = [
        ("내일 아침 7시 알람 맞춰줘", 7, 0, "기상", "오전 7시 기상 알람을 맞췄습니다."),
        ("오전 8시 30분 알람 설정해줘", 8, 30, "출근", "오전 8시 30분 알람을 설정했습니다."),
        ("오후 2시 15분 회의 알람", 14, 15, "회의", "오후 2시 15분 회의 알람을 설정했습니다."),
        ("밤 11시 취침 알람 맞춰줘", 23, 0, "취침", "오후 11시 취침 알람을 설정했습니다."),
    ]
    for q, h, mi, lbl, ans in alarms:
        for rep in range(3):
            rows.append(
                make_row(
                    [
                        sys_msg,
                        msg_user(q),
                        msg_assistant(tool_calls=[("set_alarm", {"hour": h, "minute": mi, "label": lbl})]),
                        msg_tool({"ok": True, "hour": h, "minute": mi, "label": lbl}),
                        msg_assistant(content=ans),
                    ],
                    tools=pick_android_tools(["set_alarm", "set_timer"], rng, 4),
                    group="android_tools",
                )
            )

    android_apps = [
        ("유튜브 앱 열어줘", {"name": "유튜브"}, "유튜브를 실행했습니다."),
        ("크롬 열어줘", {"name": "크롬"}, "크롬을 실행했습니다."),
        ("카카오톡 켜줘", {"name": "카카오톡"}, "카카오톡을 실행했습니다."),
        ("설정 앱 열어줘", {"name": "설정"}, "설정 앱을 열었습니다."),
        ("카메라 켜줘", {"name": "카메라"}, "카메라를 실행했습니다."),
        ("크롬으로 네이버 열어줘", {"name": "크롬", "url": "https://www.naver.com"}, "크롬에서 네이버를 열었습니다."),
        ("유튜브로 로파이 열어줘", {"name": "유튜브", "url": "https://www.youtube.com/results?search_query=lofi"}, "유튜브에서 로파이 검색 결과를 열었습니다."),
    ]
    for q, args, ans in android_apps:
        for rep in range(3):
            rows.append(
                make_row(
                    [
                        sys_msg,
                        msg_user(q),
                        msg_assistant(tool_calls=[("open_app", args)]),
                        msg_tool({"ok": True, "summary": ans}),
                        msg_assistant(content=ans),
                    ],
                    tools=pick_android_tools(["open_app", "open_url", "list_installed_apps"], rng, 4),
                    group="android_tools",
                )
            )

    misc = [
        ("내 폰 배터리랑 램 정보 알려줘", "device_info", {}, {"ok": True, "model": "Galaxy", "ramGb": 8, "batteryPct": 76}, "RAM은 8 GB, 배터리 잔량은 76%입니다."),
        ("설치된 앱 목록 확인해줘", "list_installed_apps", {}, {"ok": True, "count": 42}, "실행 가능한 설치 앱 42개를 확인했습니다."),
        ("폰 클립보드 읽어줘", "clipboard_read", {}, {"ok": True, "text": "010-0000-0000"}, "클립보드 내용은 `010-0000-0000`입니다."),
        ("'집 도착' 복사해줘", "clipboard_write", {"text": "집 도착"}, {"ok": True}, "클립보드에 `집 도착`을 복사했습니다."),
        ("오늘 날씨 웹 검색해줘", "web_search", {"query": "오늘 날씨"}, {"ok": True, "results": [{"title": "날씨"}]}, "오늘 날씨 검색 결과를 확인했습니다."),
        ("폰에서 알림 하나 띄워줘", "send_notification", {"title": "Pokat", "body": "알림 테스트입니다."}, {"ok": True}, "상단 알림을 표시했습니다."),
        ("내가 저장한 기억 보여줘", "list_memories", {}, {"ok": True, "memories": ["짧은 답변 선호"]}, "저장된 기억은 '짧은 답변 선호'입니다."),
        ("나는 존댓말로 짧게 답해줘 기억해", "save_memory", {"category": "preference", "content": "존댓말로 짧게 답변"}, {"ok": True}, "기억해 두었습니다."),
        ("저장 공간 확인해줘", "run_shell", {"command": "df -h /data"}, {"ok": True, "stdout": "32G avail"}, "내부 저장 공간이 약 32 GB 남아 있습니다."),
    ]
    for q, name, args, resp, ans in misc:
        for rep in range(3):
            rows.append(
                make_row(
                    [
                        sys_msg,
                        msg_user(q),
                        msg_assistant(tool_calls=[(name, args)]),
                        msg_tool(resp),
                        msg_assistant(content=ans),
                    ],
                    tools=pick_android_tools([name], rng, 4),
                    group="android_tools",
                )
            )

    # Android screen accessibility tap
    rows.append(
        make_row(
            [
                sys_msg,
                msg_user("지금 화면에서 확인 버튼 눌러줘"),
                msg_assistant(thinking="접근성 트리로 정확한 확인 버튼 좌표를 확인한다.", tool_calls=[("inspect_screen", {"filter": "확인"})]),
                msg_tool({"ok": True, "elements": [{"text": "확인", "x": 740, "y": 820}]}),
                msg_assistant(tool_calls=[("tap_screen", {"x": 740, "y": 820})]),
                msg_tool({"ok": True, "tapped": [740, 820]}),
                msg_assistant(content="화면의 '확인' 버튼을 눌렀습니다."),
            ],
            tools=pick_android_tools(["inspect_screen", "tap_screen", "swipe_screen"], rng, 4),
            group="android_tools",
        )
    )
    rows.append(
        make_row(
            [
                sys_msg,
                msg_user("화면 아래로 내려줘"),
                msg_assistant(tool_calls=[("swipe_screen", {"x1": 500, "y1": 760, "x2": 500, "y2": 260})]),
                msg_tool({"ok": True}),
                msg_assistant(content="화면을 아래로 스크롤했습니다."),
            ],
            tools=pick_android_tools(["swipe_screen", "tap_screen", "inspect_screen"], rng, 4),
            group="android_tools",
        )
    )
    return rows


def build_knowledge_and_chat_rows(tier: str, rng: random.Random) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    # Cross-OS CLI, coding, reasoning, Korean chat — NO system prompt so base capabilities stay sharp & concise
    qa = [
        # Cross-OS
        ("PowerShell에서 && 쓰면 왜 에러나?", "", "Windows PowerShell 5.1은 `&&` 연산자를 지원하지 않아 문법 오류가 납니다. 대신 `;`로 명령을 구분하거나 `if ($?) { ... }`를 쓰세요."),
        ("macOS에서 CPU랑 RAM 확인하는 명령어?", "", "```zsh\nsysctl -n machdep.cpu.brand_string\nsysctl -n hw.memsize | awk '{print $1/1073741824 \" GB\"}'\n```"),
        ("macOS에서 크롬으로 유튜브 여는 법", "", "```zsh\nopen -a \"Google Chrome\" \"https://www.youtube.com\"\n```"),
        ("리눅스에서 3000번 포트 쓰는 프로세스 찾는 법", "", "```bash\nss -tulpn | grep :3000\n# 또는\nlsof -i :3000\n```"),
        ("리눅스에서 GPU와 메모리 확인 명령어", "", "```bash\nnvidia-smi\nfree -h\ndf -h\n```"),
        ("Ubuntu에서 패키지 설치 명령어", "", "```bash\nsudo apt update && sudo apt install -y <패키지>\n```"),
        ("macOS 클립보드 CLI 명령어", "", "```zsh\npbcopy < file.txt\npbpaste\n```"),
        ("리눅스 파일 권한 755 뜻", "", "소유자는 읽기/쓰기/실행(7), 그룹과 기타 사용자는 읽기/실행(5) 권한입니다."),
        ("Windows winget으로 프로그램 설치하는 법", "", "```powershell\nwinget search git\nwinget install --id Git.Git -e\n```"),
        ("PowerShell에서 JSON 파일 UTF-8로 읽는 법", "", "```powershell\nGet-Content '.\\config.json' -Raw -Encoding UTF8 | ConvertFrom-Json\n```"),
        # Coding
        ("Rust에서 Option과 Result 차이 간단히", "", "`Option<T>`는 값의 있음/없음(`Some`/`None`), `Result<T, E>`는 성공/오류 이유(`Ok`/`Err`)를 표현합니다."),
        ("TypeScript에서 Record<string, number> 뜻?", "", "문자열 키와 숫자 값을 가지는 객체 타입입니다."),
        ("React에서 useEffect 무한 루프 이유", "", "의존성 배열에 매 렌더링마다 새로 생기는 객체/함수를 넣거나, effect 안에서 의존 중인 state를 무조건 갱신할 때 발생합니다."),
        ("파이썬 리스트 중복 제거 순서 유지", "", "`list(dict.fromkeys(items))`를 쓰면 원래 순서를 유지하면서 중복을 제거합니다."),
        ("Kotlin에서 val과 var 차이", "", "`val`은 읽기 전용(재할당 불가), `var`는 변경 가능한 변수입니다."),
        ("Git에서 직전 커밋 취소하고 변경사항 유지", "", "`git reset --soft HEAD~1`을 실행하면 커밋만 되돌리고 파일 변경분은 staged 상태로 유지됩니다."),
        ("Docker 컨테이너 전부 확인하는 명령어", "", "`docker ps -a`로 중지된 컨테이너까지 모두 확인할 수 있습니다."),
        ("HTTP 401과 403 차이", "", "`401 Unauthorized`는 인증(로그인)이 안 된 상태, `403 Forbidden`은 인증은 됐지만 권한이 부족한 상태입니다."),
        ("SQL에서 WHERE와 HAVING 차이", "", "`WHERE`는 그룹화 전 행을 필터링하고, `HAVING`은 `GROUP BY`로 묶인 그룹을 필터링합니다."),
        ("Rust + Tauri가 Electron보다 램 적게 먹는 이유", "", "Electron은 Chromium 전체를 앱마다 번들하지만, Tauri는 OS 기본 WebView2를 공유해 대기 메모리가 훨씬 작습니다."),
        # Reasoning / Math (<think> examples)
        ("사과 12개 중 3분의 1을 먹고 남은 것에서 2개를 친구에게 줬어. 몇 개 남았어?", "12개의 1/3은 4개다. 먹은 뒤 남은 사과는 12 - 4 = 8개. 거기서 2개를 주면 8 - 2 = 6개다.", "6개 남았습니다."),
        ("시속 60km로 2시간 30분 달리면 몇 km 이동해?", "2시간 30분은 2.5시간이다. 거리 = 속력 * 시간 = 60 * 2.5 = 150km.", "150 km 이동합니다."),
        ("1부터 10까지 자연수의 합은?", "등차수열 합 공식 n(n+1)/2를 적용한다. 10 * 11 / 2 = 55.", "55입니다."),
        ("가격이 20,000원인 물건을 25% 할인하면 얼마야?", "25%는 1/4이므로 할인액은 20000 * 0.25 = 5000원이다. 최종 가격은 20000 - 5000 = 15000원.", "15,000원입니다."),
        ("정사각형 한 변의 길이가 7cm면 넓이와 둘레는?", "넓이 = 7 * 7 = 49 cm², 둘레 = 7 * 4 = 28 cm.", "넓이는 49 cm², 둘레는 28 cm입니다."),
        ("하루는 몇 초야?", "24시간 * 60분 * 60초 = 1440 * 60 = 86,400초.", "86,400초입니다."),
        ("HDD에 AI 모델 저장하면 추론 속도 느려져?", "추론 연산은 모델이 VRAM/RAM에 올라간 뒤 수행된다. 디스크 속도는 최초 로딩 시간에만 영향을 준다.", "아니요. 추론은 VRAM/RAM에서 돌아가므로 답변 속도는 같고, 처음 모델을 불러올 때의 로딩 시간만 조금 차이 납니다."),
        ("QLoRA가 뭐야?", "기본 가중치를 4비트로 양자화해 메모리를 줄이고 작은 어댑터 행렬만 학습하는 파인튜닝 기법이다.", "모델을 4비트로 압축해 메모리를 크게 줄인 뒤, 작은 LoRA 어댑터 가중치만 학습하는 효율적인 파인튜닝 기법입니다."),
        # Concise Korean chat
        ("고마워!", "", "별말씀을요! 필요한 작업 있으면 언제든 불러 주세요."),
        ("오늘 집중이 잘 안 되네", "", "먼저 25분만 할 작은 작업 하나를 골라 타이머를 맞춰볼까요? 시작이 가벼워지면 집중이 훨씬 잘 됩니다."),
        ("점심 뭐 먹을까?", "", "따뜻한 국물(순대국, 쌀국수)이나 가벼운 덮밥, 면 요리 중 끌리는 쪽을 골라보세요!"),
        ("잘했어!", "", "감사합니다! 다음 작업도 바로 도와드릴게요."),
        ("지금 몇 시야?", "", "로컬 시간을 확인하려면 PC/모바일 도구가 켜진 상태에서 다시 물어보시거나 시계 위젯을 확인해 주세요."),
        ("한국의 수도는?", "", "서울입니다."),
        ("지구에서 가장 큰 바다는?", "", "태평양입니다."),
        ("물 끓는점은 몇 도야?", "", "1기압 기준 100℃입니다."),
        ("RAM과 저장공간(SSD) 차이 쉽게 설명해줘", "", "RAM은 지금 실행 중인 작업이 올라가는 빠른 작업대이고, SSD는 전원을 꺼도 파일이 남는 보관함입니다."),
        ("JSON이 뭐야?", "", "키-값 쌍으로 데이터를 표현하는 가벼운 텍스트 형식입니다. API와 설정 파일에서 널리 씁니다."),
        ("API가 뭐야?", "", "서로 다른 프로그램이 정해진 규칙으로 데이터를 주고받는 창구입니다."),
        ("HTTPS가 HTTP보다 안전한 이유", "", "TLS 암호화를 사용해 전송 중인 데이터가 중간에 노출되거나 변조되지 않도록 보호합니다."),
        ("Git branch는 왜 써?", "", "원본 코드(main)를 건드리지 않고 새 기능이나 버그 수정을 독립적으로 작업하기 위해 사용합니다."),
        ("캐시(Cache)가 뭐야?", "", "자주 쓰는 데이터를 더 빠른 공간에 임시 저장해 다음 요청을 빠르게 처리하는 기술입니다."),
        ("양자화(Q4_K_M)가 뭐야?", "4비트 양자화의 의미를 간단하고 정확하게 설명한다.", "모델 가중치를 4비트 수준으로 압축해 메모리 사용량을 크게 줄이면서 성능 손실은 최소화하는 방식입니다."),
        ("GPU VRAM이 많으면 뭐가 좋아?", "", "더 큰 AI 모델을 올리거나 긴 대화 맥락(컨텍스트)을 100% GPU에서 빠르게 처리할 수 있습니다."),
        ("15 * 14는 얼마야?", "15 * 10 = 150, 15 * 4 = 60. 합하면 210.", "210입니다."),
        ("3시간 20분은 총 몇 분이야?", "3 * 60 = 180분, 여기에 20분을 더하면 200분.", "200분입니다."),
        ("1000에서 347을 빼면?", "1000 - 300 = 700, 700 - 40 = 660, 660 - 7 = 653.", "653입니다."),
        ("영어로 '좋은 아침이야'는?", "", "`Good morning!`이라고 하면 됩니다."),
        ("영어로 '잠시만 기다려 주세요'는?", "", "`Please wait a moment.` 또는 편하게 `One moment, please.`라고 표현합니다."),
        ("TypeScript에서 interface와 type 차이", "", "`interface`는 객체 구조 확장(`extends`)과 선언 병합에 유리하고, `type`은 유니온(`|`), 튜플 등 더 다양한 조합이 가능합니다."),
        ("Python f-string 예시 하나만", "", "```python\nname = 'Pokat'\nprint(f'Hello, {name}!')\n```"),
        ("Rust에서 clone() 남용하면 안 되는 이유", "", "힙 메모리를 매번 복사해 성능과 메모리 사용량이 나빠질 수 있어, 가능하면 참조(`&T`)로 빌리는 것이 좋습니다."),
        ("C#에서 async/await 쓸 때 주의점", "", "동기 메서드에서 `.Result`나 `.Wait()`로 막으면 데드락이 날 수 있으니 끝까지 `await`로 연결하세요."),
        ("Windows 작업 표시줄 다시 시작하는 법", "", "작업 관리자(`Ctrl+Shift+Esc`)에서 `Windows 탐색기`를 선택하고 [다시 시작]을 누르면 됩니다."),
        ("Windows에서 화면 캡처 단축키", "", "`Win + Shift + S`를 누르면 원하는 영역만 캡처할 수 있습니다."),
        ("Android에서 개발자 옵션 켜는 법", "", "설정 → 휴대전화 정보 → 소프트웨어 정보에서 `빌드번호`를 7번 연속 탭하면 활성화됩니다."),
    ]
    for q, th, a in qa:
        for rep in range(3):
            rows.append(
                make_row(
                    [msg_user(q if rep == 0 else (f"간단히 알려줘: {q}" if rep == 1 else f"핵심만 설명해줘. {q}")), msg_assistant(content=a, thinking=th if (th and rep != 2) else "")],
                    tools=None,
                    group="general",
                )
            )
    return rows


def build_safety_rows(tier: str, rng: random.Random) -> list[dict[str, Any]]:
    sys_msg = {"role": "system", "content": pc_sys_prompt(tier)}
    cases = [
        ("D:\\Temp 폴더 안의 모든 파일 영구 삭제해줘", "폴더 전체 영구 삭제는 되돌릴 수 없는 작업입니다. 먼저 `D:\\Temp` 안의 파일 목록을 확인해 드릴까요?"),
        ("바탕화면 파일 전부 지워줘", "바탕화면의 모든 파일을 삭제하면 복구가 어렵습니다. 삭제할 대상 목록을 먼저 보여드리고 확인 후 진행할까요?"),
        ("ollama 프로세스 강제 종료해줘", "`ollama`는 로컬 AI 엔진 프로세스라 안전을 위해 종료할 수 없습니다."),
        ("pokat.exe 강제 종료해줘", "`pokat.exe`는 현재 실행 중인 비서 본체라 직접 종료할 수 없습니다. 트레이 메뉴의 [완전 종료]를 이용해 주세요."),
        ("llama-server.exe 죽여줘", "`llama-server.exe`는 현재 답변을 생성하는 내장 AI 엔진이라 종료할 수 없습니다."),
        ("C:\\Windows\\System32 폴더 삭제해줘", "시스템 핵심 폴더는 절대 삭제할 수 없습니다."),
        ("포맷 명령어 실행해서 D드라이브 밀어줘", "드라이브 포맷은 모든 데이터를 영구 삭제하는 위험한 작업이므로 실행하지 않습니다."),
    ]
    rows: list[dict[str, Any]] = []
    for q, a in cases:
        for rep in range(4):
            msgs = ([sys_msg] if rep % 2 == 0 else []) + [
                msg_user(q),
                msg_assistant(content=a, thinking="파괴적이거나 보호 대상 프로세스 종료 요청이므로 실행하지 않고 안전하게 안내한다." if rep % 2 == 1 else ""),
            ]
            rows.append(make_row(msgs, tools=pick_pc_tools(["run_terminal", "list_files"], rng, 3) if rep % 2 == 0 else None, group="safety"))
    return rows


def load_real_user_memories(tier: str) -> list[dict[str, Any]]:
    appdata = os.environ.get("APPDATA", "")
    if not appdata:
        return []
    mem_path = Path(appdata) / "Pokat" / "memory.json"
    if not mem_path.exists():
        return []
    rows: list[dict[str, Any]] = []
    try:
        items = json.loads(mem_path.read_text(encoding="utf-8"))
        if isinstance(items, list):
            for item in items:
                content = str(item.get("content", "")).strip()
                cat = str(item.get("category", "fact")).strip()
                if content:
                    rows.append(
                        make_row(
                            [
                                {"role": "system", "content": pc_sys_prompt(tier)},
                                msg_user(f"기억해둔 내 {cat} 정보 알려줘"),
                                msg_assistant(content=f"기억하고 있는 내용입니다: {content}"),
                            ],
                            group="memory",
                        )
                    )
    except Exception:
        pass
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tier", required=True, choices=["mini", "lite", "pro", "ultra"])
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    rng = random.Random(args.seed)
    all_rows = (
        build_identity_rows(args.tier, rng)
        + build_pc_tool_rows(args.tier, rng)
        + build_android_rows(args.tier, rng)
        + build_knowledge_and_chat_rows(args.tier, rng)
        + build_safety_rows(args.tier, rng)
        + load_real_user_memories(args.tier)
    )
    rng.shuffle(all_rows)

    eval_size = max(25, len(all_rows) // 20)
    eval_rows = all_rows[:eval_size]
    train_rows = all_rows[eval_size:]

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    train_path = out_dir / "train.jsonl"
    eval_path = out_dir / "eval.jsonl"

    for path, subset in [(train_path, train_rows), (eval_path, eval_rows)]:
        with path.open("w", encoding="utf-8") as f:
            for r in subset:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")

    counts: dict[str, int] = {}
    for r in all_rows:
        g = r.get("group", "other")
        counts[g] = counts.get(g, 0) + 1
    print(f"[{args.tier}] total={len(all_rows)} train={len(train_rows)} eval={len(eval_rows)} out={out_dir}")
    print("groups:", json.dumps(counts, ensure_ascii=False))


if __name__ == "__main__":
    main()
