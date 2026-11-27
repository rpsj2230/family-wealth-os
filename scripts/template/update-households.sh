#!/usr/bin/env bash
# The "Update a household" button (.github/workflows/update-household.yml). For each household you name, it compares its own
# repository with the TEMPLATE branch (never with main): how many template updates it is behind, and which database changes
# would come. With PREVIEW=true it stops there; otherwise it sends the newest template (scripts/template/push-to-client.sh).
#
# Households are listed once, in the repository variable HOUSEHOLDS: one per line, a short name and then the repository:
#   sharma   your-github-name/wealth-sharma
#   gupta    your-github-name/wealth-gupta
# WHICH: one of those names, or "all". The result is also written to the job's summary page.
set -uo pipefail
cd "$(dirname "$0")/../.."
which="$(echo "${WHICH:-}" | tr '[:upper:]' '[:lower:]' | xargs)"
preview="${PREVIEW:-false}"
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
if [ -z "$which" ]; then
  echo "Say which household: a name from the HOUSEHOLDS variable, or all." >&2
  exit 2
fi
list="$(printf '%s\n' "${HOUSEHOLDS:-}" | sed -E 's/#.*$//; s/[=:,]/ /g' | awk 'NF >= 2 { print tolower($1), $2 }')"
if [ -z "$list" ]; then
  echo "The HOUSEHOLDS variable is empty: list each household on its own line, a short name and then owner/repository." >&2
  exit 2
fi
if [ "$which" = all ]; then
  chosen="$list"
else
  chosen="$(echo "$list" | awk -v w="$which" '$1 == w')"
fi
if [ -z "$chosen" ]; then
  echo "No household is called '$which'. The HOUSEHOLDS variable lists: $(echo "$list" | awk '{ print $1 }' | paste -sd ' ' -)." >&2
  exit 2
fi

if [ "$preview" = true ]; then title="Preview: how far each household is behind the template (nothing was sent)"; else title="Update sent"; fi
{
  echo "## $title"
  echo
} >>"$summary"
failed=0
while read -r name repo; do
  echo "== $name ($repo)"
  if [ "$preview" = true ]; then
    out="$(scripts/template/push-to-client.sh "$repo" --dry-run </dev/null 2>&1)"
  else
    out="$(scripts/template/push-to-client.sh "$repo" </dev/null 2>&1)"
  fi
  code=$?
  echo "$out"
  [ "$code" = 0 ] || failed=1
  {
    echo "### $name ($repo)$([ "$code" = 0 ] || echo ': not sent')"
    echo
    echo "$out" | sed 's/$/  /'
    echo
  } >>"$summary"
done <<<"$chosen"
exit "$failed"
