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
$env:WILD_SIFT_ADAPTER = 'backend.speciesnet_adapter:detect'
$env:KAGGLEHUB_CACHE = Join-Path (Get-Location).Path 'backend\models\speciesnet'
& $python -m uvicorn backend.app:app --host 127.0.0.1 --port $Port
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}
