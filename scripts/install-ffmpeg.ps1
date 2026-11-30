# Installs FFmpeg through Chocolatey with retries for transient feed errors,
# then verifies that the ffmpeg on PATH reports the requested version.
# Usage: pwsh scripts/install-ffmpeg.ps1 -Version 8.1.2   (or -Version latest)
param(
  [Parameter(Mandatory = $true)]
  [string]$Version
)

$requested = $Version
$arguments = @("install", "ffmpeg", "-y", "--no-progress")
if ($requested -ne "latest") { $arguments += "--version=$requested" }
$installed = $false
for ($attempt = 1; $attempt -le 3; $attempt++) {
  & choco @arguments
  $binary = Get-Command ffmpeg -ErrorAction SilentlyContinue
  if ($LASTEXITCODE -eq 0 -and $binary) {
    $versionLine = (& ffmpeg -version | Select-Object -First 1)
    if ($requested -eq "latest" -or $versionLine -match ("^ffmpeg version " + [regex]::Escape($requested) + "(?:\D|$)")) {
      $installed = $true
      break
    }
    Write-Warning "Expected FFmpeg $requested but PATH resolves to: $versionLine"
  }
  if ($attempt -lt 3) { Start-Sleep -Seconds (20 * $attempt) }
}
if (-not $installed) { throw "FFmpeg $requested cannot be installed after 3 attempts." }
