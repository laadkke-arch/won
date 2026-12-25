#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p run
chmod 700 run
export TMPDIR="$PWD/run" PIP_DISABLE_PIP_VERSION_CHECK=1 PYTHONDONTWRITEBYTECODE=1
[[ -x .venv/bin/python ]] || python3 -m venv .venv
.venv/bin/python -m pip install --no-cache-dir -r requirements.txt
