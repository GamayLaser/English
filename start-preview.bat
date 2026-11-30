@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Starting Cadence dev server at http://localhost:5174/ ...
call ".\node_modules\.bin\vite.cmd" --port 5174
pause
