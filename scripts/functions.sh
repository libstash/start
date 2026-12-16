# Shared by release.sh and npm-publish.sh, sourced, never run: . "$(dirname "${BASH_SOURCE[0]}")/functions.sh"
# Both run in a container of scripts/compose.yaml, with the repo mounted at /src.

# The public GitHub repo: what Users get, and where npm releases come from.
PUBLIC=libstash/start

# git in the repo
g() { git -C /src "$@"; }

# Output: colors only on a terminal, and not with NO_COLOR set (https://no-color.org).
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  B=$'\e[1m' D=$'\e[2m' U=$'\e[4m' R=$'\e[31m' G=$'\e[32m' Y=$'\e[33m' C=$'\e[36m' M=$'\e[35m' N=$'\e[0m'
else
  B= D= U= R= G= Y= C= M= N=
fi

# title <emoji> <text> [<detail>]: the first line of a run
title() { printf '\n%s%s %s%s %s%s%s\n' "$B$M" "$1" "$2" "$N" "$D" "${3:-}" "$N"; }
# section <emoji> <title>: a heading for a part of the run, with a blank line before and after
section() {
  local rule
  printf -v rule '%*s' $((60 - ${#2})) ''
  printf '\n%s━━━ %s  %s %s%s\n\n' "$B$C" "$1" "$2" "${rule// /━}" "$N"
}
ok() { printf '%s✅ %s%s\n' "$G" "$*" "$N"; }
fail() { printf '%s❌ %s%s\n' "$R" "$*" "$N"; }
warn() { printf '%s⚠️  %s%s\n' "$Y" "$*" "$N"; }
info() { printf '%s👉 %s%s\n' "$C" "$*" "$N"; }
link() { printf '   %s%s%s\n' "$D$U" "$1" "$N"; }
die() { printf '\n%s%s💥 %s%s\n\n' "$B" "$R" "$*" "$N" >&2; exit 1; }
confirm() { local ok; read -rp "$(printf '\n%s❓ %s%s %s[y/N]%s ' "$B" "$1" "$N" "$D" "$N")" ok; [ "$ok" = y ]; }

# step <what to do> <check>: shows what to do (on GitHub, ...), waits for Enter, runs the check; again until it passes.
step() {
  while true; do
    printf '\n%s\n\n' "$1"
    read -rp "$(printf '%s⏎  Press Enter when done.%s ' "$D" "$N")" _
    echo
    "$2" && return
  done
}

# tag_commit <url> <version>: the commit the tag v<version> points to at <url> (peeled, if annotated); nothing if it
# is missing. Fails if <url> cannot be read. git never asks for a login (GIT_TERMINAL_PROMPT=0): over https, GitHub
# answers for a private repo as for a missing one, and git would ask "Username for 'https://github.com':".
tag_commit() {
  GIT_TERMINAL_PROMPT=0 g ls-remote "$1" "refs/tags/v$2" "refs/tags/v$2^{}" | awk 'END { print $1 }'
}
