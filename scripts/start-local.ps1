$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path $PSScriptRoot)
$env:Path = "$PWD\node_modules\ffmpeg-static;$env:Path"
function Test-CloneService($port,$name) {
  try { $reply = Invoke-RestMethod "http://127.0.0.1:$port/health" -TimeoutSec 2 }
  catch { return $false }
  if ($reply.app -ne $name) { throw "Port $port is occupied." }
  return $true
}
function Wait-CloneService($port,$name,$process) {
  for ($i=0; $i -lt 30; $i++) {
    if ($process.HasExited) { throw "Service exited. Check local-$port.log" }
    if (Test-CloneService $port $name) { return }
    Start-Sleep -Milliseconds 400
  }
  throw "Timeout on port $port"
}
if (!(Test-CloneService 5173 'clone-studio-local')) {
  if (!(Test-Path node_modules/bun-plugin-tailwind)) {
    bun install --frozen-lockfile
    if ($LASTEXITCODE) { throw 'Install failed' }
  }
  bun run build
  if ($LASTEXITCODE) { throw 'Build failed' }
  $app = Start-Process bun -ArgumentList 'server/src/local.ts' -PassThru -WindowStyle Hidden -RedirectStandardError local-5173.log
  Wait-CloneService 5173 'clone-studio-local' $app
}
if (!(Test-CloneService 4173 'clone-studio-preview-bridge')) {
  $bridge = Start-Process powershell -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File tools/local-preview-bridge/bridge.ps1' -PassThru -WindowStyle Hidden -RedirectStandardError local-4173.log
  Wait-CloneService 4173 'clone-studio-preview-bridge' $bridge
}
if (!$env:CLONE_NO_OPEN) { Start-Process chrome.exe 'http://127.0.0.1:5173/' }

