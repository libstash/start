---
name: refactor-plan
description: Read the reports /refactor-review wrote to .dev/refactor/review/, merge duplicates, discard wrong or conflicting findings, and write one task file per change plus an ordered plan to .dev/refactor/plan/. Read-only on code. Usage is /refactor-plan [path]. Without a path it plans all reports; with a folder or file path it plans only the reports of the files under that path. Use after /refactor-review, when asked to plan or turn the refactor findings into tasks.
argument-hint: "[path]"
---

# Refactor plan

Usage: `/refactor-plan [path]`

Turns the per-file reports of `/refactor-review` into tasks. The session that runs the command
does the work itself, in one context, without spawning agents: one reader that sees every report
is what finds duplicates and contradictions across files. Code is never changed.

## Scope

`path` is a workspace-relative path, as given to `/refactor-review`: a folder (`src/dev`) or a
file (`src/user/merge.ts`). A trailing slash makes no difference.

| Invocation              | Reports read                         | Output folder (`<out>`)      |
| ----------------------- | ------------------------------------ | ---------------------------- |
| `/refactor-plan`        | `.dev/refactor/review/**/*.md`       | `.dev/refactor/plan/`        |
| `/refactor-plan <dir>`  | `.dev/refactor/review/<dir>/**/*.md` | `.dev/refactor/plan/<dir>/`  |
| `/refactor-plan <file>` | `.dev/refactor/review/<file>.md`     | `.dev/refactor/plan/<file>/` |

If no report matches, say so and stop; suggest `/refactor-review <path>`.

With a path, the scope limits **which findings are planned**, not what they may touch: a task keeps
every file its findings list in `touches`, also outside the path. Reports outside the path are
not read, so say in `plan.md` that duplicates across the scope's border were not merged, and list
the outside files the tasks touch, so the Dev can check them against other plans.

**Output**, all in `<out>`:

| File             | Holds                                                                             |
| ---------------- | --------------------------------------------------------------------------------- |
| `verdicts.md`    | Every finding id with its verdict and a one-line reason.                          |
| `NNN-<slug>.md`  | One task per change, following `task-template.md` beside this file.               |
| `!NNN-<slug>.md` | A task that waits for the user's answers in its "Approval" section (see step 6).  |
| `plan.md`        | The tasks in order, in waves, with the ones that need the user's approval first.  |
| `issues.md`      | The "Not refactoring" bullets of all reports, deduplicated: bugs, gaps, security. |

## Size limit

This works while the reports fit in one context with room to spare: up to about 400 KB of
reports (`cat` them through `wc -c`). Above that, stop and tell the user, and propose planning
one folder at a time with a path.

## Steps

1. **Start clean.** If `<out>` holds files directly in it (subfolders are other scopes' plans,
   leave them alone), ask the user whether to replace them, and stop on no. Never edit tasks of
   an earlier run in place.

2. **Drop stale reports.** For each report in scope, compare its `blob` with
   `git hash-object <file>`. A report whose file changed or no longer exists is left out, and
   listed in `plan.md` under "Not planned" with the reason, so the user can delete it and review
   the file again. Reports with `status: clean` or `skipped` hold no findings; only count them.

3. **Read all remaining reports in scope completely**, plus `CLAUDE.md` and the docs it points to
   (`.dev/docs/ideas.md`). Do this before deciding anything.

4. **Give every finding a verdict**, written to `verdicts.md` as a table
   (`id | verdict | reason`):

   | Verdict         | When                                                                                                                                                                                      |
   | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `keep`          | The finding stands on its own and is worth doing.                                                                                                                                         |
   | `merged:<task>` | It is the same change as other findings (e.g. several reviewers proposing one shared helper). All go into one task, which lists every id.                                                 |
   | `discard`       | Its evidence does not hold, its "Why it might be wrong" convinces, it goes against CLAUDE.md (a documented decision, a Known gap, the layering of `src/`), or the cost is above the gain. |
   | `conflict`      | It contradicts another finding. Keep the better one and give this one `conflict`, naming the other; or discard both when neither is clearly right.                                        |
   | `decision`      | It is worth doing but changes a contract (`needs_approval`) or needs a choice only the user can make. It still gets a task, marked for approval.                                          |

5. **Check the evidence of what is kept.** For every finding that is not discarded, open the
   lines it cites in the current code (only those lines and what is needed around them, not
   whole folders). A finding whose evidence does not hold is changed to `discard`.

6. **Write the tasks**, one file per change, following `task-template.md`. Numbered `001`,
   `002`, ... in plan order. A task must be doable by an agent that has read neither the
   reports nor this conversation: name files, functions and lines, and spell out the steps.
   Split a finding into two tasks when its parts can land on their own; join findings into
   one task when they cannot.
   - A task with `needs_approval: true` is named `!NNN-<slug>.md`, and every question in its
     "Approval" section has an `**Answer:** _open_` line (see `task-template.md`). It cannot be
     carried out until the user has filled in every answer and removed the `!` from the file
     name. The same holds for every task whose `depends_on` reaches such a task.
   - In `depends_on` and `plan.md`, refer to tasks by number (`"012"`), never by file name, so
     the references stay valid when the `!` is removed.

7. **Order them** in `plan.md`:
   - First, the `!` tasks, each with its questions, the recommended answers, and the tasks that
     wait for it through `depends_on`. Say how to unblock one: fill in each `**Answer:**` in the
     task's "Approval" section, then remove the `!` from its file name.
   - Then waves: a task comes after every task in its `depends_on`; tasks of one wave touch
     no file in common, so they could run in parallel. Within a wave, low risk first.
   - `depends_on` also names the earlier task that last touches the same file, not only logical
     prerequisites, so a task run on its own knows which changes to expect.
   - Then "Not planned": stale reports and the counts per verdict, pointing to `verdicts.md`.
   - With a path: the scope, and the files outside it that tasks touch (see Scope).

8. **Write `issues.md`**: every "Not refactoring" bullet of the read reports, duplicates merged,
   each with the report it came from and its `path:line`. Leave out what CLAUDE.md already
   lists as a Known gap, and say so in one line at the end.

9. **Report** in a few lines: the scope, findings read, the counts per verdict, the number of
   tasks and waves, the tasks waiting for approval, and the paths of `plan.md` and `issues.md`.
   Do not repeat the tasks.

## Rules

- **Refactoring only.** A task keeps behaviour. Bugs go to `issues.md`, never into a task.
- **Every finding in scope gets exactly one verdict**, and every task lists the finding ids it
  comes from. `verdicts.md` must account for all of them.
- **Tests are the safety net.** A task whose behaviour is not covered by a test gets "add a
  test that pins the current behaviour" as its first step.
- **Never commit**, and never change code: this command only writes under `<out>`.
