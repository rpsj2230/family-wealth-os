#!/usr/bin/env bash
# Copies the newest template into ONE household's own repository. It runs only when you run it, and it copies only the template
# (never main, never this household's data), and never over changes made in that repository. Nothing else ever writes to a
# household's repository, and the household needs no access to yours.
#
#   scripts/template/push-to-client.sh <owner/repo>             copy the newest template there (the first time, or an update)
#   scripts/template/push-to-client.sh <owner/repo> --dry-run   say what would change, and change nothing
#
# You need write access to that repository (your own GitHub login). Its Vercel project then deploys the new version and brings
# its database up to date (DEPLOY.md, Step 7). It refuses when that repository has commits that did not come from the template:
# someone changed the household's copy, and an update would overwrite that work. Nothing is pushed then.
set -euo pipefail
cd "$(dirname "$0")/../.."
target="${1:-}"
dry=false
[ "${2:-}" = "--dry-run" ] && dry=true
if [ -z "$target" ]; then
  echo "usage: scripts/template/push-to-client.sh <owner/repo> [--dry-run]" >&2
  exit 2
fi
if [[ "$target" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
  url="https://github.com/$target.git"
else
  url="$target" # a full address, or a local folder (tests)
fi
# never this repository itself: its main is this household's own project
self="$(git remote get-url origin | sed -E 's#\.git$##; s#.*[/:]([^/:]+/[^/:]+)$#\1#' | tr '[:upper:]' '[:lower:]')"
if [ "$(echo "$target" | sed -E 's#\.git$##; s#.*github\.com[/:]##' | tr '[:upper:]' '[:lower:]')" = "$self" ]; then
  echo "Refused: $target is this repository. Give the household's own repository." >&2
  exit 2
fi

git fetch -q origin "+refs/heads/template:refs/remotes/origin/template"
new="$(git rev-parse refs/remotes/origin/template)"
short="$(git rev-parse --short "$new")"
if ! heads="$(git ls-remote "$url" refs/heads/main 2>/dev/null)"; then
  echo "Cannot reach $target: check the name, and that your GitHub login can write to it." >&2
  exit 1
fi
old="$(echo "$heads" | cut -f1)"

if [ -z "$old" ]; then
  echo "$target is empty: the first copy will be the template as it is now ($short)."
elif [ "$old" = "$new" ]; then
  echo "$target already has the newest template ($short). Nothing to do."
  exit 0
else
  git fetch -q "$url" "+refs/heads/main:refs/fwos-client/main"
  trap 'git update-ref -d refs/fwos-client/main 2>/dev/null || true' EXIT
  if ! git merge-base --is-ancestor "$old" "$new" 2>/dev/null; then
    echo "Refused: $target has commits that did not come from the template, so an update would overwrite them." >&2
    echo "Nothing was pushed. Find out what was changed there before going on." >&2
    exit 1
  fi
  n="$(git rev-list --count "$old..$new")"
  echo "$target is $n template update(s) behind. It will get the template as it is now ($short)."
  added="$(git diff --name-only --diff-filter=A "$old" "$new" -- supabase/migrations | sed 's#.*/##')"
  if [ -n "$added" ]; then
    echo "Database changes its next deploy will apply:"
    echo "$added" | sed 's/^/  /'
  else
    echo "No database changes."
  fi
fi

if $dry; then
  echo "Dry run: nothing was pushed."
  exit 0
fi
git push -q "$url" "$new:refs/heads/main"
echo "Done: $target now has the template at $short. Its Vercel project deploys it now; its build log shows the"
echo "'Database update:' lines."
