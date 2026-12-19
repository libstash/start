---
name: commit
description: Commit the current changes with git. The only way Claude may create a commit in this repo or its worktrees; started by the user typing /commit, optionally with free-text details (which repo or worktree, which files, what to say).
disable-model-invocation: true
argument-hint: "[staged] [details: which repo/worktree/submodule, which files, message hints]"
---

# Commit

Details from the user (may be empty):

> $ARGUMENTS

## The guard

`.claude/settings.json` sets `GIT_COMMITTER_DATE=never` for every command Claude runs, so anything that creates a commit fails with "invalid date format" (`git commit`, `merge`, `cherry-pick`, `revert`, `am`, `rebase`, `pull`, `stash`, `commit-tree`, and `dev:new`, `dev:update`, `dev:cascade`).

Only inside this skill, prefix each committing command with `GIT_COMMITTER_DATE=` (empty: git uses the current time). Never clear it any other way (`env -u`, `unset`) or outside this skill. The permission ends with the turn.

**Asked to commit without `/commit`** (free text, another skill, a plan step), or a commit fails with "invalid date format": do not commit or work around it, and reply with exactly this, nothing else about the commit:

> A commit was attempted but blocked by the guard. If you want to commit the changes, use `/commit`.

## Steps

1. **Repository.** Default: the current one (`git rev-parse --show-toplevel`). A worktree, submodule or nested repo named in the details: use `git -C <path>` for every command (`git worktree list`, `git submodule status`). Several named: one commit each, in order; a submodule pointer in the outer repo only if asked. A name that matches nothing or several things: ask. Never `git checkout`/`git switch`.

2. **Look.** `status --short`, `diff --cached`, `diff`, `log -5 --format='%s%n%b---'`.
   - Commit all changes to tracked files, staged or not (`git add -u`, or `git commit -a`). Untracked files only if named or clearly part of the change (say which; `git add` them).
   - "staged" in the details: commit only what is staged, and leave the rest as it is. Nothing staged: say so and stop.
   - Files named in the details limit the commit to them (`git commit -- <paths>`).
   - Leave out, and mention: secrets, large generated files, scratch files or logs that do not belong.
   - Merge in progress: check for conflict markers (`git diff --check`), then `GIT_COMMITTER_DATE= git commit --no-edit`.
   - Nothing to commit: say so and stop.

3. **Commit**, in the style of the log: imperative subject of about 70 characters (`<base>/<layer>: ...` on a layer branch); a body wrapped at 72 saying what and why, a list for separate changes; the attribution trailer from the system reminder last.

   ```sh
   GIT_COMMITTER_DATE= git -C <repo> commit -F - [-- <paths>] <<'EOF'
   Subject

   Body.

   Co-Authored-By: ...
   EOF
   ```

   Never `--amend` a pushed commit, `--no-verify`, or push. A hook rejects it: show the output and stop.

4. **Report** per repository: path and branch, `git log -1 --oneline`, what was left out and why, and `git status --short` if anything is still uncommitted.
