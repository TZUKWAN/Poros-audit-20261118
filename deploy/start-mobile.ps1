[CmdletBinding()]
param(
  [string]$NodePath = 'node',
  [string]$ModelBase = '',
  [switch]$RestartApp,
  [ValidatePattern('^(mobile|ide|ide-test-[a-f0-9]{12})$')][string]$Profile = 'mobile',
  [switch]$Json,
  [switch]$PrepareOnly,
  [switch]$Prebuilt
)

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Text.UTF8Encoding]::new($false)
# Use this PowerShell's security module even when launched from PowerShell 7.
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1') -ErrorAction Stop
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$nodeExecutable = (Get-Command $NodePath -ErrorAction Stop).Source
$minimumNode = [version]([IO.File]::ReadAllText((Join-Path $root '.node-version')).Trim())
$actualNode = [version]((& $nodeExecutable --version | Out-String).Trim().TrimStart('v'))
if ($actualNode.Major -ne $minimumNode.Major -or $actualNode -lt $minimumNode) {
  if ($NodePath -ne 'node') { throw 'Poros requires the Node version pinned in .node-version' }
  $nodeExecutable = (& $nodeExecutable (Join-Path $root 'scripts/start-local.mjs') --resolve-node | Select-Object -Last 1).Trim()
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $nodeExecutable)) { throw 'Could not prepare supported Node' }
}
$env:PATH = (Split-Path -Parent $nodeExecutable) + [IO.Path]::PathSeparator + $env:PATH
if ($ModelBase -and $ModelBase -notmatch '^http://127\.0\.0\.1:[1-9][0-9]{1,4}[/a-zA-Z0-9._~-]*$') {
  throw 'ModelBase must be an exact HTTP loopback base URL, including its port'
}

$stateDir = Join-Path $env:LOCALAPPDATA ('Poros\' + $Profile)
New-Item -Force -ItemType Directory -Path $stateDir | Out-Null
. (Join-Path $PSScriptRoot 'private-state.ps1')
Protect-PorosState $stateDir
$settings = Join-Path $stateDir 'deployment.env'
$loginFile = Join-Path $stateDir 'owner-login.txt'
$pidPath = Join-Path $stateDir 'application.pid'
$appPort = if ($Profile -eq 'ide') { 8787 } else { 8790 }
$dbPort = if ($Profile -eq 'ide') { 55502 } else { 55433 }
$s3Port = if ($Profile -eq 'ide') { 59070 } else { 59001 }
if ($Profile.StartsWith('ide-test-')) {
  foreach ($key in @('POROS_IDE_PORT', 'POROS_IDE_DB_PORT', 'POROS_IDE_S3_PORT')) {
    $value = [Environment]::GetEnvironmentVariable($key, 'Process')
    if ($value -notmatch '^\d+$' -or [int]$value -lt 1024 -or [int]$value -gt 65535) { throw 'An isolated test profile needs three explicit loopback ports' }
  }
  $appPort = [int]$env:POROS_IDE_PORT
  $dbPort = [int]$env:POROS_IDE_DB_PORT
  $s3Port = [int]$env:POROS_IDE_S3_PORT
}
if ($PrepareOnly -and $RestartApp) { throw 'Preparation never stops an existing service' }
$project = 'poros-' + $Profile
$family = if ($Profile.StartsWith('ide')) { 'ide' } else { 'mobile' }
$runtimeImage = 'poros/dsh:' + $family + '-bridge3'
$compilerImage = 'poros/compiler:' + $family + '-sdk1'

function New-PorosSecret([int]$Bytes) {
  $value = New-Object byte[] $Bytes
  $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $generator.GetBytes($value) } finally { $generator.Dispose() }
  return [BitConverter]::ToString($value).Replace('-', '').ToLowerInvariant()
}
function Assert-NativeSuccess([string]$Action) {
  if ($LASTEXITCODE -ne 0) { throw ('Failed: ' + $Action) }
}
function Write-Ready([int]$ApplicationPid, [bool]$Reused = $false) {
  $result = [pscustomobject]@{ URL = 'http://127.0.0.1:' + $appPort; OwnerSignIn = $loginFile; SettingsFile = $settings; PID = $ApplicationPid; Reused = $Reused }
  if ($Json) { $result | ConvertTo-Json -Compress } else { $result }
}
function Test-ApplicationReady([int]$ExpectedPid) {
  $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $appPort -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -eq $ExpectedPid })
  if (-not $listeners.Count) { return $false }
  try {
    $response = Invoke-RestMethod -TimeoutSec 1 -Uri ('http://127.0.0.1:' + $appPort + '/api/health')
    return $response.service -eq 'poros'
  } catch { return $false }
}
function Source-Hash([string[]]$Paths) {
  $files = @($Paths | ForEach-Object {
    $item = Get-Item -LiteralPath (Join-Path $root $_)
    if ($item.PSIsContainer) { Get-ChildItem -LiteralPath $item.FullName -File -Recurse } else { $item }
  } | Where-Object { $_.FullName -notlike '*\src\server\public\*' } | Sort-Object FullName)
  $text = ($files | ForEach-Object { $_.FullName + ':' + (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash }) -join "`n"
  $hash = [Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($text))).Replace('-', '').ToLowerInvariant() } finally { $hash.Dispose() }
}
function Docker-Os {
  $ErrorActionPreference = 'Continue'
  $value = & docker info --format '{{.OSType}}' 2>$null
  if ($LASTEXITCODE -eq 0) { return ($value | Out-String).Trim() }
  return ''
}
function Inspect-Image([string]$Image) {
  $ErrorActionPreference = 'Continue'
  $value = & docker image inspect $Image 2>$null
  if ($LASTEXITCODE -eq 0) { return @($value | ConvertFrom-Json)[0] }
  return $null
}
$startupLock = [IO.File]::Open((Join-Path $stateDir 'startup.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
Push-Location -LiteralPath $root
try {
if (-not (Test-Path -LiteralPath $settings)) {
  if (Get-NetTCPConnection -State Listen -LocalPort $appPort,$dbPort,$s3Port -ErrorAction SilentlyContinue) {
    throw 'A port required by the independent Poros mobile deployment is already in use'
  }
  $dbPassword = New-PorosSecret 24
  $s3Key = New-PorosSecret 16
  $s3Secret = New-PorosSecret 32
  $jwt = New-PorosSecret 32
  $vault = New-PorosSecret 32
  [IO.File]::WriteAllLines($settings, [string[]]@(
    ('PORT=' + $appPort)
    ('POROS_DB_PORT=' + $dbPort)
    ('POROS_S3_PORT=' + $s3Port)
    ('POROS_DB_PASSWORD=' + $dbPassword)
    ('DATABASE_URL=postgresql://poros:' + $dbPassword + '@127.0.0.1:' + $dbPort + '/poros?schema=public')
    ('S3_ENDPOINT=http://127.0.0.1:' + $s3Port)
    'S3_REGION=us-east-1'
    ('S3_BUCKET=poros-' + $Profile + '-artifacts')
    ('S3_ACCESS_KEY=' + $s3Key)
    ('S3_SECRET_KEY=' + $s3Secret)
    ('JWT_SECRET=' + $jwt)
    ('POROS_SETTINGS_KEY=' + $vault)
    ('POROS_LOCAL_MODEL_BASES=' + $ModelBase)
    'POROS_RUNTIME=dsh'
    'POROS_PERSONAL_MODEL_ONLY=1'
    'POROS_DSH_MODEL_STUB=0'
    ('POROS_DSH_IMAGE=' + $runtimeImage)
    ('POROS_COMPILER_IMAGE=' + $compilerImage)
    ('POROS_WORKSPACE_ROOT=' + (Join-Path $stateDir 'workspaces'))
    ('POROS_RELEASE_ROOT=' + (Join-Path $stateDir 'releases'))
  ), [Text.UTF8Encoding]::new($false))
}

  # These are per-process settings. An unrelated shell DATABASE_URL must not
  # override this deployment's persisted environment through Node's env-file precedence.
  $content = [IO.File]::ReadAllLines($settings, [Text.Encoding]::UTF8)
  foreach ($entry in @(('POROS_DSH_IMAGE=' + $runtimeImage), ('POROS_COMPILER_IMAGE=' + $compilerImage))) {
    $key = $entry.Split('=')[0]
    if (-not @($content | Where-Object { $_.StartsWith($key + '=') }).Count) {
      [IO.File]::AppendAllLines($settings, [string[]]@($entry), [Text.UTF8Encoding]::new($false))
    }
  }
  if ($ModelBase) {
    $content = [IO.File]::ReadAllLines($settings, [Text.Encoding]::UTF8)
    $current = @($content | Where-Object { $_.StartsWith('POROS_LOCAL_MODEL_BASES=') })
    $bases = @($ModelBase)
    if ($current.Count) { $bases += $current[0].Substring('POROS_LOCAL_MODEL_BASES='.Length).Split(',') }
    $content = @($content | Where-Object { -not $_.StartsWith('POROS_LOCAL_MODEL_BASES=') }) + ('POROS_LOCAL_MODEL_BASES=' + (($bases | Where-Object { $_ } | Select-Object -Unique) -join ','))
    [IO.File]::WriteAllLines($settings, [string[]]$content, [Text.UTF8Encoding]::new($false))
  }
  foreach ($line in [IO.File]::ReadAllLines($settings, [Text.Encoding]::UTF8)) {
    if ($line -match '^([A-Z][A-Z0-9_]*)=(.*)$') { [Environment]::SetEnvironmentVariable($matches[1], $matches[2], 'Process') }
  }
  $runtimeImage = $env:POROS_DSH_IMAGE
  $compilerImage = $env:POROS_COMPILER_IMAGE
  $appPort = [int]$env:PORT
  $restartPid = $null
  if (Test-Path -LiteralPath $pidPath) {
    $savedPid = (Get-Content -LiteralPath $pidPath -Raw).Trim()
    if ($savedPid -match '^\d+$') {
      $candidate = Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId=' + $savedPid)
      if ($candidate.CommandLine -and $candidate.CommandLine.Contains($settings) -and $candidate.CommandLine.Contains('scripts/start-production.mjs')) {
        if (-not $RestartApp) {
          if (Test-ApplicationReady ([int]$savedPid)) {
            Write-Ready ([int]$savedPid) $true
            return
          }
        }
        $restartPid = [int]$savedPid
      }
    }
  }
  $dockerOs = Docker-Os
  if ($dockerOs -and $dockerOs -ne 'linux') { throw 'Poros requires a Linux Engine; the current Docker context runs Windows containers' }
  if (-not $dockerOs) {
    Write-Host 'Starting Docker Desktop in the background...'
    docker desktop start --detach
    Assert-NativeSuccess 'start Docker Desktop'
    for ($i = 0; $i -lt 60 -and -not (Docker-Os); $i++) { Start-Sleep -Seconds 1 }
    if ((Docker-Os) -ne 'linux') { throw 'Docker Linux Engine did not become ready' }
  }
  if (-not $Prebuilt) {
  $npm = $env:npm_execpath
  if (-not $npm -or -not (Test-Path -LiteralPath $npm)) { $npm = Join-Path (Split-Path -Parent (Get-Command npm -ErrorAction Stop).Source) 'node_modules/npm/bin/npm-cli.js' }
  if (-not (Test-Path -LiteralPath 'node_modules/typescript/bin/tsc')) {
    & $nodeExecutable $npm ci | Out-Host
    Assert-NativeSuccess 'install locked dependencies'
  }
  $buildStamp = Source-Hash @('src', 'web', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.web.json', 'vite.config.ts', 'scripts/copy-public.mjs', 'scripts/build-runtime.mjs')
  $buildRecord = Join-Path $stateDir 'application-build.txt'
  if (-not (Test-Path -LiteralPath 'dist/src/server/index.js') -or -not (Test-Path -LiteralPath $buildRecord) -or ([IO.File]::ReadAllText($buildRecord).Trim() -ne $buildStamp)) {
    Write-Host 'Building the server and real IDE interface...'
    & $nodeExecutable $npm run build | Out-Host
    Assert-NativeSuccess 'build application'
    [IO.File]::WriteAllText($buildRecord, $buildStamp)
  }
  } elseif (-not (Test-Path -LiteralPath 'dist/src/server/app.js') -or -not (Test-Path -LiteralPath '.compiler-build/compile.cjs')) { throw 'The installed IDE is missing its prebuilt server or compiler' }
  $runtimeStamp = Source-Hash @('deploy/Dockerfile.dsh', 'deploy/Dockerfile.runtime', 'scripts/poros-dsh-bootstrap.mjs', 'scripts/poros-bridge.mjs', 'scripts/poros-tool-policy.mjs', 'scripts/poros-test-model.mjs')
  $runtimeRecord = Join-Path $stateDir 'runtime-build.txt'
  $image = Inspect-Image $runtimeImage
  if (-not $image -or $image.Config.Labels.'org.poros.bridge-protocol' -ne '3' -or -not (Test-Path -LiteralPath $runtimeRecord) -or ([IO.File]::ReadAllText($runtimeRecord).Trim() -ne ($runtimeStamp + ':' + $image.Id))) {
    Write-Host 'Preparing the current isolated DSH runtime...'
    if (Inspect-Image 'poros/dsh:0.2.2-rc.1-audit') {
      docker build -f deploy/Dockerfile.runtime --build-arg POROS_DSH_BASE_IMAGE=poros/dsh:0.2.2-rc.1-audit -t $runtimeImage .
    } else { docker build -f deploy/Dockerfile.dsh -t $runtimeImage . }
    Assert-NativeSuccess 'build current DSH image'
    $image = Inspect-Image $runtimeImage
    if ($image.Config.Labels.'org.poros.bridge-protocol' -ne '3') { throw 'Runtime bridge protocol verification failed' }
    [IO.File]::WriteAllText($runtimeRecord, $runtimeStamp + ':' + $image.Id)
  }
  if (-not $Prebuilt) {
    & $nodeExecutable scripts/build-compiler.mjs | Out-Host
    Assert-NativeSuccess 'prepare isolated compiler source'
  }
  $compilerStamp = (Source-Hash @('.compiler-build/compile.cjs', 'deploy/Dockerfile.compiler', 'deploy/compiler/package-lock.json')) + ':' + $image.Id
  $compilerRecord = Join-Path $stateDir 'compiler-build.txt'
  $compiler = Inspect-Image $compilerImage
  if (-not $compiler -or -not (Test-Path -LiteralPath $compilerRecord) -or ([IO.File]::ReadAllText($compilerRecord).Trim() -ne ($compilerStamp + ':' + $compiler.Id))) {
    Write-Host 'Preparing the isolated TypeScript compiler...'
    docker build -f deploy/Dockerfile.compiler --build-arg ('DSH_IMAGE=' + $runtimeImage) -t $compilerImage .
    Assert-NativeSuccess 'build isolated compiler'
    $compiler = Inspect-Image $compilerImage
    [IO.File]::WriteAllText($compilerRecord, $compilerStamp + ':' + $compiler.Id)
  }
  docker compose -p $project --env-file $settings -f deploy/docker-compose.yml up -d --wait db s3
  Assert-NativeSuccess 'start dedicated Postgres and SeaweedFS'
  & $nodeExecutable ('--env-file=' + $settings) 'scripts/wait-infra.mjs' | Out-Host
  Assert-NativeSuccess 'S3 private readiness'
  & $nodeExecutable ('--env-file=' + $settings) 'node_modules/prisma/build/index.js' migrate deploy | Out-Host
  Assert-NativeSuccess 'apply database migrations'
  if (-not (Test-Path -LiteralPath $loginFile)) {
    $newPassword = New-PorosSecret 24
    $newPassword | & $nodeExecutable ('--env-file=' + $settings) 'scripts/provision-member.mjs' --organization poros --name 'Poros' --email owner@poros.local --role ADMIN | Out-Host
    Assert-NativeSuccess 'create initial administrator'
    [IO.File]::WriteAllLines($loginFile, [string[]]@('Organization: poros', 'Email: owner@poros.local', ('Password: ' + $newPassword)), [Text.UTF8Encoding]::new($false))
  }
  if ($PrepareOnly) {
    [pscustomobject]@{ Prepared = $true; URL = 'http://127.0.0.1:' + $appPort; SettingsFile = $settings; OwnerSignIn = $loginFile; Reused = $false } | ConvertTo-Json -Compress
    return
  }
  # Prepare and validate everything before stopping the existing owned service.
  # Re-check ownership after the potentially long build, in case a PID was reused.
  if ($null -ne $restartPid) {
    $current = Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId=' + $restartPid)
    if ($current -and $current.CommandLine -and $current.CommandLine.Contains($settings) -and $current.CommandLine.Contains('scripts/start-production.mjs')) {
      Stop-Process -Id $restartPid -ErrorAction Stop
    } elseif ($current) { throw 'The saved process identity changed; no process was stopped' }
  }
  $quote = [char]34
  $parameters = @{
    FilePath = $nodeExecutable
    ArgumentList = $quote + '--env-file=' + $settings + $quote + ' scripts/start-production.mjs'
    WorkingDirectory = $root
    WindowStyle = 'Hidden'
    PassThru = $true
    RedirectStandardOutput = (Join-Path $stateDir 'application.log')
    RedirectStandardError = (Join-Path $stateDir 'application-error.log')
  }
  $process = Start-Process @parameters
  Set-Content -LiteralPath $pidPath -Value $process.Id
  $health = $false
  for ($i = 0; $i -lt 40; $i++) {
    $process.Refresh()
    if ($process.HasExited) { throw ('Poros failed to start. See ' + (Join-Path $stateDir 'application-error.log')) }
    if (Test-ApplicationReady $process.Id) { $health = $true; break }
    Start-Sleep -Milliseconds 300
  }
  if (-not $health) { throw 'Poros did not become ready with its own listening process' }
  Write-Ready $process.Id
} finally {
  Pop-Location
  $startupLock.Dispose()
}
