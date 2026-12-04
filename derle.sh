#!/usr/bin/env bash
# macOS'ta dist/Potion.app, Linux'ta dist/Potion uretir.
set -euo pipefail
cd "$(dirname "$0")"
echo "[1/2] Onceki derleme temizleniyor..."
rm -rf build dist
echo "[2/2] PyInstaller calisiyor..."
python3 -m PyInstaller --noconfirm --clean paketleme/potion.spec
echo
if [ -d dist/Potion.app ]; then echo "Hazir: dist/Potion.app"; else echo "Hazir: dist/Potion"; fi
