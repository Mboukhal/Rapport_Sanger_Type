#!/usr/bin/env bash
# Prépare un dossier distribuable pour Windows : l'exécutable et le
# WebView2Loader.dll (obligatoire pour les builds windows-gnu de Tauri).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="${1:-x86_64-pc-windows-msvc}"
RELEASE="$ROOT/src-tauri/target/$TARGET/release"
OUT="$ROOT/dist/rapport-sanger-windows-x64"

if [ ! -f "$RELEASE/rapport-sanger.exe" ]; then
    echo "Executable Windows introuvable : $RELEASE/rapport-sanger.exe" >&2
    exit 1
fi

rm -rf "$OUT"
mkdir -p "$OUT"
cp "$RELEASE/rapport-sanger.exe" "$OUT/"
# La cible MSVC lie WebView2 statiquement ; la cible GNU a besoin du DLL.
if [ -f "$RELEASE/WebView2Loader.dll" ]; then
    cp "$RELEASE/WebView2Loader.dll" "$OUT/"
fi

python3 - "$OUT" <<'PY'
import os, sys, zipfile
folder = sys.argv[1]
archive = folder + ".zip"
with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as zf:
    for name in sorted(os.listdir(folder)):
        zf.write(os.path.join(folder, name), name)
print(archive)
PY
