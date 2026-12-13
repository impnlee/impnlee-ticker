@echo off
rem Check that the logon task still starts a file that exists, for example after the folder moved.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-autostart.ps1" -Check
echo.
pause
