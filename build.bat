@echo off
cd /d "%~dp0"
echo [1/2] Cleaning the previous build...
if exist build rmdir /s /q build
if exist dist rmdir /s /q dist
echo [2/2] PyInstaller running...
python -m PyInstaller --noconfirm --clean installer\potion.spec
if errorlevel 1 (
  echo.
  echo BUILD FAILED.
  exit /b 1
)
echo.
echo Ready: dist\Potion.exe
