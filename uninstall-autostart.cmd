@echo off
rem Remove the logon task. The ticker then starts only when you run start-ticker.cmd.
schtasks /Delete /TN "Ticker server" /F
echo.
pause
