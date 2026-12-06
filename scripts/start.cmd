@echo off
rem Starts Project Illusion on Windows.
cd /d "%~dp0.."
where node >nul 2>nul
if errorlevel 1 (
  echo Project Illusion: Node 22 or newer is needed. See https://nodejs.org/
  exit /b 1
)
node scripts\start.mjs %*
