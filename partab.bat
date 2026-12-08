@echo off
title Partab - LAN File Transfer
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 22+ is required. Download from https://nodejs.org/
  pause
  exit /b 1
)
node "%~dp0src\index.js" %*
pause
