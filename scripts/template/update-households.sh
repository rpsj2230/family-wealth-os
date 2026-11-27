#!/usr/bin/env bash
# The "Update a household" button (.github/workflows/update-household.yml). Each household has a repository in its OWN GitHub
# account, reached with a token made in that account (the secret HOUSEHOLD_TOKEN_<NAME> in this repository). For each
# household it compares that repository with the TEMPLATE branch (never with main): how many template updates it is behind,
# and which database changes would come. With PREVIEW=true it stops there; otherwise it sends the newest template
# (scripts/template/push-to-client.sh).
#
# Households are listed once, in the repository variable HOUSEHOLDS: one per line, a short name and then the repository:
#   sharma   sharma-family-account/wealth-sharma
#   gupta    gupta-family-account/wealth-gupta
# The token of a household is the secret named HOUSEHOLD_TOKEN_ and its name in capitals: HOUSEHOLD_TOKEN_SHARMA.
#
#   update-households.sh plan              the households WHICH names ("all", or one name), as JSON, for the job's matrix
#   update-households.sh one <name> <repo> one household, with its token in HOUSEHOLDS_TOKEN (the button's job)
#   update-households.sh                   every household WHICH names, one after the other, with your own login (by hand)
set -uo pipefail
cd "$(dirname "$0")/../.."
preview="${PREVIEW:-false}"
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"

secret_of() { echo "HOUSEHOLD_TOKEN_$(echo "$1" | tr '[:lower:]' '[:upper:]' | sed 's/[^A-Z0-9]/_/g')"; }

chosen() {
  local which list picked
  which="$(echo "${WHICH:-}" | tr '[:upper:]' '[:lower:]' | xargs)"
  if [ -z "$which" ]; then
    echo "Say which household: a name from the HOUSEHOLDS variable, or all." >&2
    return 2
  fi
  list="$(printf '%s\n' "${HOUSEHOLDS:-}" | sed -E 's/#.*$//; s/[=:,]/ /g' | awk 'NF >= 2 { print tolower($1), $2 }')"
  if [ -z "$list" ]; then
    echo "The HOUSEHOLDS variable is empty: list each household on its own line, a short name and then owner/repository." >&2
    return 2
  fi
  if bad="$(echo "$list" | awk '$1 !~ /^[a-z0-9][a-z0-9_-]*$/ { print $1 }' | head -1)" && [ -n "$bad" ]; then
    echo "'$bad' cannot be a household's name: use letters, digits, - and _ only." >&2
    return 2
  fi
  # a repository is owner/name; by hand, a local folder too (tests)
  if bad="$(echo "$list" | awk -v gh="${GITHUB_ACTIONS:-}" '$2 !~ /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/ && (gh == "true" || $2 !~ /^\.?\//) { print $1 }' | head -1)" && [ -n "$bad" ]; then
    echo "The repository of '$bad' must be written as owner/name (for example sharma-family/wealth-sharma)." >&2
    return 2
  fi
  if [ "$which" = all ]; then
    picked="$list"
  else
    picked="$(echo "$list" | awk -v w="$which" '$1 == w')"
  fi
  if [ -z "$picked" ]; then
    echo "No household is called '$which'. The HOUSEHOLDS variable lists: $(echo "$list" | awk '{ print $1 }' | paste -sd ' ' -)." >&2
    return 2
  fi
  echo "$picked"
}

one() {
  local name="$1" repo="$2" secret out code
  secret="${TOKEN_NAME:-$(secret_of "$name")}"
  echo "== $name ($repo)"
  if [ "${GITHUB_ACTIONS:-}" = true ] && [ -z "${HOUSEHOLDS_TOKEN:-}" ]; then
    out="No token for $name: add the secret $secret to this repository, made in $name's own GitHub account (docs/runbooks/template.md)."
    code=1
  elif [ "$preview" = true ]; then
    out="$(scripts/template/push-to-client.sh "$repo" --dry-run </dev/null 2>&1)"
    code=$?
  else
    out="$(scripts/template/push-to-client.sh "$repo" </dev/null 2>&1)"
    code=$?
  fi
  if [ "$code" != 0 ] && echo "$out" | grep -q '^Cannot reach'; then
    out="$out
The token in $secret may be missing, expired, or not allowed to write to $repo: make a new one in $name's own account."
  fi
  echo "$out"
  {
    echo "### $name ($repo)$([ "$code" = 0 ] || echo ': not sent')"
    echo
    echo "$out" | sed 's/$/  /'
    echo
  } >>"$summary"
  return "$code"
}

case "${1:-}" in
  plan)
    picked="$(chosen)" || exit 2
    echo "$picked" | awk -v q='"' 'BEGIN { printf "[" }
      { s = "HOUSEHOLD_TOKEN_" toupper($1); gsub(/[^A-Z0-9_]/, "_", s)
        printf "%s{%sname%s:%s%s%s,%srepo%s:%s%s%s,%ssecret%s:%s%s%s}", (NR > 1 ? "," : ""), q, q, q, $1, q, q, q, q, $2, q, q, q, q, s, q }
      END { print "]" }'
    ;;
  one)
    [ $# -eq 3 ] || {
      echo "usage: update-households.sh one <name> <repo>" >&2
      exit 2
    }
    one "$2" "$3"
    ;;
  "")
    picked="$(chosen)" || exit 2
    if [ "$preview" = true ]; then title="Preview: how far each household is behind the template (nothing was sent)"; else title="Update sent"; fi
    printf '## %s\n\n' "$title" >>"$summary"
    failed=0
    while read -r name repo; do
      one "$name" "$repo" || failed=1
    done <<<"$picked"
    exit "$failed"
    ;;
  *)
    echo "usage: update-households.sh [plan | one <name> <repo>]" >&2
    exit 2
    ;;
esac
