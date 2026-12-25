#!/usr/bin/env bash
# Local test runtime for a Linux x86-64 capture host.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
R="$PWD/tests_browser/.runtime"
mkdir -p "$R"/{home,tmp,lib}
export HOME="$R/home" TMPDIR="$R/tmp" XDG_CACHE_HOME="$R/cache" PLAYWRIGHT_BROWSERS_PATH="$R/browsers"
export PIP_DISABLE_PIP_VERSION_CHECK=1
if [[ ! -x "$R/venv/bin/python" ]]; then python3 -m venv "$R/venv"; fi
"$R/venv/bin/python" -m pip install --no-cache-dir playwright==1.66.1 aiohttp==3.14.5 pillow==13.0.0
"$R/venv/bin/python" -m playwright install chromium --only-shell
shell=$(find "$R/browsers" -type f -name chrome-headless-shell -print -quit)
export LD_LIBRARY_PATH="$R/lib/usr/lib/x86_64-linux-gnu"
missing=$(ldd "$shell" | grep 'not found' || true)
if [[ -n "$missing" ]]; then
  # Extract Ubuntu libraries in the private runtime. No system package changes.
  work=$(mktemp -d)
  trap 'rm -f -- "$work"/*.deb; rmdir "$work"' EXIT
  cd "$work"
  apt-get download libatk1.0-0t64 libatk-bridge2.0-0t64 libatspi2.0-0t64 libxcomposite1 libxdamage1 libxres1
  for package in *.deb; do dpkg-deb -x "$package" "$R/lib"; done
fi
"$shell" --version
