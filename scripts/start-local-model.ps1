param([switch]$Cpu)

$ErrorActionPreference = 'Stop'
$modelRoot = Join-Path $PSScriptRoot '../.local-ai'
$executable = Join-Path $modelRoot 'runtime/llama-server.exe'
$modelFile = Join-Path $modelRoot 'models/model.gguf'
$visionFile = Join-Path $modelRoot 'models/vision.gguf'
$tokenFile = Join-Path $modelRoot 'runtime-token.txt'

foreach ($requiredFile in @($executable, $modelFile, $visionFile)) {
  if (-not (Test-Path -LiteralPath $requiredFile -PathType Leaf)) {
    throw "Local AI asset is missing: $requiredFile"
  }
}

if (-not (Test-Path -LiteralPath $tokenFile -PathType Leaf)) {
  $bytes = [System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
  [System.IO.File]::WriteAllText($tokenFile, [Convert]::ToHexString($bytes))
}

$gpuLayers = if ($Cpu) { '0' } else { 'all' }
& $executable --model $modelFile --mmproj $visionFile --alias qwen3-vl-2b --host 127.0.0.1 --port 8788 --api-key-file $tokenFile --ctx-size 3072 --parallel 1 --threads 6 --batch-size 256 --ubatch-size 128 --n-gpu-layers $gpuLayers --image-min-tokens 1024 --image-max-tokens 1024 --no-ui
exit $LASTEXITCODE
