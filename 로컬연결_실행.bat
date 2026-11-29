@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
title Second Brain OS - Local Bridge
set "PS_SCRIPT=%~dp0local-bridge\local-bridge.ps1"
if not exist "%PS_SCRIPT%" set "PS_SCRIPT=%~dp0local-bridge.ps1"
if not exist "%PS_SCRIPT%" (
  echo [ERROR] local-bridge.ps1 not found: %PS_SCRIPT%
  pause
  exit /b 1
)
powershell.exe -STA -NoProfile -ExecutionPolicy Bypass -File "%PS_SCRIPT%" -OpenBrowser
if errorlevel 1 (
  echo.
  echo [ERROR] Local Bridge exited with error code %errorlevel%.
  pause
)
