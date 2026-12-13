@echo off
rem Install the ticker server to start at logon, with no window.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-autostart.ps1"
echo.
pause
