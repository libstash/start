---
name: release-notes
description: Write or update the "## Unreleased" section of CHANGELOG.md with the User-facing changes of the CLI since the last release of main. Can be run again any number of times before the release. Changes only CHANGELOG.md, never commits. Usage is /release-notes [hints].
argument-hint: "[hints: what to stress, leave out, or call breaking]"
disable-model-invocation: true
---

# Release notes

Hints from the user (may be empty):

> $ARGUMENTS

`CHANGELOG.md`, at the root of `main` (in the repo root, on `wip` or the branch to release), holds the notes of every
release of the CLI, newest first. This skill keeps its top section, `## Unreleased`, in step with the branch.

These are the npm packages' notes (`@libstash/start`, `@libstash/create-start`), not the layers': layer changes reach
Users from the branch tips, with no CLI release, and never go here.

## Steps

1. **Range.** On the branch the root has checked out (never `main`, which has one commit and no history), find the
   last release: the newest commit whose subject is exactly `Release <x.y.z>`:

   ```sh
   git log -1 --format=%H -E --grep='^Release [0-9]+\.[0-9]+\.[0-9]+$' HEAD
   ```

   The range is `<that>..HEAD`.
   First check `git status --porcelain`: anything uncommitted other than `CHANGELOG.md` (left by an earlier run)
   stops the skill. Say to commit it first, and write nothing.

2. **Changes Users can see.** Only these paths:
   `src/user/`, `src/shared/`, `src/start.ts`, `src/create.ts`, `packages/create-start/`, `README.md`, and in
   `package.json` only `engines`, `bin`, `exports` and `dependencies` (the same list as `user_paths` and `user_fields`
   in `scripts/release.sh`: keep them in step). Not `src/dev/`, `scripts/`, `test/`,
   `compose*`, `.github/`, `CLAUDE.md`, nor anything about layers or the Dev commands.

   ```sh
   git log --format='%h %s%n%b' <range> -- src/user src/shared src/start.ts src/create.ts packages/create-start README.md package.json
   ```

   Read the diffs (`git diff <range> -- <path>`) where a subject does not say what a User would notice. A change that
   was undone again in the range is not a change.

3. **Write** the section, for Users of the CLI, not Devs. Like a product announcement: short, plain, about how easy
   it is to use, not how it works inside (no merge mechanics, `--dry-run`, layer versions, or what it does not do).
   - One line per change, saying what a User gains: a new command or flag, changed behaviour, a fix, a new minimum
     Node or git. Commands as Users type them, preferably `npx @libstash/start create <base> --with ...` and
     `npx @libstash/start add ...`. Inline code for names; no internal function or file names.
   - Grouped under `### Breaking`, `### New`, `### Changed`, `### Fixed`, in that order, each only when not empty.
     Breaking: anything that makes a command, flag, or project that worked before fail or behave differently.
   - Leave out refactors, tests, docs for Devs, and changes that cancel out.
   - Nothing for Users in the range: write `No changes for Users.`

4. **The file.** `CHANGELOG.md`, at the root. No `## Unreleased` section yet: add it above the newest
   `## v<version>` section.

   - Its heading names the commit the notes were written at, `HEAD` of step 1 (`git rev-parse --short HEAD`):
     `## Unreleased (1375b08)`. Set it on every run, also when nothing else changes. `release.sh` stops if Users can
     see a change since that commit, or the commit is not on the branch, so the notes are written again.
   - `## Unreleased (<commit>)` is always the first `## ` section. Only it is written; `## v<version>` sections are released
     and never changed.
   - **Run again** (the section is there): bring it in step with the range. Keep the existing lines and their
     wording (the Dev may have edited them), add what is missing, remove lines whose change is gone, move lines whose
     group is wrong.
   - The section ends at the next line starting with `## `, or at the end of the file. Use `###` and deeper inside
     it, never `##`.
   - Run `npx prettier --write CHANGELOG.md`.

5. **Suggested version.** End the reply (not `CHANGELOG.md`) with a `## Suggested version` section: `patch`,
   `minor` or `major`, the version it gives from `version` in `package.json`, and one line why.
   - `major`: anything under `### Breaking`. While the version is `0.x`, breaking is `minor` instead.
   - `minor`: anything under `### New`.
   - `patch`: only `### Changed` or `### Fixed`.
   - `No changes for Users.`: no release needed.
