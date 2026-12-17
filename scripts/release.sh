#!/usr/bin/env bash
# Releases main: tests the current branch, sets the version, replaces main on both remotes by one commit, and has the
# Dev check CI and create the release v<version> on GitHub. Runs inside the release service of scripts/compose.yaml,
# never on the host:
#   docker compose -f scripts/compose.yaml run --rm release
# Then publish to npm: docker compose -f scripts/compose.yaml run --rm publish
#
# The repo is mounted at /src, writable: the version commit and main are written there. Git reaches GitHub over ssh,
# with the host's ~/.ssh (read-only). What plain git cannot do (CI, the GitHub release), the Dev does in the browser,
# guided step by step; each step is checked here and asked again until it is done.
# The release notes come from CHANGELOG.md: its "## Unreleased (<commit>)" section (written by /release-notes in Claude
# Code at <commit>) becomes "## v<version>" in the Release commit, and is pasted into the GitHub release. Users must see
# no change since <commit>, or the notes are written again.
# Run again after a failure: it goes on from where it stopped.
set -euo pipefail

. "$(dirname "${BASH_SOURCE[0]}")/functions.sh"

# The GitHub repo released to: START_REPO, as for the User CLI, so a throwaway repo can stand in for the real one.
public=$PUBLIC
repo=${START_REPO:-$public}
[[ $repo =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "START_REPO must be <owner>/<name> on GitHub, not $repo."
url=git@github.com:$repo.git
api=https://api.github.com/repos/$repo

# notes <rev> <heading>: "<first> <last>", the first and last line with text of the section <heading> of CHANGELOG.md
# at <rev>; nothing if the file, the section or its text is missing. A section ends at the next "## " line.
notes() {
  { g show "$1:CHANGELOG.md" 2>/dev/null || true; } | awk -v h="$2" '
    $0 == h { s = 1; next }
    s && /^## / { exit }
    s && NF { if (!first) first = NR; last = NR }
    END { if (first) print first, last }'
}

# The paths and package.json fields Users can see, as /release-notes reads them (.claude/skills/release-notes/SKILL.md).
user_paths=(src/user src/shared src/start.ts src/create.ts packages/create-start README.md)
# user_fields <rev>: the fields of package.json at <rev> that Users can see, as one line
user_fields() {
  node -e '
    const p = JSON.parse(process.argv[1]);
    console.log(JSON.stringify([p.engines, p.bin, p.exports, p.dependencies]));' "$(g show "$1:package.json")"
}
# user_changes <from> <to>: the files with changes Users can see between two commits, one per line
user_changes() {
  g diff --name-only "$1" "$2" -- "${user_paths[@]}"
  [ "$(user_fields "$1")" = "$(user_fields "$2")" ] || echo package.json
}

title 🚢 "Release $repo" "$url"

# --- Checks, before anything is asked or written
# The branch the root is on (wip, or a branch made from it) is released, as the commit it is at now: that commit is
# tested, and only that commit (plus the version bump) goes to main, whatever is committed on the host meanwhile.
branch=$(g symbolic-ref -q --short HEAD) || die "The root is not on a branch."
[ "$branch" != main ] || die "The root is on main, which the release replaces: switch to the branch to release."
[ -z "$(g status --porcelain)" ] || die "Commit everything on $branch first."
g rev-parse -q --verify refs/heads/main >/dev/null || die "No local main: git branch main origin/main"
head=$(g rev-parse HEAD)

# Every commit pushed is signed, with GIT_SIGNING_KEY of .env (compose.yaml stops without it). Checked here, so a run
# does not stop after the tests: gpg must sign now, with the host's agent, which cannot ask for a passphrase from here.
key=$(g config --get user.signingkey) || die "No user.signingkey: run in compose.yaml's release service."
echo | gpg --batch --pinentry-mode error --local-user "$key" --clearsign >/dev/null 2>&1 ||
  die "gpg cannot sign with $key: is it in ~/.gnupg? With a passphrase, sign once on the host to cache it, run again."
# require_signed <rev> <what>: stops unless <rev> has a good signature
require_signed() {
  case $(g log -1 --format=%G? "$1") in
    G | U) ;;
    *) die "$2 (${1:0:7}) has no good signature: git log -1 --show-signature $1" ;;
  esac
}

# owner/name of a remote on GitHub, to tell the public repo apart: its URL as configured, before any insteadOf
remote_repo() {
  g config "remote.$1.url" | sed -E 's#^(git@github\.com:|ssh://git@github\.com/|https://github\.com/)##; s#\.git$##'
}

# The remote the branch goes to: its branch.<name>.pushRemote. Without one, the Dev picks one of the remotes (the
# public repo too, marked as such); it is saved as the branch's pushRemote once the Dev goes on,
# so a run again uses it too.
remote=$(g config "branch.$branch.pushRemote") || remote=
save_remote=
if [ -z "$remote" ]; then
  choices=() labels=()
  for r in $(g remote); do
    choices+=("$r")
    if [ "$(remote_repo "$r")" = "$public" ]; then
      labels+=("$B$r$N  $D$(g config "remote.$r.url")$N  $Y⚠️  $public: $branch becomes public there$N")
    else
      labels+=("$B$r$N  $D$(g config "remote.$r.url")$N")
    fi
  done
  [ ${#choices[@]} -gt 0 ] || die "There is no remote: git remote add <name> <url>"
  section 🌐 "Push remote"
  info "$B$branch$N$C has no push remote. Push it to:"
  echo
  PS3=$'\n'"${B}Remote:${N} "
  choice=
  select choice in "${labels[@]}"; do [ -n "$choice" ] && break; done
  [ -n "$choice" ] || die "No remote chosen."
  remote=${choices[REPLY - 1]}
  save_remote=1
fi

# Where a run before this one stopped: a "Release <version>" commit on the branch whose tag is not on GitHub yet.
v=$(cd /src && npm pkg get version | tr -d '"')
tagged=$(g ls-remote "$url" "refs/tags/v$v")
release=$(g log -1 --format=%H -E --grep="^Release ${v//./\\.}\$" "$head")
if [ -n "$tagged" ] || [ -z "$release" ]; then
  # The first section: "## Unreleased (<commit>)", with notes written at <commit>, an ancestor of the branch.
  rerun="run /release-notes in Claude Code, commit, run again"
  heading=$({ g show "$head:CHANGELOG.md" 2>/dev/null || true; } | grep -m1 '^## ' || true)
  [[ $heading =~ ^##\ Unreleased\ \(([0-9a-f]{7,40})\)$ ]] && [ -n "$(notes "$head" "$heading")" ] ||
    die "CHANGELOG.md on $branch has no notes under ## Unreleased (<commit>): $rerun."
  written=${BASH_REMATCH[1]}
  at=$(g rev-parse -q --verify "$written^{commit}") && g merge-base --is-ancestor "$at" "$head" ||
    die "The release notes were written at $written, which is not on $branch: $rerun."
  changed=$(user_changes "$at" "$head" | paste -sd ' ')
  [ -z "$changed" ] ||
    die "Users can see changes since the release notes were written at ${at:0:7} ($changed): $rerun."
  section 🔢 "Version"
  info "Last release: $B$M v$v $N"
  echo
  PS3=$'\n'"${B}Bump:${N} "
  bump=
  select bump in patch minor major; do [ -n "$bump" ] && break; done
  [ -n "$bump" ] || die "No bump chosen."
  # The version npm version will set, for the summary below; checked against it after the bump.
  IFS=. read -r major minor patch <<<"${v%%-*}"
  case $bump in
    major) v=$((major + 1)).0.0 ;;
    minor) v=$major.$((minor + 1)).0 ;;
    patch) v=$major.$minor.$((patch + 1)) ;;
  esac
else
  bump=
fi

# --- What is there when this run is done, per repo: the Dev confirms it before anything is written
remote_url=$(g config "remote.$remote.url")
remote_name=$(remote_repo "$remote")
if [ -n "$bump" ]; then
  commit="Release $v, a new commit on ${head:0:7}"
else
  commit="Release $v (${head:0:7}), already there"
fi
row() { printf '      %s%-8s%s %s\n' "$M" "$1" "$N" "$2"; }
repo_head() { printf '\n  %s%s %s%s  %s%s%s\n' "$B" "$1" "$2" "$N" "$D" "${3:-}" "$N"; }
section 📋 "Plan: v$v"
printf '%sWhen this run is done:%s\n' "$B" "$N"
repo_head 📦 "$repo" "$url"
row main "one new commit, with the tree of $branch at Release $v (force-pushed)"
row tag "v$v, on that main"
row release "v$v, with the notes of CHANGELOG.md (manual)"
# The branch's remote: a block of its own, unless it is the repo released to
if [ "$remote_name" = "$repo" ]; then
  row "$branch" "$commit"
else
  repo_head 📦 "$remote" "$remote_url"
  row "$branch" "$commit"
  if [ "$repo" = "$public" ]; then
    row main "the same as $repo's main"
  else
    row main "unchanged"
  fi
fi
# A test: the public repo, if nothing above is about it
[ "$repo" = "$public" ] || [ "$remote_name" = "$public" ] || repo_head 📦 "$public" "unchanged"
repo_head 💻 local
row "$branch" "$commit"
row main "the same as $repo's main"
[ -z "$save_remote" ] || row config "branch.$branch.pushRemote $remote"
echo
if [ "$repo" = "$public" ]; then
  info "Then publish to npm: ${B}docker compose -f scripts/compose.yaml run --rm publish$N"
else
  warn "A test release to $B$repo$N$Y (START_REPO in .env), not $public: do not publish to npm."
fi
confirm "Go on?" || die "Stopped."
if [ -n "$save_remote" ]; then
  g config "branch.$branch.pushRemote" "$remote"
  ok "Saved: git config branch.$branch.pushRemote $remote"
fi

# --- 1. Test that commit, in a clone: exactly what is released, and the root's node_modules are not touched
section 🧪 "1/5  Test ${head:0:7}"
rm -rf /tmp/app
git clone -q --no-checkout /src /tmp/app
git -C /tmp/app checkout -q --detach "$head"
(cd /tmp/app && npm ci && npm run typecheck && npm run format:check && npm run test:all)
echo
ok "Tests passed on ${head:0:7}."

# --- 2. Version
section 🏷️ "2/5  Version v$v"
if [ -n "$bump" ]; then
  # npm version writes to the working tree: it must still be the commit tested, with nothing changed.
  [ "$(g rev-parse HEAD)" = "$head" ] && [ -z "$(g status --porcelain)" ] ||
    die "$branch changed during the tests (a commit, or uncommitted changes): run again."
  set_v=$(cd /src && npm version "$bump" --no-git-tag-version)
  [ "${set_v#v}" = "$v" ] || die "npm version set ${set_v#v}, not v$v as shown: undo it (git checkout -- .) and look."
  (cd /src/packages/create-start && npm pkg set version="$v" "dependencies.@libstash/start=$v")
  sed -i -E "0,/^## Unreleased \([0-9a-f]+\)\$/s//## v$v/" /src/CHANGELOG.md
  g commit -qam "Release $v"
  head=$(g rev-parse HEAD)
  ok "Committed Release $v on $branch."
else
  ok "Release $v is already committed on $branch (${head:0:7})."
fi
require_signed "$head" "Release $v on $branch"
g push "$remote" "$head:refs/heads/$branch"
ok "Pushed $branch to $remote."

# --- 3. main: one commit holding that commit's tree, with the message of the old main
section 🚀 "3/5  main"
if [ "$(g rev-parse 'main^{tree}')" != "$(g rev-parse "$head^{tree}")" ]; then
  # -S: git commit-tree ignores commit.gpgsign
  g branch -f main "$(g commit-tree -S "$head^{tree}" -m "$(g log -1 --format=%B main)")"
fi
main=$(g rev-parse main)
require_signed "$main" main
# Pushed to $repo, and to $remote as its mirror for a real release only (a test must not replace it), unless $remote is
# $repo. By URL, so the lease is explicit: main there must still be what ls-remote saw just before.
targets=("$url")
[ "$repo" != "$public" ] || [ "$remote_name" = "$repo" ] || targets+=("$(g remote get-url "$remote")")
pushes=()
for t in "${targets[@]}"; do
  seen=$(g ls-remote "$t" refs/heads/main | cut -f1)
  [ "$seen" = "$main" ] || pushes+=("$t" "$seen")
done
if [ ${#pushes[@]} -gt 0 ]; then
  list=$(for ((i = 0; i < ${#pushes[@]}; i += 2)); do printf '\n   %s' "${pushes[i]}"; done)
  confirm "Force-push main (${main:0:7}, v$v) to:$list"$'\nConfirm?' || die "Stopped. Run again to go on."
  for ((i = 0; i < ${#pushes[@]}; i += 2)); do
    g push --force-with-lease="main:${pushes[i + 1]}" "${pushes[i]}" main
    ok "Pushed main to ${pushes[i]}."
  done
else
  ok "main (${main:0:7}) is already there."
fi

# --- 4. CI on that commit
section 🤖 "4/5  CI"
check_ci() {
  local out code status conclusion run_url
  out=$(curl -sS -w '\n%{http_code}' "$api/actions/workflows/ci.yml/runs?head_sha=$main&event=push") ||
    { fail "Could not reach GitHub."; return 1; }
  code=${out##*$'\n'}
  if [ "$code" = 404 ]; then
    # The API needs a login for a private repo, which plain git cannot give: the Dev's word has to do.
    confirm "$repo is private, so CI cannot be checked from here. Did CI pass on ${main:0:7}?"
    return
  fi
  [ "$code" = 200 ] || { fail "Could not read CI from GitHub (HTTP $code)."; return 1; }
  # Only ci.yml's runs: the first "status", "conclusion" and "html_url" are those of the newest run itself, as they
  # come before its nested objects.
  field() { grep -o -m1 "\"$1\": *\"[^\"]*\"" <<<"$out" | head -1 | sed -E 's/.*"([^"]*)"$/\1/'; }
  status=$(field status) conclusion=$(field conclusion) run_url=$(field html_url)
  if [ -z "$status" ]; then warn "No CI run for this commit yet."; return 1; fi
  if [ "$status" != completed ]; then printf '%s⏳ CI is %s.%s\n' "$Y" "${status//_/ }" "$N"; return 1; fi
  if [ "$conclusion" != success ]; then
    fail "CI ended with $B$conclusion$N$R:"
    link "$run_url"
    info "Stop here (Ctrl+C), fix on the branch, commit, and run again; or re-run the failed jobs on GitHub."
    return 1
  fi
  ok "CI passed:"
  link "$run_url"
}
step "$(info "Wait for CI on $B${main:0:7}$N$C to pass:")
$(link "https://github.com/$repo/actions/workflows/ci.yml?query=branch%3Amain")" check_ci

# --- 5. Release v<version> on that commit (it makes the tag, which is never moved)
section 🎁 "5/5  GitHub release v$v"
check_tag() {
  local tag
  tag=$(tag_commit "$url" "$v")
  if [ -z "$tag" ]; then warn "There is no tag v$v on GitHub yet."; return 1; fi
  if [ "$tag" != "$main" ]; then
    fail "The tag v$v is on ${tag:0:7}, not on main (${main:0:7}). On GitHub, delete the release and the tag:"
    link "https://github.com/$repo/releases/tag/v$v  (Delete)"
    link "https://github.com/$repo/tags  (Delete tag)"
    return 1
  fi
  ok "Tag v$v is on main."
}
lines=$(notes "$main" "## v$v")
body= filled="tag, target and title"
if [ -n "$lines" ]; then
  first=${lines% *} last=${lines#* }
  changelog=$(g show "$main:CHANGELOG.md")
  text=$(sed -n "${first},${last}p" <<<"$changelog")
  # The range shown ends on the empty line after the notes (format:check in step 1 keeps one before the next "## "):
  # a selection made from the highlighted lines ends at the start of the range's last line, which would leave the
  # notes' last line out. Without that empty line, the range ends on the notes' last line.
  end=$last
  [ -n "$(sed -n "$((last + 1))p" <<<"$changelog")" ] || end=$((last + 1))
  printf '%s📝 Release notes%s, CHANGELOG.md lines %s-%s on main (under ## v%s), filled in on GitHub:\n' \
    "$B" "$N" "$first" "$end" "$v"
  link "https://github.com/$repo/blob/$main/CHANGELOG.md?plain=1#L$first-L$end"
  body="&body=$(node -e 'process.stdout.write(encodeURIComponent(require("fs").readFileSync(0, "utf8")))' <<<"$text")"
  filled="tag, target, title and notes"
  fill=" and that the description holds the release notes"
else
  warn "CHANGELOG.md on main has no ## v$v section."
  fill=", write the release notes"
fi
new_url="https://github.com/$repo/releases/new?tag=v$v&target=$main&title=v$v"
# With the notes, the URL is too long to show: a hyperlink (OSC 8, Ctrl+click) that shows it without them.
step "$(info "Create the release ${B}v$v$N$C ($filled already filled in, Ctrl+click):")
$(printf '   %s\e]8;;%s\e\\%s\e]8;;\e\\%s' "$D$U" "$new_url$body" "$new_url" "$N")
   Check that Target shows $B${main:0:7}$N$fill, then ${B}Publish release$N." check_tag

echo
if [ "$repo" = "$public" ]; then
  printf '%s%s🎉 Released v%s!%s\n\n' "$B" "$G" "$v" "$N"
  info "Now publish to npm: ${B}docker compose -f scripts/compose.yaml run --rm publish$N"
else
  printf '%s%s🎉 Released v%s to %s%s\n\n' "$B" "$G" "$v" "$repo" "$N"
  warn "A test, not $public: do not publish to npm (publish checks the tag on $public, and stops)."
fi
echo
