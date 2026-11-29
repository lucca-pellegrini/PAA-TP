#!/usr/bin/env sh
#MISE description = "Build build/libqs_tui.so via Zig"
#MISE depends     = [ "tui:install" ]
#MISE tools       = { "zig" = "0.17.1" }
#MISE hide        = true
set -e
mkdir -p build
(cd tui && zig build -Drelease)
cp -fv tui/zig-out/lib/libqs_tui.so build/libqs_tui.so