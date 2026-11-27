param([Parameter(Mandatory = $true)][string]$OutputPath)

$ErrorActionPreference = 'Stop'
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$OutputPath = [System.IO.Path]::GetFullPath($OutputPath)
$StageRoot = Join-Path $env:RUNNER_TEMP ('sanctuary-catalogue-release-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $StageRoot -Force | Out-Null

try {
  foreach ($file in @('server.js', 'package.json', 'package-lock.json', 'start-server.cmd', 'stop-server.cmd', 'README.md', '.env.example')) {
    Copy-Item -LiteralPath (Join-Path $ProjectRoot $file) -Destination $StageRoot
  }
  foreach ($directory in @('public', 'scripts', 'node_modules')) {
    Copy-Item -LiteralPath (Join-Path $ProjectRoot $directory) -Destination $StageRoot -Recurse
  }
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
