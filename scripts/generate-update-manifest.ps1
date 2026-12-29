param(
  [Parameter(Mandatory = $true)][string]$FilePath,
  [Parameter(Mandatory = $true)][string]$Version,
  [Parameter(Mandatory = $true)][string]$DownloadUrl,
  [string]$Notes = "",
  [string]$OutPath = "latest.json"
)

if (-not (Test-Path $FilePath)) {
  throw "File not found: $FilePath"
}

$hash = (Get-FileHash -Path $FilePath -Algorithm SHA256).Hash.ToLower()
$size = (Get-Item $FilePath).Length
$cleanVersion = $Version.TrimStart('v', 'V')

$manifest = [ordered]@{
  version = $cleanVersion
  notes = $Notes
  pub_date = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  platforms = [ordered]@{
    "windows-x86_64" = [ordered]@{
      url = $DownloadUrl
      sha256 = $hash
      size = $size
    }
  }
}

$json = $manifest | ConvertTo-Json -Depth 5
Set-Content -Path $OutPath -Value $json -Encoding UTF8
Write-Host "Wrote update manifest: $OutPath"
Write-Host "  version : $cleanVersion"
Write-Host "  sha256  : $hash"
Write-Host "  size    : $size bytes"
