@echo off
rem Stop the ticker server. Find it by the port it listens on.
rem It checks the port in config.json, then 8789 and 5678.
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'SilentlyContinue'; $folder = Split-Path -Parent '%~f0'; $ports = @(); $cfg = Join-Path $folder 'config.json'; if (Test-Path $cfg) { $cfgPort = (Get-Content $cfg -Raw | ConvertFrom-Json).port; if ($cfgPort) { $ports += [int]$cfgPort } }; $ports += 8789, 5678; $stopped = $false; $ports | Select-Object -Unique | ForEach-Object { $port = $_; Get-NetTCPConnection -LocalPort $port -State Listen | ForEach-Object { $proc = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $_.OwningProcess); if ($proc.Name -ieq 'node.exe' -and $proc.CommandLine -match 'server\.js') { $pidToStop = $_.OwningProcess; Stop-Process -Id $pidToStop -Force; Write-Host ('Stopped the ticker server on port ' + $port + '. PID ' + $pidToStop + '.'); $script:stopped = $true } } }; if (-not $stopped) { Write-Host ('No ticker server is listening on port ' + ($ports -join ', ') + '.') }"
echo.
pause
