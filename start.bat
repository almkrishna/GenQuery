@echo off
rem Starts GenQuery on Windows. Double-click this file.
setlocal
cd /d "%~dp0"
title GenQuery

rem ---- find Python 3.11 or newer ------------------------------------------------
set "PY=python"
%PY% -c "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)" >nul 2>nul
if errorlevel 1 (
  set "PY=py -3"
  py -3 -c "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)" >nul 2>nul
  if errorlevel 1 (
    echo Python 3.11 or newer was not found.
    echo Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH"
    echo during setup, then run this file again.
    pause
    exit /b 1
  )
)

rem ---- first run: create a private environment for the app's packages ------------
if not exist ".venv\Scripts\python.exe" (
  echo Setting up GenQuery for the first time. This takes a few minutes.
  %PY% -m venv .venv
  if errorlevel 1 goto failed
)

rem ---- install packages when the list is new or has changed ----------------------
fc /b "backend\requirements.txt" ".venv\requirements.installed" >nul 2>nul
if errorlevel 1 (
  echo Installing packages...
  ".venv\Scripts\python.exe" -m pip install --quiet --disable-pip-version-check -r "backend\requirements.txt"
  if errorlevel 1 goto failed
  copy /y "backend\requirements.txt" ".venv\requirements.installed" >nul
)

rem ---- first run: create the file that holds the AI key --------------------------
if not exist ".env" (
  copy /y ".env.example" ".env" >nul
  echo.
  echo A file named .env was created in this folder. Open it with Notepad and paste your
  echo Gemini API key after GEMINI_API_KEY= to enable answers, then start GenQuery again.
  echo Free keys: https://aistudio.google.com/apikey
  echo.
)

".venv\Scripts\python.exe" run.py %*
if errorlevel 1 goto failed
exit /b 0

:failed
echo.
echo GenQuery could not start. The messages above say what went wrong.
pause
exit /b 1
