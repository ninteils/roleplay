@echo off
rem Builds dist\Roleplay and the zip for itch.io (see tools\build.ps1)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\build.ps1"
echo.
pause
