@echo off
rem FinalHarness one-click launcher for Windows.
rem Double-click this file, or run: start-finalharness.bat [dsh web options]
setlocal
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-finalharness.ps1" %*
exit /b %ERRORLEVEL%
