@echo off
title Clone Studio Pro - Cau noi Local Preview v2.7
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bridge.ps1"
echo.
echo Cau noi da dung. Nhan phim bat ky de dong cua so nay.
pause >nul
