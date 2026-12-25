#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
R="${WON_BROWSER_RUNTIME:-$PWD/tests_browser/.runtime}"
export HOME="$R/home" TMPDIR="$R/tmp" XDG_CACHE_HOME="$R/cache" PLAYWRIGHT_BROWSERS_PATH="$R/browsers"
export LD_LIBRARY_PATH="$R/lib/usr/lib/x86_64-linux-gnu" PYTHONDONTWRITEBYTECODE=1 OPENBLAS_NUM_THREADS=1
# Use the browser fixture's Playwright installation with the backend interpreter.
export PLAYWRIGHT_PACKAGES="$("$R/venv/bin/python" -c 'import site; print(site.getsitepackages()[0])')"
exec "${WON_PYTHON:-.venv/bin/python}" -B -m server.tests.browser_extras
