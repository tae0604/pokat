param(
  [switch]$SkipTauriBuild,
  [switch]$SkipAssetGen
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'

$msvcDir = Get-ChildItem 'C:\Program Files\Microsoft Visual Studio\*\*\VC\Tools\MSVC\*' -Directory -ErrorAction SilentlyContinue |
  Sort-Object Name -Descending |
  Select-Object -First 1
if (-not $msvcDir) {
  throw 'Could not locate Visual Studio MSVC toolchain.'
}
$msvcBin = Join-Path $msvcDir.FullName 'bin\Hostx64\x64'
$msvcLib = Join-Path $msvcDir.FullName 'lib\x64'
$msvcInc = Join-Path $msvcDir.FullName 'include'

$sdkRoot = Join-Path $env:LOCALAPPDATA 'PokatWinSDK'
$sdkVer = '10.0.28000.0'
$rcBin = Join-Path $sdkRoot "buildtools\bin\$sdkVer\x64"
$umLib = Join-Path $sdkRoot 'cpp-x64\c\um\x64'
$ucrtLib = Join-Path $sdkRoot 'cpp-x64\c\ucrt\x64'
$incBase = Join-Path $sdkRoot "cpp\c\Include\$sdkVer"

$env:PATH = "$cargoBin;$msvcBin;$rcBin;$env:PATH"
$nodeDir = 'C:\Users\aeyey\AppData\Local\Programs\nodejs'
if (Test-Path $nodeDir) {
  $env:PATH = "$nodeDir;$env:PATH"
}
$env:LIB = "$msvcLib;$umLib;$ucrtLib"
$env:INCLUDE = "$msvcInc;$incBase\um;$incBase\shared;$incBase\ucrt"
$env:WindowsSdkDir = Join-Path $sdkRoot 'cpp\c'
$env:WindowsSDKVersion = "$sdkVer\"
$env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER = Join-Path $msvcBin 'link.exe'
$env:RC = Join-Path $rcBin 'rc.exe'

Push-Location $root
try {
  if (-not $SkipAssetGen) {
    Write-Host '==> Generating Pokat icons and installer brand assets...'
    & node scripts/generate-icons.mjs
    if ($LASTEXITCODE -ne 0) { throw 'generate-icons.mjs failed' }
    & node scripts/generate-installer-assets.mjs
    if ($LASTEXITCODE -ne 0) { throw 'generate-installer-assets.mjs failed' }
  }

  $appVer = (Get-Content (Join-Path $root 'src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json).version
  if (-not $appVer) { $appVer = '1.1.0' }
  $nsisDir = Join-Path $root 'src-tauri\target\release\bundle\nsis'
  $setupExe = Join-Path $nsisDir "Pokat_${appVer}_x64-setup.exe"
  $coreExe = Join-Path $nsisDir "Pokat_${appVer}_x64-nsis-core.exe"

  if (-not $SkipTauriBuild -or -not (Test-Path $coreExe)) {
    Write-Host '==> Building Tauri core NSIS bundle...'
    $releaseExe = Join-Path $root 'src-tauri\target\release\pokat.exe'
    $stamp = Get-Date -Format 'HHmmss'
    $movedPrev = $null
    if (Test-Path $releaseExe) {
      $movedPrev = Join-Path $root "src-tauri\target\release\pokat.prev.$stamp.exe"
      try {
        Move-Item -Path $releaseExe -Destination $movedPrev -Force
      } catch {
        $movedPrev = $null
      }
    }

    & npx.cmd tauri build --bundles nsis
    if ($LASTEXITCODE -ne 0) {
      if ($movedPrev -and (Test-Path $movedPrev) -and -not (Test-Path $releaseExe)) {
        Move-Item -Path $movedPrev -Destination $releaseExe -Force -ErrorAction SilentlyContinue
      }
      throw "npx.cmd tauri build --bundles nsis failed (exit $LASTEXITCODE)"
    }

    Get-ChildItem (Join-Path $root 'src-tauri\target\release\pokat.prev.*.exe') -ErrorAction SilentlyContinue | ForEach-Object {
      Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue
    }

    if (-not (Test-Path $setupExe)) {
      throw "Expected NSIS output not found: $setupExe"
    }
    Copy-Item -Path $setupExe -Destination $coreExe -Force
  }

  $cargoExe = Join-Path $cargoBin 'cargo.exe'
  $uninstBuilt = Join-Path $root 'installer\target\release\pokat-uninstall.exe'
  $uninstPayload = Join-Path $root 'installer\target\release\pokat-uninstall-payload.exe'

  Write-Host '==> Building modern native Windows 11 uninstaller (pokat-uninstall)...'
  $env:POKAT_BIN_ROLE = 'uninstaller'
  Remove-Item Env:POKAT_NSIS_PAYLOAD -ErrorAction SilentlyContinue
  Remove-Item Env:POKAT_UNINSTALLER_PATH -ErrorAction SilentlyContinue
  & $cargoExe build --release --manifest-path installer/Cargo.toml --bin pokat-uninstall
  if ($LASTEXITCODE -ne 0) { throw 'cargo build for pokat-uninstall failed' }
  if (-not (Test-Path $uninstBuilt)) {
    throw "Expected uninstaller output not found: $uninstBuilt"
  }
  Copy-Item -Path $uninstBuilt -Destination $uninstPayload -Force
  $uninstItem = Get-Item $uninstPayload

  Write-Host '==> Building modern native Windows 11 installer (pokat-setup)...'
  $env:POKAT_BIN_ROLE = 'installer'
  $env:POKAT_NSIS_PAYLOAD = $coreExe
  $env:POKAT_UNINSTALLER_PATH = $uninstPayload
  & $cargoExe build --release --manifest-path installer/Cargo.toml --bin pokat-setup
  if ($LASTEXITCODE -ne 0) { throw 'cargo build for pokat-setup failed' }

  $builtWrapper = Join-Path $root 'installer\target\release\pokat-setup.exe'
  if (-not (Test-Path $builtWrapper)) {
    throw "Expected wrapper output not found: $builtWrapper"
  }
  Copy-Item -Path $builtWrapper -Destination $setupExe -Force

  $finalItem = Get-Item $setupExe
  $finalHash = (Get-FileHash -Path $setupExe -Algorithm SHA256).Hash.ToLower()
  $coreHash = (Get-FileHash -Path $coreExe -Algorithm SHA256).Hash.ToLower()
  Write-Host ''
  Write-Host 'SUCCESS: Built modern Pokat Windows installer'
  Write-Host "  Path        : $setupExe"
  Write-Host "  Size        : $($finalItem.Length) bytes ($([Math]::Round($finalItem.Length / 1MB, 2)) MiB)"
  Write-Host "  Uninstaller : $($uninstItem.Length) bytes ($([Math]::Round($uninstItem.Length / 1MB, 2)) MiB)"
  Write-Host "  SHA-256     : $finalHash"
  Write-Host "  Core Hash   : $coreHash"
} finally {
  Remove-Item Env:POKAT_BIN_ROLE -ErrorAction SilentlyContinue
  Remove-Item Env:POKAT_UNINSTALLER_PATH -ErrorAction SilentlyContinue
  Pop-Location
}
