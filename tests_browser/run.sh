#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
export R="${WON_BROWSER_RUNTIME:-$PWD/tests_browser/.runtime}"
export HOME="$R/home" TMPDIR="$R/tmp" XDG_CACHE_HOME="$R/cache" PLAYWRIGHT_BROWSERS_PATH="$R/browsers" PYTHONDONTWRITEBYTECODE=1 PIP_DISABLE_PIP_VERSION_CHECK=1
export PATH="$R/venv/bin:$PATH" LD_LIBRARY_PATH="$R/lib/usr/lib/x86_64-linux-gnu"
node_path=$(python -c 'from pathlib import Path; import playwright; print(Path(playwright.__file__).parent / "driver" / "node")')
"$node_path" --test tests_browser/logic.test.cjs
exec python tests_browser/audit.py "$@"
