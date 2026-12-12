---
name: refactor-verify
description: Check every task /refactor-apply marked done in .dev/refactor/plan/ — that its steps really landed, its "Done when" checks hold and its findings' problems are gone — and rate the quality of the resulting code. Works on the current code only, never on git history. Read-only on code. Usage is /refactor-verify [path] [NNN[,NNN...] | wave <n> | all]. Without a selector it verifies every done task. Use after /refactor-apply, when asked to verify, check or evaluate applied refactor tasks.
argument-hint: "[path] [NNN[,NNN...] | wave <n> | all]"
---

# Refactor verify

Usage: `/refactor-verify [path] [selector]`

The last step after `/refactor-review`, `/refactor-plan` and `/refactor-apply`. For each task that
`/refactor-apply` recorded as `done`, it answers two questions:

1. **Was it done?** Every step landed, the "Done when" checks hold, the behaviour to preserve
   still works, and the findings' problem is gone.
2. **Was it worth it?** How good the touched code is now, measured and judged, set against the
   problem the task's findings describe.

**Only the current code is evaluated.** No git history, no diffs, no earlier versions of a file
(`git diff`, `git show`, `git log`, `git cat-file`, `git status` and the like are not used). What
the code was like before is known only from the task file and the review reports, as they
describe it; the verdict is whether the current code still shows that problem, and how good it is
on its own.

The session that runs the command does the work itself, in sequence, without spawning agents.
**Code is never changed**: this command only writes `<out>/verified.md`. It does not ask
questions while it runs; what it finds goes into the report.

## Arguments

`path` picks the plan, as for `/refactor-apply`: none means `.dev/refactor/plan/`, `src/dev`
means `.dev/refactor/plan/src/dev/` (`<out>`). An argument that is a selector is not a path.

| Selector       | Tasks verified                                |
| -------------- | --------------------------------------------- |
| _(none)_/`all` | Every task with a `done` row in `applied.md`. |
| `NNN[,NNN...]` | Those tasks, in plan order.                   |
| `wave <n>`     | Every `done` task of wave `n`.                |

If `<out>` has no `applied.md`, or no selected task is `done`, say so and stop; suggest
`/refactor-apply <path>`. A selected task that is not `done` is listed in the report as "not
applied" and not verified.

## Several tasks on one file

Several tasks often touch one file, and the current file holds all of them, so a later task may
have changed what an earlier one did. Verify each task against its own steps, and when a later
`done` task explains a difference, it is not a failure: note the task number. Judge quality per
task only for the part of the code that task is about.

## Before the run

1. Read `plan.md`, `applied.md`, `issues.md` (if any) and `CLAUDE.md`. List the tasks to verify,
   one line each (`NNN title`).
2. Run the project's checks once, for all tasks: `npm test` (a timeout of several minutes),
   `npm run typecheck`, `npm run format:check`. Keep the results; on a failure, keep the failing
   cases and the relevant output.

## For each task

1. **Read the task file completely**, including the answers of its "Approval" section, and the
   review reports of its `findings` (`.dev/refactor/review/<file>.md`), if they still exist.

2. **Steps.** For every step, find in the current code what it asked for (by function or symbol
   name): the move, the rename, the removed duplicate, the changed callers. Search the whole
   repository for leftovers: old names, the old copy of moved code, callers still using the old
   path (`grep -rn` over `src/`, `test/`, `packages/`, docs). Mark each step `done`, `partial`
   (say what is missing) or `missing`.

3. **Done when.** Check each of its bullets: the shared checks from "Before the run", plus the
   task's own checks, run or read as they say.

4. **Behaviour to preserve.** The tests it names exist and pass. If step 1 of the task was to add
   a pinning test, that test is there and covers what it says. Read the current code the task
   is about for what the task says must stay the same (messages, exit codes, file formats, order
   of operations, error handling, exported names) and check it is so. Each mismatch is a finding,
   with `path:line`.

5. **Findings.** For each finding id, the problem its report describes is gone from the current
   code. If it is only reduced, say what is left.

6. **Rules.** The rules of `CLAUDE.md` hold in the touched files, in particular the layering of
   `src/` (`src/user/` and `src/shared/` never import from `src/dev/`; `src/shared/` never imports
   from `src/user/`).

7. **Quality of the current code**, for the code the task is about in its touched files:
   - **Measured**: lines of code (no blanks or comments), functions, the longest function in
     lines, the deepest nesting, exported names, imports, and duplicated blocks of five or more
     lines within or across the touched files. Count with a short script in the scratchpad, or
     by hand for a small file; say how.
   - **Judged**, one score each from `1` (poor) to `5` (excellent), with one line of reason:
     **readability** (names, flow, comments), **duplication**, **cohesion** (one job per
     function and module), **coupling** (what depends on what), **testability**, and
     **consistency** with the rest of the codebase.
   - A number alone proves nothing: more lines can be clearer code. Judge by reading, and use the
     numbers as evidence.
   - **New problems**: anything the change introduced that a reviewer would flag now, such as
     an indirection with one caller, a helper with a vague name, a parameter only one caller
     uses. Each with `path:line`.
   - **Verdict on the change**, weighing the finding's problem (as the report describes it)
     against the code now: `worth it`, `neutral` (correct, but the code is not clearly better
     than the report's description of it), or `not worth it` (new problems or indirection
     outweigh the gain: say why).

8. **Status of the task:**

   | Status      | When                                                                                     |
   | ----------- | ---------------------------------------------------------------------------------------- |
   | `verified`  | Every step done, every check passes, behaviour kept, findings' problems gone.            |
   | `partial`   | Some steps are `partial` or `missing`, or a finding's problem is only reduced.           |
   | `failed`    | A check of this task fails, or most steps are missing.                                   |
   | `regressed` | Behaviour changed, the layering rules are broken, or the new problems outweigh the gain. |

   Give a task the worst status that applies.

## Report

Write `<out>/verified.md` (replace an earlier one; it says when it was made):

```
---
verified: <YYYY-MM-DD>
scope: <path or "all">
checks: { test: pass|fail, typecheck: pass|fail, format: pass|fail }
---

# Refactor verification

| task | title | status | quality | verdict |
| ---- | ----- | ------ | ------- | ------- |
| 001 | ... | verified | 4.2 | worth it |

## Overall
Totals per status and verdict; the measured numbers for all touched files together; the
weakest dimensions across tasks; what to do next, most important first.

## 001: <title>
- **Steps:** 1 done, 2 partial (<what is missing>), ...
- **Done when:** each bullet, pass or fail
- **Behaviour:** tests run; mismatches found, with path:line, or "none"
- **Findings:** <id>: gone | reduced (<what is left>)
- **Rules:** "hold", or what is broken, with path:line
- **Measured:** | metric | value |
- **Judged:** readability 4 (<reason>), duplication 5 (...), ... — average
- **New problems:** with path:line, or "none"
- **Verdict:** <worth it | neutral | not worth it>, one or two sentences
```

`quality` in the table is the average of the judged scores. Then report to the user in a few
lines: the counts per status and verdict, the tasks that are not `verified` with the reason in a
few words, failed checks, and the path of `verified.md`. Do not repeat the per-task sections.

## Rules

- **Read-only on code.** Only `<out>/verified.md` and files in the scratchpad are written. Nothing
  is fixed, reverted or reformatted, not even a failed check: report it, and suggest
  `/refactor-apply <NNN>` again, a new task, or a revert by the user.
- **Evidence for every claim**: `path:line`, a command and its result, or a quoted test case.
  "Looks fine" is not a result.
- **Bugs found on the way** are not this command's business: add them to `<out>/issues.md` under
  "Found while verifying", with `path:line`, unless they are already there.
- **Do not change `applied.md`** or the task files; the statuses there are `/refactor-apply`'s.
- **Current code only.** No git history or diffs: a claim about the past comes from the task file
  or a review report, and says so.
- **Never commit**, never `git stash`, `git checkout` or `git reset`. Never touch `.worktrees/`,
  base or feature branches.
