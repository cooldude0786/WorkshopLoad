@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0workshop.ps1" %*
exit /b %ERRORLEVEL%
