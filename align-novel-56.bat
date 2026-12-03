@echo off
cd /d "%~dp0"
python scripts\pipeline\download_alignment_model.py
if errorlevel 1 goto failed
python scripts\pipeline\import-novel-56.py
if errorlevel 1 goto failed
python scripts\pipeline\precision_alignment.py --workers 2 --threads 4
if errorlevel 1 goto failed
python scripts\pipeline\refine_novel_boundaries.py
if errorlevel 1 goto failed
python scripts\pipeline\recheck-novel-boundaries.py
if errorlevel 1 goto failed
python scripts\pipeline\check-precision-samples.py
if errorlevel 1 goto failed
python scripts\pipeline\verify-novel-56.py
if errorlevel 1 goto failed
echo Books 5 and 6 passed the data release checks.
pause
exit /b 0
:failed
echo Processing stopped. Review the error above before publishing.
pause
exit /b 1
