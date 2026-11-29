#!/usr/bin/env sh
#MISE description = "Compile report/main.pdf via latexmk -pdflua"
#MISE depends     = [ "report:data", "report:setup-tex", "report:setup-venv" ]
#MISE tools       = { "tinytex" = "2026.04", "perl" = "5.42.2" }
set -e
PATH="${PWD}/report/.venv/bin:${PATH}"
export PATH
cd report
latexmk -pdflua -quiet -interaction=nonstopmode -shell-escape main.tex