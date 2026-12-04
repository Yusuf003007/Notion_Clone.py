@echo off
cd /d "%~dp0"
echo [1/2] Onceki derleme temizleniyor...
if exist build rmdir /s /q build
if exist dist rmdir /s /q dist
echo [2/2] PyInstaller calisiyor...
python -m PyInstaller --noconfirm --clean paketleme\potion.spec
if errorlevel 1 (
  echo.
  echo DERLEME BASARISIZ.
  exit /b 1
)
echo.
echo Hazir: dist\Potion.exe
