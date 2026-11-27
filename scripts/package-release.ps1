param([Parameter(Mandatory = $true)][string]$OutputPath)

$ErrorActionPreference = 'Stop'
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$OutputPath = [System.IO.Path]::GetFullPath($OutputPath)
$TemporaryRoot = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$StageRoot = Join-Path $TemporaryRoot ('sanctuary-catalogue-release-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $StageRoot -Force | Out-Null

try {
  foreach ($file in @('server.js', 'package.json', 'package-lock.json', 'start-server.cmd', 'stop-server.cmd', 'README.md', '.env.example')) {
    Copy-Item -LiteralPath (Join-Path $ProjectRoot $file) -Destination $StageRoot
  }
  $publicSource = Join-Path $ProjectRoot 'public'
  $publicTarget = Join-Path $StageRoot 'public'
  New-Item -ItemType Directory -Path $publicTarget -Force | Out-Null
  Get-ChildItem -LiteralPath $publicSource -Force | Where-Object { $_.Name -ne 'vendor' } | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination $publicTarget -Recurse -Force
  }
  Copy-Item -LiteralPath (Join-Path $ProjectRoot 'scripts') -Destination $StageRoot -Recurse -Force
  $iconSource = Join-Path $ProjectRoot 'node_modules/@tabler/icons-webfont/dist'
  $iconTarget = Join-Path $StageRoot 'public/vendor/tabler-icons'
  New-Item -ItemType Directory -Path $iconTarget -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $iconSource 'tabler-icons.min.css') -Destination $iconTarget
  Copy-Item -LiteralPath (Join-Path $iconSource 'fonts') -Destination $iconTarget -Recurse
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  if (Test-Path -LiteralPath $OutputPath) { Remove-Item -LiteralPath $OutputPath -Force }
  [System.IO.Compression.ZipFile]::CreateFromDirectory(
    $StageRoot,
    $OutputPath,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $false
  )
}
finally {
  Remove-Item -LiteralPath $StageRoot -Recurse -Force -ErrorAction SilentlyContinue
}
