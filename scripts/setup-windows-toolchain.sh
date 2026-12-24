#!/usr/bin/env bash
# Toolchain Windows sans root ni Docker, à la manière de write-fasta-5000 :
#   - rustup (utilisateur) + cible x86_64-pc-windows-msvc
#   - cargo-xwin (runtime MSVC + SDK Windows téléchargés à la demande)
#   - llvm-mingw (lld-link, llvm-rc, llvm-lib) dans .toolchain/
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TOOLCHAIN="$ROOT/.toolchain/llvm-mingw"
LLVM_MINGW_URL="${LLVM_MINGW_URL:-https://github.com/mstorsjo/llvm-mingw/releases/download/20261020/llvm-mingw-20261020-ucrt-ubuntu-22.04-x86_64.tar.xz}"
CARGO_BIN="$HOME/.cargo/bin"

if [ ! -x "$CARGO_BIN/rustup" ] && ! command -v rustup >/dev/null 2>&1; then
    echo "==> Installation de rustup (utilisateur)"
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
        | sh -s -- -y --profile minimal --no-modify-path
fi

"$CARGO_BIN/rustup" target add x86_64-pc-windows-msvc >/dev/null
echo "==> Cible Rust x86_64-pc-windows-msvc disponible"

if [ ! -x "$CARGO_BIN/cargo-xwin" ]; then
    echo "==> Installation de cargo-xwin"
    "$CARGO_BIN/cargo" install cargo-xwin --locked
fi

if [ ! -x "$TOOLCHAIN/bin/x86_64-w64-mingw32-clang" ]; then
    echo "==> Téléchargement de llvm-mingw (lld-link, llvm-rc, llvm-lib)"
    mkdir -p "$ROOT/.toolchain"
    tmp="$(mktemp -d)"
    curl -fL --retry 3 -o "$tmp/toolchain.tar.xz" "$LLVM_MINGW_URL"
    tar -xJf "$tmp/toolchain.tar.xz" -C "$ROOT/.toolchain"
    extracted="$(find "$ROOT/.toolchain" -maxdepth 1 -type d -name 'llvm-mingw-*' | head -1)"
    rm -rf "$TOOLCHAIN"
    mv "$extracted" "$TOOLCHAIN"
    rm -rf "$tmp"
fi

echo "Toolchain prêt : $TOOLCHAIN"
