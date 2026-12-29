# -*- coding: utf-8 -*-
"""
Read-only exporter that pulls user-saved memories (and optionally future feedback)
from %APPDATA%/Pokat/memory.json into D:/PokatTrain/data/pokat_user_memories.jsonl
so retraining reinforces the user's real preferences and corrections.
"""
import json
import os
from pathlib import Path

SYSTEM_PROMPT = (
    "당신은 Pebble Trained — Pokat 전용 로컬 AI 데스크톱 비서입니다.\n"
    "- 간결하고 자연스러운 한국어로 답하고, 기억된 사용자 선호와 습관을 최우선으로 따르세요."
)


def main():
    appdata = os.environ.get("APPDATA", "")
    mem_path = Path(appdata) / "Pokat" / "memory.json"
    out_path = Path("D:/PokatTrain/data/pokat_user_memories.jsonl")
    out_path.parent.mkdir(parents=True, exist_ok=True)

    rows = []
    if mem_path.exists():
        try:
            items = json.loads(mem_path.read_text(encoding="utf-8"))
            if isinstance(items, list):
                for item in items:
                    content = str(item.get("content", "")).strip()
                    cat = str(item.get("category", "fact")).strip()
                    if not content:
                        continue
                    rows.append({
                        "messages": [
                            {"role": "system", "content": SYSTEM_PROMPT},
                            {"role": "user", "content": f"기억해둔 내 {cat} 정보 알려줘"},
                            {"role": "assistant", "content": f"기억하고 있는 내용입니다: {content}"},
                        ]
                    })
        except Exception as e:
            print(f"Warning reading memory.json: {e}")

    with out_path.open("w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"Exported {len(rows)} user memory examples to {out_path}")


if __name__ == "__main__":
    main()
