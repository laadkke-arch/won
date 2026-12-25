#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
[[ $(uname -sm) == "Linux x86_64" ]] || { echo 'Requires Linux x86-64' >&2; exit 1; }
mkdir -p bin
version=2026.12.2
sha=758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2
verify() { printf '%s  %s\n' "$sha" "$1" | sha256sum --check --status; }
if [[ ! -f bin/cloudflared ]] || ! verify bin/cloudflared; then
    tmp=$(mktemp bin/.download.XXXXXXXX)
    trap 'rm -f -- "$tmp"' EXIT
    curl -fsSL --proto '=https' --proto-redir '=https' --max-time 180 --retry 2 \
        "https://github.com/cloudflare/cloudflared/releases/download/$version/cloudflared-linux-amd64" -o "$tmp"
    verify "$tmp" || { echo 'Binary verification failed' >&2; exit 1; }
    mv -f -- "$tmp" bin/cloudflared
fi
chmod 700 bin/cloudflared
bin/cloudflared --version
