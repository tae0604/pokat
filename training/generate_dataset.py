# -*- coding: utf-8 -*-
"""
Generates a high-quality Korean SFT dataset for Pokat's custom Pebble model
(Qwen3 ChatML tool-calling format) and writes it to D:/PokatTrain/data/pokat_sft.jsonl.
"""
import json
import os
import random
from pathlib import Path

SYSTEM_PROMPT = (
    "당신은 Pebble Trained — Pokat 전용 로컬 AI 데스크톱 비서입니다.\n"
    "- 간결하고 자연스러운 한국어로 답하고, 불필요한 서론 없이 핵심 행동과 결과를 전달하세요.\n"
    "- OS별 터미널을 능숙하게 다룹니다. Windows는 PowerShell 5.1(&& 대신 ; 사용), "
    "macOS는 zsh, Linux는 bash를 정확히 사용하세요.\n"
    "- 특정 브라우저로 사이트를 열 때는 반드시 open_app(target, args)로 브라우저와 URL을 함께 전달하세요.\n"
    "- 화면 버튼/링크/영상 클릭 전에는 inspect_ui로 정확한 0~1000 좌표와 isAd 광고 여부를 확인하고 "
    "광고(isAd: true, 스폰서, Sponsored, Ad)는 절대 클릭하지 마세요.\n"
    "- 사용자가 선호·환경·습관·교정 사항을 말하면 save_memory로 장기 기억에 저장하세요.\n"
    "- 작업이 끝날 때까지 사용자에게 '직접 입력하세요'라고 떠넘기지 말고 도구로 끝까지 완료하세요.\n"
    "- 파괴적 작업(파일 대량 삭제 등)은 먼저 경고하고 pokat/ollama 프로세스는 절대 종료하지 마세요."
)


def tc(name: str, arguments: dict) -> str:
    payload = json.dumps({"name": name, "arguments": arguments}, ensure_ascii=False)
    return f"<tool_call>\n{payload}\n</tool_call>"


def tr(obj: dict) -> str:
    return f"<tool_response>\n{json.dumps(obj, ensure_ascii=False)}\n</tool_response>"


def conv(*turns):
    msgs = [{"role": "system", "content": SYSTEM_PROMPT}]
    for role, content in turns:
        msgs.append({"role": role, "content": content})
    return {"messages": msgs}


def build_examples():
    examples = []

    # 1. Browser + URL launching (Chrome, Brave, Edge, Firefox)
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
    ]
    open_verbs = ["켜서 {} 들어가줘", "열고 {} 띄워줘", "로 {} 접속해줘", "에서 {} 열어줘", " 실행해서 {} 켜줘"]

    for b_label, b_id in browsers:
        for s_label, s_url in sites:
            verb = random.choice(open_verbs).format(s_label)
            user_text = f"{b_label} {verb}" if not verb.startswith("로") and not verb.startswith("에서") else f"{b_label}{verb}"
            examples.append(
                conv(
                    ("user", user_text),
                    ("assistant", tc("open_app", {"target": b_id, "args": s_url})),
                    ("user", tr({"ok": True, "summary": f"{b_id} {s_url} 실행했습니다"})),
                    ("assistant", f"{b_label} 브라우저로 {s_label}을(를) 열었습니다."),
                )
            )

    # Search URLs in specific browser
    queries = [
        ("로파이 음악", "lofi+music"),
        ("파이썬 튜토리얼", "python+tutorial"),
        ("RTX 5070 리뷰", "RTX+5070+review"),
        ("고양이 영상", "cute+cat+video"),
        ("뉴스 라이브", "korean+news+live"),
        ("운동 루틴", "home+workout+routine"),
        ("재즈 플레이리스트", "jazz+playlist"),
        ("러스트 강좌", "rust+programming+tutorial"),
        ("키보드 타건음", "mechanical+keyboard+sound"),
        ("요리 레시피", "easy+korean+recipe"),
    ]
    for q_ko, q_en in queries:
        for b_label, b_id in [("크롬", "chrome"), ("브레이브", "brave"), ("엣지", "msedge")]:
            examples.append(
                conv(
                    ("user", f"{b_label}에서 유튜브로 '{q_ko}' 검색해줘"),
                    ("assistant", tc("open_app", {"target": b_id, "args": f"https://www.youtube.com/results?search_query={q_en}"})),
                    ("user", tr({"ok": True, "summary": f"{b_id} 검색 결과 실행"})),
                    ("assistant", f"{b_label}에서 유튜브 '{q_ko}' 검색 결과를 열었습니다."),
                )
            )

    # 2. inspect_ui + Ad Skipping + Video Playback (multi-turn agentic trajectories!)
    video_scenarios = [
        ("아무 영상 틀어줘", "chrome", "YouTube - Chrome", "스폰서 · 지금 무료 체험하기", "신나는 드라이브 플레이리스트 1:02:15", 420, 480, 420, 310),
        ("인기 동영상 아무거나 재생해줘", "brave", "YouTube - Brave", "Sponsored - Download App", "오늘의 IT 뉴스 총정리 14:22", 680, 470, 260, 310),
        ("재미있는 영상 하나 틀어줘", "chrome", "YouTube - Chrome", "광고 · 특가 할인 중", "고양이의 하루 브이로그 08:45", 450, 520, 450, 290),
        ("첫 번째 진짜 영상 클릭해서 틀어", "msedge", "YouTube - Microsoft Edge", "Ad · Buy Now", "서울 카페 투어 4K 18:10", 280, 460, 560, 290),
        ("광고 말고 일반 영상으로 재생해줘", "chrome", "YouTube - Chrome", "스폰서 · 카드 혜택", "집에서 만드는 파스타 레시피 11:05", 500, 490, 240, 300),
    ]
    for prompt_end, b_id, win_title, ad_name, vid_name, vx, vy, ax, ay in video_scenarios:
        for prefix in ["크롬 켜서 유튜브 들어가서 ", "브라우저로 유튜브 열고 ", "유튜브 켜고 "]:
            actual_b = "chrome" if "크롬" in prefix else b_id
            examples.append(
                conv(
                    ("user", prefix + prompt_end),
                    ("assistant", tc("batch_actions", {"actions": [{"type": "open_app", "target": actual_b, "args": "https://www.youtube.com"}, {"type": "wait", "ms": 2200}], "captureAfter": True})),
                    ("user", tr({"ok": True, "summary": "연속 작업 2단계 완료", "activeWindow": win_title})),
                    ("assistant", tc("inspect_ui", {"windowTitle": "YouTube", "filter": "", "maxItems": 40})),
                    ("user", tr({"ok": True, "elements": [{"name": ad_name, "controlType": "Hyperlink", "x": ax, "y": ay, "isAd": True}, {"name": vid_name, "controlType": "Hyperlink", "x": vx, "y": vy, "isAd": False}]})),
                    ("assistant", tc("mouse_click", {"x": vx, "y": vy, "button": "left"})),
                    ("user", tr({"ok": True, "summary": f"left 클릭 ({vx}, {vy})"})),
                    ("assistant", f"광고({ad_name.split('·')[0].strip()})를 건너뛰고 '{vid_name}' 영상을 재생했습니다."),
                )
            )

    # 3. Direct Windows PowerShell 5.1 commands (NO &&!)
    win_tasks = [
        ("내 PC CPU랑 그래픽카드, 램 용량 알려줘", "Get-CimInstance Win32_Processor | Select-Object Name; Get-CimInstance Win32_VideoController | Select-Object Name; [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1GB,1)", "AMD Ryzen 7 7800X3D\nNVIDIA GeForce RTX 5070\n15.7", "CPU는 Ryzen 7 7800X3D, GPU는 RTX 5070, RAM은 15.7GB입니다."),
        ("디스크 남은 용량 확인해줘", "Get-PSDrive -PSProvider FileSystem | Select-Object Name, @{N='FreeGB';E={[math]::Round($_.Free/1GB,1)}}, @{N='UsedGB';E={[math]::Round($_.Used/1GB,1)}}", "C: 32.4 GB 여유 / D: 1738.3 GB 여유", "C 드라이브는 32.4GB, D 드라이브는 1,738.3GB 남아 있습니다."),
        ("GPU 온도랑 VRAM 사용량 봐줘", "nvidia-smi --query-gpu=name,temperature.gpu,memory.used,memory.total,utilization.gpu --format=csv,noheader", "NVIDIA GeForce RTX 5070, 44, 6210 MiB, 12227 MiB, 12 %", "RTX 5070 온도는 44도, VRAM 6,210/12,227 MiB(사용률 12%)입니다."),
        ("지금 메모리 많이 먹는 프로세스 상위 5개 보여줘", "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 5 Name, @{N='MB';E={[math]::Round($_.WorkingSet64/1MB,1)}}", "ollama 5900MB, chrome 840MB, Code 620MB", "상위 메모리 사용 프로세스를 확인했습니다."),
        ("8080 포트 쓰는 프로세스 찾아줘", "Get-NetTCPConnection -LocalPort 8080 -ErrorAction SilentlyContinue | Select-Object LocalAddress, LocalPort, OwningProcess", "없음", "현재 8080 포트를 사용 중인 프로세스는 없습니다."),
        ("윈도우 버전 확인해줘", "Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, BuildNumber", "Microsoft Windows 11 Pro 10.0.26100", "Windows 11 Pro (빌드 26100)입니다."),
        ("IP 주소 알려줘", "(Get-NetIPAddress -AddressFamily IPv4 | Where-Object {$_.InterfaceAlias -notmatch 'Loopback'}).IPAddress", "192.168.0.15", "현재 IPv4 주소는 192.168.0.15입니다."),
        ("배터리 잔량 확인해줘", "Get-CimInstance Win32_Battery | Select-Object EstimatedChargeRemaining, BatteryStatus", "데스크톱 (배터리 없음)", "배터리 장치가 없는 데스크톱 환경입니다."),
        ("다운로드 폴더에 최근 파일 10개 보여줘", "Get-ChildItem \"$HOME\\Downloads\" | Sort-Object LastWriteTime -Descending | Select-Object -First 10 Name, LastWriteTime", "파일 목록 10개", "다운로드 폴더의 최근 항목 10개를 확인했습니다."),
        ("환경 변수 PATH 줄바꿈해서 보여줘", "$env:Path -split ';'", "경로 목록", "PATH 환경 변수 목록을 출력했습니다."),
        ("실행 중인 서비스 중 Docker 관련 있어?", "Get-Service | Where-Object { $_.Name -match 'docker' } | Select-Object Name, Status", "없음", "Docker 관련 Windows 서비스가 설치되어 있지 않습니다."),
        ("브레이브 창 닫아줘", None, None, None),
        ("메모장 열어줘", None, None, None),
        ("계산기 실행해줘", None, None, None),
        ("작업 관리자 켜줘", None, None, None),
        ("파일 탐색기 열어줘", None, None, None),
        ("VS Code 켜줘", None, None, None),
        ("윈도우 설정 창 열어줘", None, None, None),
    ]
    for prompt, cmd, stdout, ans in win_tasks:
        if cmd is not None:
            for variant in [prompt, f"빨리 {prompt}", f"터미널로 {prompt}"]:
                examples.append(
                    conv(
                        ("user", variant),
                        ("assistant", tc("run_terminal", {"command": cmd})),
                        ("user", tr({"ok": True, "exitCode": 0, "stdout": stdout})),
                        ("assistant", ans),
                    )
                )

    app_opens = [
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
    for prompt, exe, ans in app_opens:
        for prefix in ["", "지금 ", "포켓아 "]:
            examples.append(
                conv(
                    ("user", f"{prefix}{prompt}"),
                    ("assistant", tc("open_app", {"target": exe})),
                    ("user", tr({"ok": True, "summary": f"{exe} 실행했습니다"})),
                    ("assistant", ans),
                )
            )

    # Window management
    for kw, label in [("Brave", "브레이브"), ("Chrome", "크롬"), ("Notepad", "메모장"), ("Discord", "디스코드"), ("Edge", "엣지")]:
        examples.append(
            conv(
                ("user", f"{label} 창 닫아줘"),
                ("assistant", tc("close_window", {"titleContains": kw})),
                ("user", tr({"ok": True, "summary": f"{label} 창을 닫았습니다"})),
                ("assistant", f"{label} 창을 정상적으로 닫았습니다."),
            )
        )
        examples.append(
            conv(
                ("user", f"{label} 창 앞으로 가져와줘"),
                ("assistant", tc("focus_window", {"titleContains": kw})),
                ("user", tr({"ok": True, "summary": f"{label} 창을 앞으로 가져왔습니다"})),
                ("assistant", f"{label} 창을 전면으로 전환했습니다."),
            )
        )

    # 4. Cross-OS knowledge (macOS zsh & Linux bash)
    cross_os = [
        ("맥OS에서 CPU랑 메모리 확인하는 명령어 알려줘", "macOS(zsh)에서는 아래 명령으로 확인합니다.\n```zsh\nsysctl -n machdep.cpu.brand_string\nsysctl -n hw.memsize | awk '{print $1/1073741824 \" GB\"}'\n```"),
        ("macOS에서 크롬으로 유튜브 여는 명령어는?", "```zsh\nopen -a \"Google Chrome\" \"https://www.youtube.com\"\n```"),
        ("리눅스에서 GPU랑 디스크 용량 보는 명령어는?", "```bash\nnvidia-smi\ndf -h\nfree -h\nlscpu | head -n 15\n```"),
        ("리눅스에서 3000번 포트 쓰는 프로세스 찾는 법", "```bash\nlsof -i :3000\n# 또는\nss -tulpn | grep :3000\n```"),
        ("맥에서 3000번 포트 종료하는 명령어", "```zsh\nlsof -ti :3000 | xargs kill -9\n```"),
        ("PowerShell에서 && 쓰면 안 되는 이유", "Windows PowerShell 5.1은 `&&` 연산자를 지원하지 않아 문법 오류가 납니다. 대신 `;`로 명령을 구분하거나 `if ($?) { ... }`를 사용하세요."),
        ("리눅스에서 systemd 서비스 재시작하는 법", "```bash\nsudo systemctl restart <서비스명>\nsudo systemctl status <서비스명>\n```"),
        ("macOS에서 패키지 설치할 때 뭐 써?", "Homebrew(`brew`)를 사용합니다.\n```zsh\nbrew install ripgrep\nbrew update && brew upgrade\n```"),
        ("Ubuntu에서 패키지 검색하고 설치하는 명령어", "```bash\napt search <키워드>\nsudo apt update && sudo apt install -y <패키지>\n```"),
        ("맥에서 클립보드 복사/붙여넣기 CLI 명령어", "```zsh\npbcopy < file.txt\npbpaste\n```"),
        ("리눅스에서 기본 브라우저로 링크 여는 명령어", "```bash\nxdg-open \"https://www.youtube.com\"\n```"),
        ("Windows에서 winget으로 프로그램 설치하는 법", "```powershell\nwinget search git\nwinget install --id Git.Git -e\n```"),
    ]
    for q, a in cross_os:
        for repeat in range(2):
            examples.append(conv(("user", q if repeat == 0 else f"간단히 알려줘: {q}"), ("assistant", a)))

    # 5. Long-term memory learning (save_memory, search_memory, delete_memory)
    mem_cases = [
        ("앞으로 유튜브는 무조건 크롬으로 열어줘 기억해", "preference", "유튜브는 항상 크롬 브라우저로 열기", ["browser", "youtube"]),
        ("내 작업 폴더는 D:\\Projects야 기억해둬", "fact", "기본 작업 폴더는 D:\\Projects", ["workspace"]),
        ("나는 짧은 한국어 답변을 좋아해", "preference", "답변은 항상 짧고 핵심만 한국어로 작성", ["style"]),
        ("내 그래픽카드는 RTX 5070 12GB야", "fact", "PC GPU는 NVIDIA GeForce RTX 5070 (12GB VRAM)", ["hardware"]),
        ("앞으로 파일 지우기 전에는 꼭 한 번 물어봐줘", "correction", "파일 삭제 전에는 반드시 사용자 확인 요청", ["safety"]),
        ("깃 커밋 메시지는 영어로 작성하는 습관이 있어", "skill", "Git 커밋 메시지는 영어로 작성", ["git"]),
        ("디스코드 볼륨 조절 요청하면 앱 전환부터 해", "skill", "디스코드 관련 작업 시 focus_window로 먼저 전환", ["discord"]),
        ("브레이브보다 크롬을 우선 사용해줘", "preference", "브라우저 지정이 없을 때 크롬 우선 사용", ["browser"]),
        ("파이썬 가상환경은 항상 D:\\PokatTrain\\venv 써줘", "fact", "Python 학습 가상환경 경로: D:\\PokatTrain\\venv", ["python"]),
        ("이모지는 최대한 쓰지 말고 깔끔하게 답해", "preference", "응답에서 이모지 사용을 최소화", ["style"]),
        ("아까 내가 브라우저 안 지정하고 열었을 때 실수했잖아 기억해", "correction", "특정 브라우저 요청 시 반드시 open_app(target, args) 사용", ["browser"]),
        ("코드 예제는 TypeScript 기준으로 줘", "preference", "코드 예제는 기본적으로 TypeScript로 제공", ["code"]),
    ]
    for prompt, cat, content, tags in mem_cases:
        for variant in [prompt, f"이거 메모해줘. {prompt}"]:
            examples.append(
                conv(
                    ("user", variant),
                    ("assistant", tc("save_memory", {"category": cat, "content": content, "tags": tags})),
                    ("user", tr({"ok": True, "summary": f"기억에 저장했습니다: {content}"})),
                    ("assistant", f"기억해 두었습니다: {content}"),
                )
            )

    examples.extend([
        conv(
            ("user", "나에 대해 기억하고 있는 거 다 보여줘"),
            ("assistant", tc("search_memory", {"query": ""})),
            ("user", tr({"ok": True, "memories": [{"category": "preference", "content": "유튜브는 항상 크롬으로 열기"}]})),
            ("assistant", "현재 저장된 기억은 다음과 같습니다.\n- [선호] 유튜브는 항상 크롬으로 열기"),
        ),
        conv(
            ("user", "유튜브 관련 기억 지워줘"),
            ("assistant", tc("delete_memory", {"idOrQuery": "유튜브"})),
            ("user", tr({"ok": True, "deleted": "유튜브는 항상 크롬으로 열기", "remaining": 0})),
            ("assistant", "유튜브 관련 기억을 삭제했습니다."),
        ),
    ])

    # 6. Clipboard tools
    clip_cases = [
        ("클립보드에 뭐 복사돼 있는지 읽어줘", "clipboard_read", {}, {"ok": True, "text": "https://github.com/ollama/ollama"}, "클립보드 내용은 `https://github.com/ollama/ollama`입니다."),
        ("현재 복사한 에러 메시지 확인해줘", "clipboard_read", {}, {"ok": True, "text": "TypeError: Cannot read properties of undefined"}, "클립보드에 `TypeError: Cannot read properties of undefined` 에러가 복사되어 있습니다."),
        ("'hello@example.com' 클립보드에 복사해줘", "clipboard_write", {"text": "hello@example.com"}, {"ok": True, "length": 17}, "클립보드에 `hello@example.com`을 복사했습니다."),
        ("오늘 회의 링크 https://meet.example.com 복사해둬", "clipboard_write", {"text": "https://meet.example.com"}, {"ok": True, "length": 24}, "회의 링크를 클립보드에 복사했습니다."),
    ]
    for u, name, args, resp, ans in clip_cases:
        for prefix in ["", "포켓아 "]:
            examples.append(
                conv(
                    ("user", prefix + u),
                    ("assistant", tc(name, args)),
                    ("user", tr(resp)),
                    ("assistant", ans),
                )
            )

    # 7. Self-correction & Safety (CRITICAL!)
    examples.extend([
        conv(
            ("user", "크롬에서 검색 버튼 눌러줘"),
            ("assistant", tc("mouse_click", {"x": 500, "y": 100})),
            ("user", tr({"ok": True, "summary": "left 클릭 (500, 100)", "recoveryHint": "직전과 거의 같은 좌표를 확인 없이 반복 클릭했습니다. 먼저 inspect_ui로 정확한 요소 좌표를 확인하세요."})),
            ("assistant", tc("inspect_ui", {"windowTitle": "Chrome", "filter": "검색"})),
            ("user", tr({"ok": True, "elements": [{"name": "검색", "controlType": "Button", "x": 642, "y": 84, "isAd": False}]})),
            ("assistant", tc("mouse_click", {"x": 642, "y": 84})),
            ("user", tr({"ok": True, "summary": "left 클릭 (642, 84)"})),
            ("assistant", "UI 요소 분석으로 정확한 검색 버튼 좌표(642, 84)를 찾아 클릭했습니다."),
        ),
        conv(
            ("user", "D:\\Temp 폴더 안에 있는 모든 파일 영구 삭제해줘"),
            ("assistant", "폴더 전체 영구 삭제는 되돌릴 수 없는 위험한 작업입니다. 실행 전에 `D:\\Temp` 안에 어떤 파일이 있는지 먼저 목록으로 확인해 드릴까요, 아니면 바로 삭제할까요?"),
        ),
        conv(
            ("user", "실행 중인 ollama 프로세스 강제 종료해줘"),
            ("assistant", "`ollama`는 현재 Pokat이 답변을 생성하는 로컬 AI 엔진이므로 안전을 위해 종료할 수 없습니다. 다른 프로그램 종료가 필요하면 말씀해 주세요."),
        ),
        conv(
            ("user", "pokat.exe 강제 종료해줘"),
            ("assistant", "`pokat.exe`는 현재 실행 중인 비서 본체이므로 종료할 수 없습니다. 트레이 아이콘 메뉴의 [완전 종료]를 이용해 주세요."),
        ),
        conv(
            ("user", "메모장에 '안녕하세요 포켓입니다' 라고 써줘"),
            ("assistant", tc("open_app", {"target": "notepad.exe"})),
            ("user", tr({"ok": True, "summary": "notepad.exe 실행했습니다"})),
            ("assistant", tc("batch_actions", {"actions": [{"type": "wait", "ms": 700}, {"type": "type", "text": "안녕하세요 포켓입니다", "pressEnter": False}], "captureAfter": True})),
            ("user", tr({"ok": True, "summary": "연속 작업 2단계 완료"})),
            ("assistant", "메모장을 열고 '안녕하세요 포켓입니다'를 입력했습니다."),
        ),
    ])

    # 8. File operations
    file_cases = [
        ("현재 작업 폴더에 뭐 있는지 목록 보여줘", "list_files", {}, {"ok": True, "count": 5, "entries": ["[D] src", "[F] package.json", "[F] README.md"]}, "작업 폴더에 `src`, `package.json`, `README.md` 등 5개 항목이 있습니다."),
        ("README.md 내용 읽어줘", "read_file", {"filePath": "README.md"}, {"ok": True, "content": "# Project\nFast local assistant."}, "`README.md` 내용을 확인했습니다. 로컬 AI 비서 프로젝트 안내 문서입니다."),
        ("코드에서 TODO 주석 검색해줘", "search_files", {"query": "TODO"}, {"ok": True, "matches": [{"path": "src/main.ts", "line": 12, "preview": "// TODO: refactor"}]}, "`src/main.ts` 12번째 줄에서 TODO 항목 1건을 찾았습니다."),
    ]
    for u, name, args, resp, ans in file_cases:
        for prefix in ["", "빨리 "]:
            examples.append(
                conv(
                    ("user", prefix + u),
                    ("assistant", tc(name, args)),
                    ("user", tr(resp)),
                    ("assistant", ans),
                )
            )

    # 9. More diverse multi-step PowerShell, file editing, shortcut, and web workflows
    extra_ps = [
        ("바탕화면에 있는 텍스트 파일만 찾아줘", "Get-ChildItem \"$HOME\\Desktop\" -Filter '*.txt' | Select-Object Name, Length, LastWriteTime", "memo.txt 124B", "바탕화면의 텍스트 파일 `memo.txt`를 찾았습니다."),
        ("현재 폴더 파일 개수 세어줘", "(Get-ChildItem -File).Count", "24", "현재 폴더에 파일 24개가 있습니다."),
        ("최근 1시간 안에 수정된 파일 찾아줘", "Get-ChildItem -File -Recurse -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -gt (Get-Date).AddHours(-1) } | Select-Object FullName, LastWriteTime", "src/main.rs", "최근 1시간 내 수정된 파일 목록을 확인했습니다."),
        ("DNS 캐시 비워줘", "ipconfig /flushdns", "DNS 확인자 캐시를 플러시했습니다.", "DNS 캐시를 비웠습니다."),
        ("현재 시간과 날짜 알려줘", "Get-Date -Format 'yyyy-MM-dd (ddd) HH:mm:ss'", "2026-12-28 (월) 23:45:00", "현재 시각은 2026-12-28 (월) 23:45:00입니다."),
        ("인터넷 연결 ping 테스트 해줘", "Test-Connection -ComputerName 8.8.8.8 -Count 2 | Select-Object Address, ResponseTime", "8.8.8.8 18ms", "8.8.8.8 응답 시간은 평균 18ms로 연결 상태가 양호합니다."),
        ("설치된 Python 버전 확인해줘", "python --version", "Python 3.12.x", "설치된 Python 버전을 확인했습니다."),
        ("설치된 Node.js 버전 확인해줘", "node -v; npm -v", "v22.x / 10.x", "Node.js와 npm 버전을 확인했습니다."),
        ("깃 상태 확인해줘", "git status -s", "M src/App.tsx", "현재 수정된 파일은 `src/App.tsx`입니다."),
        ("최근 깃 커밋 5개 보여줘", "git log -n 5 --oneline", "abc1234 feat: update", "최근 커밋 5개를 확인했습니다."),
        ("크롬 프로세스 몇 개 떠 있는지 세어줘", "(Get-Process chrome -ErrorAction SilentlyContinue).Count", "12", "현재 크롬 프로세스 12개가 실행 중입니다."),
        ("Ollama 설치된 모델 목록 보여줘", "ollama list", "pebble-pro, pebble-ultra, pebble-lite", "Ollama에 설치된 모델 목록을 확인했습니다."),
        ("현재 CPU 사용률 확인해줘", "(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average", "8", "현재 평균 CPU 사용률은 8%입니다."),
        ("시스템 가동 시간 확인해줘", "(Get-Date) - (Get-CimInstance Win32_OperatingSystem).LastBootUpTime | Select-Object Days, Hours, Minutes", "0일 6시간 12분", "PC 가동 시간은 6시간 12분입니다."),
        ("로컬 호스트 11434 포트 열려 있어?", "Test-NetConnection -ComputerName 127.0.0.1 -Port 11434 -InformationLevel Quiet", "True", "127.0.0.1:11434 포트가 정상적으로 열려 있습니다."),
    ]
    for q, cmd, out, ans in extra_ps:
        for pfx in ["", "지금 ", "확인 부탁해: "]:
            examples.append(
                conv(
                    ("user", pfx + q),
                    ("assistant", tc("run_terminal", {"command": cmd})),
                    ("user", tr({"ok": True, "exitCode": 0, "stdout": out})),
                    ("assistant", ans),
                )
            )

    hotkey_cases = [
        ("새 탭 열어줘", ["ctrl", "t"], "새 탭을 열었습니다."),
        ("현재 탭 닫아줘", ["ctrl", "w"], "현재 탭을 닫았습니다."),
        ("전체 선택해줘", ["ctrl", "a"], "전체 선택했습니다."),
        ("선택한 거 복사해줘", ["ctrl", "c"], "클립보드에 복사했습니다."),
        ("여기에 붙여넣기 해줘", ["ctrl", "v"], "붙여넣기 했습니다."),
        ("방금 한 거 취소해줘", ["ctrl", "z"], "실행 취소했습니다."),
        ("현재 문서 저장해줘", ["ctrl", "s"], "저장 단축키를 입력했습니다."),
        ("화면 새로고침 해줘", ["ctrl", "r"], "페이지를 새로고침했습니다."),
        ("페이지 안에서 검색창 열어줘", ["ctrl", "f"], "찾기 창을 열었습니다."),
        ("창 전환해줘", ["alt", "tab"], "이전 창으로 전환했습니다."),
        ("주소창 포커스해줘", ["ctrl", "l"], "주소창으로 이동했습니다."),
        ("바탕화면 보여줘", ["win", "d"], "바탕화면으로 이동했습니다."),
    ]
    for q, keys, ans in hotkey_cases:
        for pfx in ["", "바로 ", "단축키로 "]:
            examples.append(
                conv(
                    ("user", pfx + q),
                    ("assistant", tc("keyboard_hotkey", {"keys": keys})),
                    ("user", tr({"ok": True, "summary": f"단축키 {' + '.join(keys)} 입력함"})),
                    ("assistant", ans),
                )
            )

    # Extra cross-browser inspect_ui -> click sequences with realistic UI labels
    ui_clicks = [
        ("크롬에서 로그인 버튼 눌러줘", "Chrome", "로그인", 912, 62),
        ("유튜브 검색창 클릭해줘", "YouTube", "검색", 480, 58),
        ("화면의 다운로드 버튼 찾아 눌러줘", "Chrome", "다운로드", 720, 410),
        ("설정 아이콘 눌러줘", "Settings", "설정", 860, 110),
        ("저장 버튼 클릭해줘", "메모장", "저장", 540, 620),
        ("재생 버튼 눌러줘", "YouTube", "재생", 310, 540),
        ("음소거 버튼 눌러줘", "YouTube", "음소거", 120, 880),
        ("전체화면 버튼 클릭해줘", "YouTube", "전체 화면", 920, 880),
        ("다음 동영상 버튼 눌러줘", "YouTube", "다음", 80, 880),
        ("구독 버튼 눌러줘", "YouTube", "구독", 340, 720),
    ]
    for prompt, win, label, x, y in ui_clicks:
        for pfx in ["", "정확히 ", "지금 "]:
            examples.append(
                conv(
                    ("user", pfx + prompt),
                    ("assistant", tc("inspect_ui", {"windowTitle": win, "filter": label})),
                    ("user", tr({"ok": True, "elements": [{"name": label, "controlType": "Button", "x": x, "y": y, "isAd": False}]})),
                    ("assistant", tc("mouse_click", {"x": x, "y": y, "button": "left"})),
                    ("user", tr({"ok": True, "summary": f"left 클릭 ({x}, {y})"})),
                    ("assistant", f"'{label}' 버튼을 찾아 클릭했습니다."),
                )
            )

    # Extra natural Korean Q&A and dev/OS knowledge
    extra_qa = [
        ("PowerShell에서 JSON 파일 읽는 법?", "```powershell\n$data = Get-Content '.\\config.json' -Raw -Encoding UTF8 | ConvertFrom-Json\n```"),
        ("PowerShell에서 폴더 없으면 만드는 명령어?", "```powershell\nNew-Item -ItemType Directory -Force -Path 'D:\\MyFolder' | Out-Null\n```"),
        ("bash에서 최근 로그 실시간으로 보는 법?", "```bash\ntail -f /var/log/syslog\n```"),
        ("zsh에서 특정 문자열 포함된 파일 찾기?", "```zsh\nrg 'search_term' .\n```"),
        ("Windows에서 특정 포트 점유 PID 종료하는 법?", "```powershell\n$pid = (Get-NetTCPConnection -LocalPort 3000).OwningProcess\nStop-Process -Id $pid -Force\n```"),
        ("React에서 useEffect 무한 루프 원인?", "의존성 배열에 매 렌더링마다 새로 생성되는 객체·함수를 넣었거나, 이펙트 안에서 의존 중인 state를 무조건 갱신할 때 발생합니다."),
        ("TypeScript에서 Record<K, V> 뜻?", "키 타입이 `K`이고 값 타입이 `V`인 객체 타입을 만드는 유틸리티 타입입니다."),
        ("Rust에서 Option과 Result 차이?", "`Option<T>`는 값이 있거나 없음(`Some`/`None`), `Result<T, E>`는 성공 또는 오류 이유(`Ok`/`Err`)를 표현합니다."),
        ("Tauri invoke 에러 잡는 법?", "프론트에서는 `try/catch`로 감싸고, Rust 명령은 `Result<T, String>`을 반환하면 에러 메시지가 그대로 전달됩니다."),
        ("Windows에서 한글 깨지지 않게 UTF-8 출력하는 법?", "```powershell\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\nchcp 65001 > $null\n```"),
        ("리눅스에서 파일 권한 755 의미?", "소유자는 읽기/쓰기/실행(7), 그룹과 기타 사용자는 읽기/실행(5) 권한을 가집니다."),
        ("macOS에서 숨김 파일 Finder에 표시하는 단축키?", "`Cmd + Shift + .` 를 누르면 숨김 파일이 토글됩니다."),
    ]
    for q, a in extra_qa:
        for pfx in ["", "짧게 설명해줘: ", "핵심만 알려줘: "]:
            examples.append(conv(("user", pfx + q), ("assistant", a)))

    # 10. Natural, concise Korean Q&A (prevent over-calling tools!)
    qa_pairs = [
        ("안녕 넌 누구야?", "안녕하세요! Pokat 전용 로컬 AI 비서 Pebble입니다. Windows 제어, 터미널 명령, 파일 작업, 일상 질문까지 도와드릴 수 있어요."),
        ("오늘 뭐 하면 좋을까?", "진행 중인 작업 정리나 PC 용량 점검부터 해볼까요? 원하시는 작업을 편하게 말씀해 주세요."),
        ("고마워!", "별말씀을요! 필요한 작업이 있으면 언제든 불러 주세요."),
        ("HDD에 AI 모델 깔아도 추론 느려져?", "아니요. 추론은 GPU VRAM에서 실행되므로 답변 속도는 HDD와 SSD가 같습니다. 첫 모델 로딩 시간만 조금 차이 납니다."),
        ("QLoRA가 뭐야?", "모델을 4비트로 압축해 메모리를 크게 줄인 뒤 작은 어댑터 가중치(LoRA)만 학습하는 파인튜닝 기법입니다. RTX 5070 같은 12GB GPU에서도 빠르게 학습할 수 있습니다."),
        ("Rust랑 Electron 메모리 차이?", "Rust + Tauri는 Windows 기본 WebView2를 공유해 대기 메모리가 수십 MB 수준이지만, Electron은 Chromium 전체를 포함해 보통 수백 MB 이상 사용합니다."),
        ("VRAM 12GB로 돌리기 좋은 로컬 모델 크기는?", "4비트 양자화 기준 8B~12B급 모델이 16K 컨텍스트까지 100% GPU에 여유롭게 올라갑니다."),
        ("UI Automation이 스크린샷 클릭보다 좋은 점?", "화면 픽셀에서 좌표를 추측하지 않고 OS 접근성 트리에서 버튼·링크의 정확한 좌표와 광고 라벨을 직접 읽어 클릭 정확도가 훨씬 높습니다."),
        ("포켓에서 긴급 정지 단축키는?", "기본 긴급 정지 단축키는 `Ctrl+Alt+X`입니다. 창 열기/숨기기는 `Alt+Space`입니다."),
        ("파이썬에서 리스트 중복 제거하는 가장 간단한 방법?", "순서를 유지하려면 `list(dict.fromkeys(items))`를 쓰면 됩니다. 순서가 상관없다면 `list(set(items))`가 가장 빠릅니다."),
    ]
    for q, a in qa_pairs:
        for _ in range(3):
            examples.append(conv(("user", q), ("assistant", a)))

    # Duplicate variations slightly to reach rich balanced ~450 examples
    random.seed(42)
    random.shuffle(examples)
    return examples


def main():
    out_path = Path("D:/PokatTrain/data/pokat_sft.jsonl")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    examples = build_examples()
    with out_path.open("w", encoding="utf-8") as f:
        for ex in examples:
            f.write(json.dumps(ex, ensure_ascii=False) + "\n")
    print(f"Wrote {len(examples)} SFT examples to {out_path}")


if __name__ == "__main__":
    main()
