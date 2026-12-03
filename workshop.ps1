param(
  [ValidateSet('v0', 'v1', 'v2', 'v3')]
  [string]$Version = 'v3',
  [ValidateSet('up', 'live-demo', 'load-1k', 'load-10k', 'status', 'stop')]
  [string]$Mode = 'up'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$composeFile = Join-Path $root "$Version/docker-compose.yml"
$project = "workshop-$Version"

if ($Version -eq 'v0') {
  $apiUrl = 'http://localhost:3000'
  $targetUrl = 'http://app:3000'
} else {
  $apiUrl = 'http://localhost'
  $targetUrl = 'http://nginx:80'
}

function Invoke-WorkshopCompose([string[]]$composeArgs) {
  & docker compose -p $project --env-file (Join-Path $root '.env') -f $composeFile @composeArgs
  if ($LASTEXITCODE -ne 0) { throw "Docker Compose failed for $Version." }
}

function Assert-WorkshopRunning {
  $runningServices = & docker compose -p $project --env-file (Join-Path $root '.env') -f $composeFile ps --status running --services 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $runningServices) {
    throw "Workshop $Version is not running. Start it first with: workshop.bat $Version up"
  }
}

if ($Mode -eq 'stop') {
  Invoke-WorkshopCompose @('down')
  $monitoringFile = Join-Path $root 'monitoring/docker-compose.yml'
  $previousErrorAction = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  & docker compose -p 'workshop-monitoring' -f $monitoringFile down 2>&1 | Out-Null
  $ErrorActionPreference = $previousErrorAction
  exit 0
}

if ($Mode -eq 'status') {
  Invoke-WorkshopCompose @('ps')
  exit 0
}

if ($Mode -eq 'up') {
  $monitoringFile = Join-Path $root 'monitoring/docker-compose.yml'
  & docker compose -p 'workshop-monitoring' -f $monitoringFile up -d
  if ($LASTEXITCODE -ne 0) { throw 'Monitoring stack failed to start.' }

  foreach ($otherVersion in 'v0', 'v1', 'v2', 'v3') {
    if ($otherVersion -ne $Version) {
      $otherFile = Join-Path $root "$otherVersion/docker-compose.yml"
      & docker compose -p "workshop-$otherVersion" --env-file (Join-Path $root '.env') -f $otherFile down 2>&1 | Out-Null
    }
  }

  $upArgs = @('up', '-d', '--build')
  if ($Version -ne 'v0') { $upArgs += @('--scale', 'app=3') }
  Invoke-WorkshopCompose $upArgs
}

if ($Mode -eq 'up') {
  $frontendCommand = "Set-Location '$root/frontend'; `$env:VITE_API_URL='$apiUrl'; `$env:VITE_WORKSHOP_VERSION='$Version'; if (-not (Test-Path node_modules)) { npm install }; npm run dev"
  Start-Process powershell -ArgumentList @('-NoExit', '-Command', $frontendCommand) | Out-Null
  exit 0
}

if ($Mode -eq 'live-demo' -or $Mode -eq 'load-1k' -or $Mode -eq 'load-10k') {
  Assert-WorkshopRunning
}

$statsCommand = "docker stats (docker compose -p $project --env-file '$root/.env' -f '$composeFile' ps -q)"
Start-Process powershell -ArgumentList @('-NoExit', '-Command', $statsCommand) | Out-Null

$loadtestPath = ($root -replace '\\', '/') + '/loadtest'
$commonArgs = @(
  'run', '--rm', '--network', "${project}_default",
  '-e', "BASE_URL=$targetUrl",
  '-e', 'SAFETY_TIMEOUT=300s',
  '-e', "VERSION_LABEL=$Version",
  '-e', "RUN_LABEL=$Version-$Mode",
  '-e', 'K6_PROMETHEUS_RW_SERVER_URL=http://host.docker.internal:9090/api/v1/write',
  '-v', "$loadtestPath`:/work:ro",
  'grafana/k6:latest', 'run',
  '--out', 'experimental-prometheus-rw',
  '--summary-trend-stats', 'avg,min,med,max,p(90),p(95),p(99)'
)

if ($Mode -eq 'live-demo') {
  $commonArgs += @('-e', 'TEST_MODE=live-demo', '-e', 'LIVE_DEMO_DURATION=3m', '/work/loadtest.js')
} elseif ($Mode -eq 'load-10k') {
  $commonArgs += @('--vus', '10000', '--duration', '60s', '/work/loadtest.js')
} else {
  $commonArgs += @('--vus', '1000', '--duration', '60s', '/work/loadtest.js')
}

& docker @commonArgs
exit $LASTEXITCODE
