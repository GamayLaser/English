@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Aligning remaining podcast episodes with faster-whisper...
echo (Already aligned episodes will be skipped automatically.)
echo.
python -u "scripts\pipeline\align-podcasts.py" --all --workers 2 --threads 6
echo.
if %errorlevel% equ 0 (
  echo All podcast episodes aligned successfully!
) else (
  echo Alignment stopped with exit code %errorlevel%. You can re-run this script anytime to resume.
)
pause
