#!/usr/bin/env bash
# Compila o núcleo para Windows, Raspberry Pi 64 bits e Linux x64 com o Zig (https://ziglang.org/download).
# uso: ZIG=/caminho/do/zig bash compilar.sh
set -euo pipefail
cd "$(dirname "$0")"
ZIG=${ZIG:-zig}
SRC="src/z80.c src/vdp.c src/psg.c src/sms.c src/libretro.c"
FLAGS="-std=c11 -O2 -Wall -Wextra -shared -fvisibility=hidden -s"
build() { mkdir -p "dist/$2"; "$ZIG" cc -target "$1" $FLAGS $SRC -o "dist/$2/smsbios_libretro.$3" -lm; cp smsbios_libretro.info "dist/$2/"; echo "ok: dist/$2"; }
build x86_64-windows-gnu windows-x64 dll
build aarch64-linux-gnu.2.28 linux-arm64 so
build x86_64-linux-gnu.2.28 linux-x64 so
rm -f dist/*/*.pdb dist/*/*.lib
