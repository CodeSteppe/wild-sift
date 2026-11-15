param(
    [ValidateRange(1, 65535)]
    [int]$Port = 8000
)

$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$python = Join-Path (Get-Location).Path '.venv-detector\Scripts\python.exe'
if (-not (Test-Path $python)) {
    throw 'Virtual environment not found. Follow the detector setup instructions in README.md.'
}
$env:MEGADETECTOR_ADAPTER = 'backend.megadetector_adapter:detect'
$env:TORCH_HOME = Join-Path (Get-Location).Path 'backend\models'
& $python -m uvicorn backend.app:app --host 127.0.0.1 --port $Port
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}
