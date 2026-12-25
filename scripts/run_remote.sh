#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
export PYTHONDONTWRITEBYTECODE=1 OPENCV_LOG_LEVEL=SILENT OPENBLAS_NUM_THREADS=1
exec .venv/bin/python -B -m server start --tunnel "$@"
