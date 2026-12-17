#!/usr/bin/env bash
# Produces dist/Potion.app on macOS and dist/Potion on Linux.
set -euo pipefail
cd "$(dirname "$0")"
echo "[1/2] Cleaning the previous build..."
rm -rf build dist
echo "[2/2] Running PyInstaller..."
python3 -m PyInstaller --noconfirm --clean paketleme/potion.spec
echo
if [ -d dist/Potion.app ]; then echo "Ready: dist/Potion.app"; else echo "Ready: dist/Potion"; fi
