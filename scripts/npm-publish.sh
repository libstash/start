#!/usr/bin/env bash
# Publishes both npm packages. Runs inside the publish service of scripts/compose.yaml,
# never on the host: docker compose -f scripts/compose.yaml run --rm publish
# The repo is mounted read-only at /src; the branch main is copied to /app and published from there.
set -euo pipefail

. "$(dirname "${BASH_SOURCE[0]}")/functions.sh"

url=https://github.com/$PUBLIC

title 📦 "Publish to npm" "main of $url"

# --- Checks, before anything is published
section 🔍 "Checks"
g archive main | tar -x -C /app
ok "Copied main to /app."

pkg() { node -p "require('./$1').$2"; }
version=$(pkg package.json version)
create=$(pkg packages/create-start/package.json version)
dep=$(pkg packages/create-start/package.json 'dependencies["@libstash/start"]')
[ "$create" = "$version" ] && [ "$dep" = "$version" ] ||
  die "Versions differ: @libstash/start $version, @libstash/create-start $create," \
    "its dependency on @libstash/start $dep."
ok "Both packages are at $B$version$N$G."

# The commit of tag v<version> on GitHub must be main.
# Read anonymously, as Users' downloads do: a private repo fails here, with git's "terminal prompts disabled".
err=$(mktemp)
if ! tag=$(tag_commit "$url" "$version" 2>"$err"); then
  if grep -q 'terminal prompts disabled' "$err"; then
    die "$url cannot be read without a login: $PUBLIC is private (or missing).
   Users could not download layers from it either. Make it public, then run again:
   Settings → General → Danger Zone → Change repository visibility, or
   gh repo edit $PUBLIC --visibility public --accept-visibility-change-consequences"
  fi
  cat "$err" >&2
  die "Could not read the tags of $url."
fi
rm -f "$err"
main=$(g rev-parse main)
[ -n "$tag" ] ||
  die "There is no tag v$version on $PUBLIC: release first (docker compose -f scripts/compose.yaml run --rm release)."
[ "$tag" = "$main" ] || die "Tag v$version on $PUBLIC is on ${tag:0:7}, not on main (${main:0:7})."
ok "Tag v$version on $PUBLIC is on main (${main:0:7})."

# --- What would be published: only what npm does not have yet, so a run again after a half-finished publish
# (the first package out, the second failed) publishes the rest. @libstash/start first, as @libstash/create-start
# depends on it. npm view prints nothing for a version that is not there (and fails for a package that is not).
section 📋 "Packages v$version"
names=() dirs=()
for p in "@libstash/start ." "@libstash/create-start ./packages/create-start"; do
  name=${p% *} dir=${p#* }
  if [ -n "$(npm view "$name@$version" version 2>/dev/null)" ]; then
    ok "$name@$version is already on npm."
  else
    names+=("$name") dirs+=("$dir")
  fi
done
[ ${#names[@]} -gt 0 ] || { ok "Both packages are already on npm at $version: nothing to publish."; exit 0; }
npm ci
for dir in "${dirs[@]}"; do npm pack --dry-run "$dir"; done
confirm "Publish ${names[*]} $version?" || die "Stopped."

# --- Publish
section 🚀 "Publish"
# The container has no browser: npm prints each URL and waits, without "Press ENTER to open in the browser...".
export npm_config_browser=false
info "Log in to npm: open the URL below in your browser; npm goes on once you are logged in."
npm login
for i in "${!names[@]}"; do
  info "Publish ${names[i]}@$version: open the URL npm prints after the file list and authenticate; that publishes it."
  npm publish "${dirs[i]}"
  ok "Published ${names[i]}@$version."
done

printf '\n%s%s🎉 Published v%s to npm!%s\n\n' "$B" "$G" "$version" "$N"
