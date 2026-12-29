$ErrorActionPreference = 'Stop'

$cargoBin = "$env:USERPROFILE\.cargo\bin"
$msvcBin  = 'C:\Program Files\Microsoft Visual Studio\18\Community\VC\Tools\MSVC\14.52.37025\bin\Hostx64\x64'
$msvcLib  = 'C:\Program Files\Microsoft Visual Studio\18\Community\VC\Tools\MSVC\14.52.37025\lib\x64'
$msvcInc  = 'C:\Program Files\Microsoft Visual Studio\18\Community\VC\Tools\MSVC\14.52.37025\include'

$sdkRoot  = "$env:LOCALAPPDATA\PokatWinSDK"
$rcBin    = "$sdkRoot\buildtools\bin\10.0.28000.0\x64"
$umLib    = "$sdkRoot\cpp-x64\c\um\x64"
$ucrtLib  = "$sdkRoot\cpp-x64\c\ucrt\x64"
$incBase  = "$sdkRoot\cpp\c\Include\10.0.28000.0"

$env:PATH    = "$cargoBin;$msvcBin;$rcBin;$env:PATH"
$env:LIB     = "$msvcLib;$umLib;$ucrtLib"
$env:INCLUDE = "$msvcInc;$incBase\um;$incBase\shared;$incBase\ucrt"
$env:WindowsSdkDir = "$sdkRoot\cpp\c"
$env:WindowsSDKVersion = '10.0.28000.0\'
$env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER = "$msvcBin\link.exe"
$env:RC = "$rcBin\rc.exe"

& "$cargoBin\cargo.exe" @args
exit $LASTEXITCODE
