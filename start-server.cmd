@echo off
setlocal
cd /d "%~dp0"

echo Starting Sanctuary Catalogue...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$node = Join-Path $env:ProgramFiles 'nodejs\node.exe'; if (-not (Test-Path $node)) { $node = (Get-Command node.exe).Source }; Start-Process -FilePath $node -ArgumentList '--use-system-ca','server.js' -WorkingDirectory '%~dp0' -WindowStyle Hidden; Start-Sleep -Seconds 2"
start "" http://127.0.0.1:4317
echo The application is available at http://127.0.0.1:4317
endlocal
