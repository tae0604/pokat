param(
  [switch]$SkipTests
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$androidDir = Join-Path $root 'android'

$env:JAVA_HOME = 'D:\Android\jdk-17'
$env:ANDROID_HOME = 'D:\Android\Sdk'
$env:ANDROID_SDK_ROOT = 'D:\Android\Sdk'
$env:GRADLE_USER_HOME = 'D:\Android\.gradle'
$env:PATH = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:PATH"

Push-Location $androidDir
try {
  if (-not $SkipTests) {
    Write-Host '==> Running Android unit tests...'
    & .\gradlew.bat testDebugUnitTest --no-daemon
    if ($LASTEXITCODE -ne 0) { throw "testDebugUnitTest failed (exit $LASTEXITCODE)" }
  }

  Write-Host '==> Building debug APK...'
  & .\gradlew.bat assembleDebug --no-daemon
  if ($LASTEXITCODE -ne 0) { throw "assembleDebug failed (exit $LASTEXITCODE)" }

  $apk = Join-Path $androidDir 'app\build\outputs\apk\debug\app-debug.apk'
  if (-not (Test-Path $apk)) { throw "APK not found: $apk" }
  $item = Get-Item $apk
  Write-Host ''
  Write-Host "SUCCESS: Built Pokat Android debug APK"
  Write-Host "  Path : $apk"
  Write-Host "  Size : $($item.Length) bytes ($([Math]::Round($item.Length / 1MB, 2)) MiB)"
} finally {
  Pop-Location
}
