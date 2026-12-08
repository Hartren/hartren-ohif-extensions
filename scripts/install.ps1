# Adds the Hartren extensions and the Reporting Viewer mode to an OHIF 3.x viewer (3.13 or newer) (Windows).
# Usage: powershell -ExecutionPolicy Bypass -File scripts\install.ps1 <path-to-ohif-viewer> [--dry-run] [--uninstall] [--link] [--force]
$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error 'Node.js 24 or newer is needed (https://nodejs.org).'
  exit 1
}
& node (Join-Path $PSScriptRoot 'install.mjs') @args
exit $LASTEXITCODE
