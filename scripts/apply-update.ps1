param(
  [Parameter(Mandatory = $true)][string]$AppRoot,
  [Parameter(Mandatory = $true)][string]$ArchivePath,
  [Parameter(Mandatory = $true)][int]$Port
)

$ErrorActionPreference = 'Stop'
$AppRoot = [System.IO.Path]::GetFullPath($AppRoot)
$WorkRoot = Join-Path $env:TEMP ('sanctuary-catalogue-install-' + [guid]::NewGuid().ToString('N'))
$ExtractRoot = Join-Path $WorkRoot 'package'
$BackupRoot = Join-Path $WorkRoot 'backup'
$LogPath = Join-Path $env:TEMP 'sanctuary-catalogue-update.log'
$AllowedDirectories = @('public', 'scripts')
$AllowedFiles = @('server.js', 'package.json', 'package-lock.json', 'start-server.cmd', 'stop-server.cmd', 'README.md', '.env.example')
$ListenerWasClosed = $false
$UpdateSucceeded = $false

function Write-UpdateLog([string]$Message) {
  try { Add-Content -LiteralPath $LogPath -Value ("{0:u} {1}" -f (Get-Date), $Message) } catch {}
}

function Start-Application {
  $nodeCommand = Get-Command node.exe -ErrorAction Stop
  Start-Process -FilePath $nodeCommand.Source -ArgumentList @('--use-system-ca', 'server.js') -WorkingDirectory $AppRoot -WindowStyle Hidden -PassThru
}

Write-UpdateLog ("Updater started for $AppRoot")
try {
  New-Item -ItemType Directory -Path $WorkRoot -Force | Out-Null
  New-Item -ItemType Directory -Path $ExtractRoot -Force | Out-Null
  New-Item -ItemType Directory -Path $BackupRoot -Force | Out-Null
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [System.IO.Compression.ZipFile]::OpenRead($ArchivePath)
  try {
    foreach ($entry in $zip.Entries) {
      $entryName = $entry.FullName.Replace('\', '/')
      if ($entryName.StartsWith('/') -or $entryName -match '(^|/)\.\.(/|$)' -or $entryName -match '^[A-Za-z]:') {
        throw 'The update package contains an unsafe file path.'
      }
      $firstPart = ($entryName.TrimEnd('/') -split '/')[0]
      if ($AllowedDirectories -notcontains $firstPart -and $AllowedFiles -notcontains $firstPart) {
        throw "The update package contains an unexpected item: $firstPart"
      }
    }
  }
  finally {
    $zip.Dispose()
  }

  Expand-Archive -LiteralPath $ArchivePath -DestinationPath $ExtractRoot -Force
  Write-UpdateLog 'Update package extracted.'
  foreach ($required in @('server.js', 'package.json', 'public/index.html', 'scripts/apply-update.ps1')) {
    if (-not (Test-Path -LiteralPath (Join-Path $ExtractRoot $required) -PathType Leaf)) {
      throw "The update package is missing a required file: $required"
    }
  }

  $listenerDeadline = (Get-Date).AddSeconds(60)
  while ((Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) -and (Get-Date) -lt $listenerDeadline) {
    Start-Sleep -Milliseconds 300
  }
  if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) {
    throw 'The running application did not release its port in time.'
  }
  $ListenerWasClosed = $true
  Write-UpdateLog 'The old application listener has closed.'

  $namesToCopy = @($AllowedDirectories + $AllowedFiles)
  foreach ($name in $namesToCopy) {
    $source = Join-Path $ExtractRoot $name
    $target = Join-Path $AppRoot $name
    if (Test-Path -LiteralPath $target) {
      Copy-Item -LiteralPath $target -Destination $BackupRoot -Recurse -Force
    }
    if (Test-Path -LiteralPath $source -PathType Container) {
      New-Item -ItemType Directory -Path $target -Force | Out-Null
    }
  }

  $newAppProcess = $null
  try {
    Get-ChildItem -LiteralPath $ExtractRoot -Recurse -File | ForEach-Object {
      $relativePath = $_.FullName.Substring($ExtractRoot.Length).TrimStart('\', '/')
      $destination = Join-Path $AppRoot $relativePath
      $destinationFolder = Split-Path -Parent $destination
      New-Item -ItemType Directory -Path $destinationFolder -Force | Out-Null
      Copy-Item -LiteralPath $_.FullName -Destination $destination -Force
    }
    Write-UpdateLog 'Application files copied; starting the updated server.'
    $newAppProcess = Start-Application
    $healthDeadline = (Get-Date).AddSeconds(45)
    $isHealthy = $false
    while (-not $isHealthy -and (Get-Date) -lt $healthDeadline) {
      try {
        $health = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/" -TimeoutSec 4 -UseBasicParsing
        $isHealthy = $health.StatusCode -eq 200
      }
      catch {
        Start-Sleep -Seconds 1
      }
    }
    if (-not $isHealthy) { throw 'The updated application did not become ready.' }
    $UpdateSucceeded = $true
    Write-UpdateLog 'The update was installed and the application restarted.'
  }
  catch {
    Write-UpdateLog ("Update failed; restoring the previous application. " + $_.Exception.Message)
    if ($newAppProcess -and -not $newAppProcess.HasExited) {
      Stop-Process -Id $newAppProcess.Id -Force -ErrorAction SilentlyContinue
    }
    foreach ($name in $namesToCopy) {
      $backup = Join-Path $BackupRoot $name
      $target = Join-Path $AppRoot $name
      if (Test-Path -LiteralPath $backup) {
        if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
        Copy-Item -LiteralPath $backup -Destination $AppRoot -Recurse -Force
      }
    }
    throw
  }
}
catch {
  Write-UpdateLog ("Update could not be completed. " + $_.Exception.Message)
}
finally {
  Remove-Item -LiteralPath $WorkRoot -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Split-Path -Parent $ArchivePath) -Recurse -Force -ErrorAction SilentlyContinue
}

if ($UpdateSucceeded) { exit 0 }
if ($ListenerWasClosed) {
  Write-UpdateLog 'The previous application files were restored; the existing server will resume listening.'
}
exit 1
