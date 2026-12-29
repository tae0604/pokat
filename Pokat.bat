@echo off
cd /d "%~dp0"
if exist "src-tauri\target\release\pokat.exe" (
  start "" "src-tauri\target\release\pokat.exe"
) else (
  echo Pokat release binary not found. Building...
  powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\cargo-env.ps1" build --release --features custom-protocol --manifest-path src-tauri\Cargo.toml
  if exist "src-tauri\target\release\pokat.exe" start "" "src-tauri\target\release\pokat.exe"
)
