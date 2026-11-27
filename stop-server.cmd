@echo off
setlocal

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$serverIds = netstat -ano -p tcp | ForEach-Object { $fields = ($_ -split '\s+') | Where-Object { $_ }; if ($fields.Count -ge 5 -and $fields[1] -eq '127.0.0.1:4317') { [int]$fields[-1] } } | Sort-Object -Unique; if ($serverIds) { $serverIds | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }; Write-Output 'Sanctuary Catalogue server stopped.' } else { Write-Output 'No Sanctuary Catalogue server was listening on port 4317.' }"
endlocal
