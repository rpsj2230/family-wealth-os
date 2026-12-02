#!/usr/bin/env bash
# The app on this Codespace (.devcontainer/README.md).
#   install: once, when the Codespace is made: the packages and a production build
#   start:   each time it starts: the newest main (built again only when it changed), then the app on port 3000
# It never updates the database and never runs the scheduled jobs: it only shows the app, signed in as you.
set -euo pipefail
cd "$(dirname "$0")/.."

LOG=/tmp/family-wealth-os.log
BUILT=apps/web/.next/viewer-commit

ensure_pnpm() {
  command -v pnpm >/dev/null 2>&1 && return
  sudo corepack enable >/dev/null 2>&1 || npm install --global pnpm@10.9.0 >/dev/null
}

build() {
  echo "Installing the packages and building the app (a few minutes)…"
  pnpm install --frozen-lockfile
  pnpm --filter @fwos/web exec next build
  git rev-parse HEAD >"$BUILT"
}

case "${1:-start}" in
  install)
    ensure_pnpm
    build
    ;;
  start)
    ensure_pnpm
    git pull --ff-only --quiet || echo "Could not fetch the newest version from GitHub; the one already here is shown."
    if [ "$(cat "$BUILT" 2>/dev/null)" != "$(git rev-parse HEAD)" ]; then build; fi
    setsid nohup pnpm --filter @fwos/web exec next start -p 3000 >"$LOG" 2>&1 </dev/null &
    echo "The app is starting. It opens in a new tab when it is ready (or: Ports tab → Family Wealth OS → the globe icon)."
    ;;
  *)
    echo "usage: $0 install|start" >&2
    exit 2
    ;;
esac
