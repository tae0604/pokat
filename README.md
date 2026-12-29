# Pokat

내 Windows PC에서 바로 실행되는 경량 로컬 AI 데스크톱 비서입니다.  
**Tauri v2 + Rust + React + Tailwind CSS v4** 기반으로 메모리 사용량을 최소화하며, **Ollama** 로컬 모델(`Pebble 1.0 Lite / Pro / Ultra`)과 클라우드 API(Gemini, OpenAI 호환, LM Studio)를 모두 지원합니다.

## 주요 기능

- **Pebble 1.0 전용 라인업**: `Pebble 1.0 Lite` (경량 노트북), `Pebble 1.0 Pro` (기본 올라운더), `Pebble 1.0 Ultra` (고성능 GPU)
- **전용 초기 설정 마법사**: 첫 실행 시 창 전체 크기로 PC 사양(GPU/VRAM, RAM, CPU), SSD/HDD 드라이브, 모델, 실행 권한을 안내
- **PowerShell 터미널 및 파일 도구**: 명령 위험도 자동 분류(안전 조회 / 일반 변경 / 고위험), 실시간 스트리밍 출력, diff 표시
- **Windows 화면 및 UI 정밀 제어**: Win32 UI Automation 요소/광고 판별(`inspect_ui`), 0~1000 좌표 캡처, 상단 밀착 `#0077FF` 제어 노치 오버레이
- **웹 검색 및 장기 기억**: 실시간 웹 검색/페이지 요약(`web_search`, `web_fetch`), 대화 간 선호 및 습관 기억(`memory.json`)
- **예약 작업 및 자동 업데이트**: 반복/일일 스케줄러, GitHub Releases 및 SHA-256 무결성 검증 자동 업데이트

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

# 릴리스 실행 파일 빌드
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\cargo-env.ps1 build --release --features custom-protocol --manifest-path src-tauri\Cargo.toml
```

## 릴리스 매니페스트 생성

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\generate-update-manifest.ps1 `
  -FilePath "src-tauri\target\release\pokat.exe" `
  -Version "1.0.0" `
  -DownloadUrl "https://github.com/tae0604/pokat/releases/download/v1.0.0/pokat.exe" `
  -OutPath "latest.json"
```
