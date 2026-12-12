@echo off
chcp 65001 >nul
cd /d "%~dp0.."
echo.
echo Cadence Windows 桌面版启动器
echo ============================
echo 优先使用已打包的 Electron 程序；若未打包，则启动本地 Node 服务并用默认浏览器打开。
echo.

if exist "desktop-dist\win-unpacked\Cadence.exe" (
  start "" "desktop-dist\win-unpacked\Cadence.exe"
  goto :eof
)

if exist "desktop-dist\Cadence-*-win-x64.zip" (
  echo 请先解压 desktop-dist 下的 Cadence-*-win-x64.zip，再运行其中的 Cadence.exe
  pause
  goto :eof
)

where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 node。请先安装 Node.js 20+，或使用已打包的 Cadence.exe。
  pause
  goto :eof
)

if not exist "dist\server.js" (
  echo 缺少 dist\server.js，请先在项目根目录执行 npm run build
  pause
  goto :eof
)

set PORT=17831
set AUTH_REQUIRED=false
set SERVE_STATIC=1
set STATIC_ROOT=%cd%\dist\client
set DEEPSEEK_API_KEY=
echo 正在启动服务 http://127.0.0.1:%PORT%/ ...
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:%PORT%/"
node dist\server.js
pause
