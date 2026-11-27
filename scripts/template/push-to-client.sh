#!/usr/bin/env bash
# Copies the newest template into ONE household's own repository. It runs only when you run it, and it copies only the template
# (never main, never this household's data), and never over changes made in that repository. Nothing else ever writes to a
# household's repository, and the household needs no access to yours.
#
#   scripts/template/push-to-client.sh <owner/repo>             copy the newest template there (the first time, or an update)
#   scripts/template/push-to-client.sh <owner/repo> --dry-run   say what would change, and change nothing
#
# It compares the household's copy with the TEMPLATE branch only, never with main. You need write access to that repository:
# your own GitHub login, or HOUSEHOLDS_TOKEN (the Update a household button). Its Vercel project then deploys the new version
# and brings its database up to date (DEPLOY.md, Step 7). It refuses when that repository has commits that did not come from
# the template: someone changed the household's copy, and an update would overwrite that work. Nothing is pushed then.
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

# the household's repository is reached with HOUSEHOLDS_TOKEN when one is given (the button), else with your own login
auth=()
if [ -n "${HOUSEHOLDS_TOKEN:-}" ] && [[ "$url" == https://github.com/* ]]; then
  auth=(-c "http.extraheader=AUTHORIZATION: basic $(printf 'x-access-token:%s' "$HOUSEHOLDS_TOKEN" | base64 | tr -d '\n')")
fi
g() { git ${auth[@]+"${auth[@]}"} "$@"; }

# the button's checkout has already fetched every branch; by hand, fetch the newest template (and main, for the check below)
[ "${TEMPLATE_FETCHED:-}" = 1 ] ||
  git fetch -q origin "+refs/heads/template:refs/remotes/origin/template" "+refs/heads/main:refs/remotes/origin/main"
new="$(git rev-parse refs/remotes/origin/template)"
short="$(git rev-parse --short "$new")"

# A household is only ever made and updated from the template, never from this household's own project. Two checks on exactly
# what would be sent: it shares no history with main (the template branch has its own), and the privacy check finds nothing in
# it, even if someone wrote to the template branch by hand.
if git rev-parse -q --verify refs/remotes/origin/main >/dev/null && git merge-base refs/remotes/origin/main "$new" >/dev/null 2>&1; then
  echo "Refused: the template branch shares history with main, so it could carry this household's own project. Nothing was sent." >&2
  echo "Rebuild it with scripts/template/sync.sh (docs/runbooks/template.md)." >&2
  exit 1
fi
check="$(mktemp -d)"
git archive "$new" | tar -x -C "$check"
if ! node scripts/template/leak-check.mjs "$check" >/dev/null 2>"$check.why"; then
  echo "Refused: the privacy check found something private in the template, so nothing was sent:" >&2
  sed -n '2,20p' "$check.why" >&2
  rm -rf "$check" "$check.why"
  exit 1
fi
rm -rf "$check" "$check.why"
echo "Source: the template branch only (template $short, $(git log -1 --format=%s "$new" | sed 's/ (.*//')), checked: no history of main, nothing private."
if ! heads="$(g ls-remote "$url" refs/heads/main 2>/dev/null)"; then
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
  g fetch -q "$url" "+refs/heads/main:refs/fwos-client/main"
  trap 'git update-ref -d refs/fwos-client/main 2>/dev/null || true' EXIT
  if ! git merge-base --is-ancestor "$old" "$new" 2>/dev/null; then
    echo "Refused: $target has commits that did not come from the template, so an update would overwrite them." >&2
    echo "Nothing was pushed. Find out what was changed there before going on." >&2
    exit 1
  fi
  n="$(git rev-list --count "$old..$new")"
  echo "$target is $n template update(s) behind: its copy is the template of $(git log -1 --format=%cd --date=format:'%-d %b %Y' "$old"),"
  echo "the newest template is of $(git log -1 --format=%cd --date=format:'%-d %b %Y' "$new") ($short)."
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
g push -q "$url" "$new:refs/heads/main"
echo "Done: $target now has the template at $short. Its Vercel project deploys it now; its build log shows the"
echo "'Database update:' lines."
