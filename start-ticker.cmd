@echo off
rem Start the ticker with open network access.
rem Some tools set NODE_OPTIONS with a file that forces the server back to
rem 127.0.0.1. This line removes it for this window only.
set NODE_OPTIONS=
cd /d "%~dp0"
echo Ticker server starting. Keep this window open.
node server.js
echo.
echo The server stopped. Press a key to close this window.
pause >nul
