$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
$python = Join-Path (Get-Location) ".venv/Scripts/python.exe"
if (!(Test-Path -LiteralPath $python)) { throw "Run python -m venv .venv and install backend/requirements.txt first" }
if (!$env:EVENTMIND_DB) { $env:EVENTMIND_DB = Join-Path $env:USERPROFILE ".eventmind/demo.sqlite3" }
if (!(Test-Path -LiteralPath $env:EVENTMIND_DB) -and !$env:EVENTMIND_DEMO_PASSWORD) {
    $prompt = Read-Host "Local demo password (first launch)" -AsSecureString
    $env:EVENTMIND_DEMO_PASSWORD = [System.Net.NetworkCredential]::new("", $prompt).Password
}
& $python -m uvicorn backend.core.api:app --host 127.0.0.1 --port 8000 --workers 1
exit $LASTEXITCODE
