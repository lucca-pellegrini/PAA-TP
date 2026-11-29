#!/usr/bin/env sh
#MISE description = "Install OpenTUI JavaScript dependencies in tui/ via Bun"
#MISE tools       = { "bun" = "1.4.4" }
#MISE sources     = [ "tui/package.json", "tui/bun.lock" ]
#MISE outputs     = [ "tui/node_modules/@opentui/core/package.json" ]
#MISE hide        = true
set -e
cd tui
bun install