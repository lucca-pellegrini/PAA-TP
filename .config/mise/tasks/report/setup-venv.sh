#!/usr/bin/env bash
#MISE description = "Set up Python virtual environment in report/.venv and install requirements via uv"
#MISE tools       = { "conda:bash" = "5.3.0", "uv" = "0.11.6" }
#MISE hide        = true
set -euo pipefail

if [ ! -x report/.venv/bin/python ]; then
	uv venv --clear --python 3.14.3 report/.venv
fi

uv pip install -r report/requirements.txt --python report/.venv