# Pokat

내 Windows PC와 안드로이드 기기에서 바로 실행되는 경량 로컬 AI 비서입니다.  
**Tauri v2 + Rust + React + Tailwind CSS v4** 기반으로 메모리 사용량을 최소화하며, **Ollama를 따로 설치하지 않아도 되는 자체 내장 AI 엔진(`llama-server` Vulkan/CPU 자동 감지)**을 기본으로 제공합니다. 이미 Ollama를 쓰고 있는 PC에서는 포트와 폴더를 완전히 분리해 충돌 없이 함께 사용할 수 있습니다.

## 다운로드 (GitHub Releases)

최신 릴리스: [Pokat v1.1.0](https://github.com/tae0604/pokat/releases/tag/v1.1.0)

- **Windows 설치파일 (권장)**: `Pokat_1.1.0_x64-setup.exe` (Windows 11 네이티브 단일 화면 설치 프로그램, 현재 사용자 기준 설치)
- **Windows 포터블 실행 파일**: `pokat.exe`
- **Android APK**: `Pokat_1.1.0_android.apk` (온디바이스 LLM 단독 실행 및 Windows PC 리모트 지원)

## 주요 기능

- **Ollama 설치 불필요 (Pokat 내장 AI 엔진)**: 첫 실행 시 `llama-server` (Vulkan GPU 가속, 미지원 시 CPU 자동 전환)와 `Pebble 1.0 Lite / Pro / Ultra` 모델을 자동 구성 (`11435` 포트, `gguf/` 전용 폴더)
- **기존 Ollama 무충돌 공존**: PC에 설치된 Ollama(`11434` 포트)를 자동 감지하며 포트, 폴더, VRAM을 분리해 언제든 전환 가능
- **Pebble 1.0 전용 라인업**: `Pebble 1.0 Lite` (경량 노트북), `Pebble 1.0 Pro` (기본 올라운더), `Pebble 1.0 Ultra` (고성능 GPU) 및 로컬 `.gguf` 파일 불러오기
- **모바일 PC 리모트 & Android 앱**: 같은 Wi-Fi(`17890/tcp`, `17891/udp`) 또는 USB(`adb reverse tcp:17890 tcp:17890`)로 6자리 PIN 페어링하여 PC 화면 제어, PowerShell 터미널, PC AI 스트리밍 채팅 사용 가능 (PC 없이 안드로이드 온디바이스 LLM 단독 실행 지원)
- **PowerShell 터미널 및 파일 도구**: 명령 위험도 자동 분류(안전 조회 / 일반 변경 / 고위험), 실시간 스트리밍 출력, diff 표시
- **Windows 화면 및 UI 정밀 제어**: Win32 UI Automation 요소/광고 판별(`inspect_ui`), 0~1000 좌표 캡처, 상단 밀착 `#0077FF` 제어 노치 오버레이
- **웹 검색, 장기 기억, 자동 업데이트**: 실시간 웹 검색/요약(`web_search`, `web_fetch`), 선호 및 습관 기억(`memory.json`), GitHub Releases SHA-256 무결성 검증 자동 업데이트

## 기본 단축키

- `Alt+Space`: Pokat 창 열기 / 숨기기
- `Ctrl+Alt+X`: 터미널 및 마우스/키보드 조작 긴급 정지

## 개발 및 빌드

```powershell
# 의존성 설치 및 프론트엔드 개발 서버
npm install
npm run dev

# 프론트엔드 타입체크 및 빌드
npm run build

# Rust 테스트
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\cargo-env.ps1 test --manifest-path src-tauri\Cargo.toml
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\cargo-env.ps1 test --manifest-path installer\Cargo.toml

# 릴리스 실행 파일 빌드
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\cargo-env.ps1 build --release --features custom-protocol --manifest-path src-tauri\Cargo.toml

# Windows 설치 파일 빌드
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-installer.ps1
```

## 릴리스 매니페스트 생성

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\generate-update-manifest.ps1 `
  -FilePath "src-tauri\target\release\bundle\nsis\Pokat_1.1.0_x64-setup.exe" `
  -Version "1.1.0" `
  -DownloadUrl "https://github.com/tae0604/pokat/releases/download/v1.1.0/Pokat_1.1.0_x64-setup.exe" `
  -OutPath "latest.json"
```
