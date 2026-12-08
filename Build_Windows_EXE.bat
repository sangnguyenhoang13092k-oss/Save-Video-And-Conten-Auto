@echo off
title VideoStudio & Conten - Dong goi bo cai dat Windows (.exe)
cd /d "%~dp0"
echo ========================================================================
echo   VideoStudio ^& Conten - Tu dong tai cong cu va dong goi file .EXE
echo ========================================================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\build-windows-exe.ps1"
if %ERRORLEVEL% NEQ 0 (
  echo.
  echo [LOI] Qua trinh dong goi gap su co. Vui long kiem tra thong bao o tren.
  pause
  exit /b 1
)
echo.
echo [HOAN TAT] Da tao file cai dat .exe trong thu muc release\ !
pause
