---
name: refactor-apply
description: Carry out the tasks /refactor-plan wrote to .dev/refactor/plan/, one after another in the current session, and stop with a question whenever a task needs an answer, is out of date, or breaks the tests. Changes code, never commits. Usage is /refactor-apply [path] [NNN[,NNN...] | wave <n> | all]. Without a selector it does the next task that is ready. Use after /refactor-plan, when asked to apply, implement or carry out refactor tasks.
argument-hint: "[path] [NNN[,NNN...] | wave <n> | all]"
---

# Refactor apply

Usage: `/refactor-apply [path] [selector]`

Carries out the tasks of a plan written by `/refactor-plan`, **in sequence, in this session**,
without spawning agents. Whenever something needs the user (an approval question, a task that
is out of date, a failing test, a step that is unclear), it **stops and asks with
`AskUserQuestion`**, and goes on with the answer. It never guesses past a question.

## Arguments

`path` picks the plan, as given to `/refactor-plan`: none means `.dev/refactor/plan/`,
`src/dev` means `.dev/refactor/plan/src/dev/` (`<out>`). An argument that is a selector is not
a path.

| Selector       | Tasks                                                   |
| -------------- | ------------------------------------------------------- |
| _(none)_       | The next task that is ready (see Order), only that one. |
| `NNN[,NNN...]` | Those tasks, in plan order, whatever their wave.        |
| `wave <n>`     | Every task of wave `n` that is not done.                |
| `all`          | Every task that is not done, wave by wave.              |

If `<out>` has no `plan.md`, say so and stop; suggest `/refactor-plan <path>`.

## Progress

Progress is kept in `<out>/applied.md`, a table written by this command only, one row per task
it has handled:

```
| task | status | date | note |
| ---- | ------ | ---- | ---- |
| 001 | done | 2026-11-18 | |
| 004 | skipped | 2026-11-18 | user: out of date, replan |
```

Statuses: `done`, `skipped` (by the user's answer, with the reason), `reverted`. A task is
**done** only with a `done` row. Task files are not edited, except as in step 2 below.

## Order

A task is **ready** when:

- it has no `done` row;
- every task in its `depends_on` is `done` (a `skipped` or `reverted` one blocks it: ask whether
  to go on anyway, skip it too, or stop);
- its file name has no `!`, or the `!` can be resolved now (step 2).

Tasks run in plan order: by wave, then by the order in `plan.md`. A selected task that is not
ready because of `depends_on` is reported, with the tasks it waits for; ask whether to run those
first, skip it, or stop.

## Before the run

1. Read `plan.md`, `applied.md` (if any) and `CLAUDE.md`. Work out the tasks to run, and list
   them to the user in one line each (`NNN title`) before starting.
2. Run `git status --porcelain`. If there are changes that no `done` task of this plan explains,
   ask whether to go on (they will be mixed with the refactor's changes), or stop so the user
   can commit or stash them first.

## For each task

1. **Read the task file completely**, then the code it cites (by function or symbol name; line
   numbers are from planning time).

2. **Approval.** If the file name starts with `!`:
   - Ask each question of its "Approval" section that is still `**Answer:** _open_` with
     `AskUserQuestion`: the question as the task states it, the recommended answer first and
     marked "(Recommended)", the alternatives as further options. Up to four questions per call.
   - Write each answer into its `**Answer:**` line, then remove the `!` from the file name
     (`git mv` is not needed: the plan is not tracked; use `mv`).
   - An answer of "do not do this": mark the task `skipped` with that reason, and go on.
   - Read the steps in the light of the answers.

3. **Check it is up to date.** For each `touches` entry, compare `blob` with
   `git hash-object <path>` (`new`: the file must not exist yet). A different blob is expected
   when a `done` task in `depends_on` touched the file. Otherwise, or when the code a step cites
   is gone or looks different: ask whether to adapt the steps (say how), skip the task, or stop.

4. **Back up** every existing file in `touches` to `<out>/.backup/<NNN>/<path>`, and note the
   `new` ones. This is what a revert puts back; the work is never committed, so there is no
   other way back.

5. **Do the steps**, in order. Only the files in `touches` are changed. When a step needs a file
   outside `touches`, is unclear, or the code does not match it: stop and ask (adapt as
   proposed / skip the task / stop the run). A bug found on the way is not fixed: add it to
   `<out>/issues.md` under "Found while applying", with `path:line`, and go on.
   - "Behaviour to preserve" without a covering test: the first step adds a test that pins the
     current behaviour, and it must pass **before** the code is changed.

6. **Check.** Run `npx prettier --write` on the touched files under `src/` and `test/`, then
   `npm test`, `npm run typecheck` and `npm run format:check`, and the task's own "Done when"
   checks. Give `npm test` a timeout of several minutes.
   - All pass: go to 7.
   - Something fails: look for the cause first. If it is a slip in this task's change, fix it
     and check again, at most twice. If it is not, or it still fails, show the failure (case,
     assertion, the relevant output) and ask: fix it as proposed / revert this task / stop with
     the change left in place.
   - **Revert** puts the backed-up files back, deletes the `new` ones, and marks the task
     `reverted`.

7. **Record** the task as `done` in `applied.md`, delete `<out>/.backup/<NNN>/`, and give one line:
   `NNN done: <what changed, in a few words>`. Then the next task.

When a question is answered with "stop", end the run at once and report.

## After the run

- If any task changed `src/` or `package.json`, run `npm run test:all` once (it includes
  `test:pack`, which is slower and may need the network) and report the result.
- Report in a few lines: the tasks done, skipped and reverted; the tasks now ready; new entries
  in `issues.md`; and `git status --short` of the files changed. Do not repeat the diffs.

## Rules

- **In sequence, in this session.** No agents, no worktrees, no parallel tasks.
- **Ask, never guess.** Every stop is an `AskUserQuestion` with concrete options, the
  recommended one first. The question says which task and which step it is about, as the user
  may see only the dialog.
- **Refactoring only.** A task keeps behaviour; bugs go to `issues.md`.
- **Never commit**, never `git stash`, `git checkout` or `git reset` files: the user reviews the
  diff and commits with `/commit`. Only the backups in `<out>/.backup/` undo a task.
- Never change files of `.worktrees/`, base or feature branches.
