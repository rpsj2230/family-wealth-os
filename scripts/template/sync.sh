#!/usr/bin/env bash
# Rebuilds the `template` branch from the checked-out main and pushes it. The template branch is the clean copy for another
# household: the code and an empty database, with none of this household's data. Its history holds only template commits, never
# main's. When TEMPLATE_REPO and TEMPLATE_TOKEN are set, the same commit also becomes the template branch of that repository.
#
# Run by .github/workflows/template-sync.yml on every push to main. Run it by hand when GitHub Actions cannot run:
#   scripts/template/sync.sh             build, check, commit and push
#   scripts/template/sync.sh --dry-run   build and check only; prints where the copy is
# Needs node and git, nothing else. Prints counts and file names only, never file contents.
set -euo pipefail
cd "$(dirname "$0")/../.."
dry=false
[ "${1:-}" = "--dry-run" ] && dry=true
branch="${TEMPLATE_BRANCH:-template}"
short="$(git rev-parse --short HEAD)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
out="$work/template"

node scripts/template/build.mjs "$out"
node scripts/template/leak-check.mjs "$out"
if $dry; then
  keep="$(mktemp -d)"
  cp -a "$out" "$keep/"
  echo "Dry run: nothing pushed. The copy is in $keep/template"
  exit 0
fi

gitdir="$(git rev-parse --absolute-git-dir)"
export GIT_AUTHOR_NAME="${GIT_AUTHOR_NAME:-$(git config user.name || echo 'Template sync')}"
export GIT_AUTHOR_EMAIL="${GIT_AUTHOR_EMAIL:-$(git config user.email || echo 'template-sync@users.noreply.github.com')}"
export GIT_COMMITTER_NAME="${GIT_COMMITTER_NAME:-$GIT_AUTHOR_NAME}"
export GIT_COMMITTER_EMAIL="${GIT_COMMITTER_EMAIL:-$GIT_AUTHOR_EMAIL}"

# the copy's files as a git tree, through an index of its own (main's index and working tree are not touched)
idx="$work/index"
GIT_INDEX_FILE="$idx" git --git-dir="$gitdir" --work-tree="$out" -C "$out" add -A -f .
tree="$(GIT_INDEX_FILE="$idx" git --git-dir="$gitdir" write-tree)"

commit=""
for attempt in 1 2 3; do
  parent=""
  if git fetch -q origin "+refs/heads/$branch:refs/remotes/origin/$branch" 2>/dev/null; then
    parent="$(git rev-parse "refs/remotes/origin/$branch")"
  fi
  if [ -n "$parent" ] && [ "$(git rev-parse "$parent^{tree}")" = "$tree" ]; then
    echo "The $branch branch already matches main at $short."
    commit="$parent"
    break
  fi
  # the message names the database changes, so whoever runs a household's site sees when to run empty-database.sql again
  msg="Template: main at $short"
  if [ -n "$parent" ]; then
    added="$(git diff --name-only --diff-filter=A "$parent" "$tree" -- supabase/migrations | sed 's#.*/##' || true)"
    if [ -n "$added" ]; then
      msg="$msg (database changes: run supabase/empty-database.sql again)"$'\n\n'"New database changes:"$'\n'"$added"
    fi
  fi
  commit="$(git commit-tree "$tree" ${parent:+-p "$parent"} -m "$msg")"
  if git push -q origin "$commit:refs/heads/$branch"; then
    echo "Pushed the $branch branch: main at $short."
    break
  fi
  echo "The push was refused (attempt $attempt); trying again on the newest $branch."
  commit=""
  sleep $((attempt * 5))
done
[ -n "$commit" ] || { echo "Could not push the $branch branch." >&2; exit 1; }

# optional: the same commit as the template branch of a separate repository of your own (never give a household access to it)
if [ -n "${TEMPLATE_REPO:-}" ] && [ -n "${TEMPLATE_TOKEN:-}" ]; then
  if git push -q --force "https://x-access-token:${TEMPLATE_TOKEN}@github.com/${TEMPLATE_REPO}.git" "$commit:refs/heads/$branch"; then
    echo "Pushed to the template repository ($TEMPLATE_REPO)."
  else
    echo "::warning::Could not push to the template repository $TEMPLATE_REPO: check the TEMPLATE_TOKEN secret (Contents: read and write on that repository)."
  fi
elif [ -n "${TEMPLATE_REPO:-}" ]; then
  echo "::warning::TEMPLATE_REPO is set but the TEMPLATE_TOKEN secret is missing, so only the $branch branch was updated."
fi
