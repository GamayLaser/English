@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Aligning novel chapters with faster-whisper word timestamps...
echo (Already aligned chapters are skipped automatically. Use --force via command line to redo.)
echo.
py scripts\pipeline\align-novel-audio.py --all --workers 2 --threads 6 --model tiny.en
echo.
echo Verifying alignment quality...
py scripts\pipeline\verify-novel-alignment.py
echo.
pause
