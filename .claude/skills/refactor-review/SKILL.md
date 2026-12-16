---
name: refactor-review
description: Review git-tracked files for refactoring opportunities, one agent per file, and write a structured report per file to .dev/refactor/review/<path>.md. Read-only on code. Usage is /refactor-review [path]. Without a path it reviews every tracked file of the project; with a folder path it reviews the tracked files in that folder and its subfolders; with a file path it reviews that file.
argument-hint: "[path]"
---

# Refactor review

Usage: `/refactor-review [path]`

Each file is reviewed by its own agent, which writes one report. Code is never changed. A later
agent reads all reports together, merges duplicates, discards conflicting findings and plans the
work, so every report must follow the same structure.

This file is for the session that runs the command. The instructions for reviewing one file are
in `reviewer.md`, and the report's structure is in `report-template.md`, both beside this file.

**Output:** one report per file at `.dev/refactor/review/<workspace-relative path>.md` under the workspace
root, for example `.dev/refactor/review/src/user/merge.ts.md`. Reports live in the workspace root, never
inside a submodule.

## Selecting the files

All paths are relative to the workspace root, which is the top level of the repository the
command runs in.

| Invocation                  | Files                                                                                              |
| --------------------------- | -------------------------------------------------------------------------------------------------- |
| `/refactor-review`          | The output of `git ls-files` run at the workspace root: every tracked file, subfolders included.   |
| `/refactor-review <folder>` | The output of `git -C <folder> ls-files`, each prefixed with `<folder>/`. Subfolders are included. |
| `/refactor-review <file>`   | That one file. Review it yourself by following `reviewer.md`, without spawning an agent.           |

`git -C <folder>` makes the command work the same for a folder in the root repository and for a
folder inside a submodule. Submodule contents are only reviewed when the path points into the
submodule. If the path does not exist or holds no tracked files, say so and stop.

Then:

1. Check that reports are ignored: `git check-ignore -q .dev/refactor/` at the workspace root. If
   they are not, tell the user to add `.dev/` to `.gitignore`, and go on.
2. Drop the entries that are not files of their own: submodules and symlinks (modes `160000`
   and `120000` in `git ls-files -s`). They get no report.
3. Drop the files that already have a report, whatever its status or content. This makes an
   interrupted run safe to start again. Filter the list with `find` over `.dev/refactor/review/`, at the
   workspace root, in one command; for a folder, replace `git ls-files` with the folder's
   command from the table above:

   ```bash
   comm -23 \
     <(git ls-files | sort -u) \
     <(find .dev/refactor/review -type f -name '*.md' 2>/dev/null | sed -e 's|^\.dev/refactor/review/||' -e 's|\.md$||' | sort -u)
   ```

   A missing `.dev/refactor/review/` gives an empty list, so every file is kept. To review a file again,
   delete its report first.

4. Write the report yourself, without an agent, for files that are not reviewable by their name
   alone: lockfiles, binaries, images, fonts and snapshots. Such a report has `status: skipped`
   and a one-line `skip_reason` (see "Skipped files" in `report-template.md`). Other reasons to
   skip a file, such as generated code, need a look inside and are left to the file's agent.
5. Ask the user for the scope, every time, however few files remain, and wait for the answer
   before spawning any agent. Only the single-file invocation skips the question. Use the
   AskUserQuestion tool, with the header `Scope`:
   - The question says how many files remain, how many were dropped in steps 2 to 4 and why,
     that each file gets its own agent, and, if more than 50 remain, that this is over the
     limit of 50.
   - The options are narrower scopes first, then all of them, each with its file count in the
     label and one line on what it holds: the folders that hold most of the remaining files
     (e.g. `Only src/ (31 files)`, `src/ and test/ (36 files)`), and last `All <n> files`.
     Leave out an option that would hold the same files as another.
   - Review only the files of the chosen scope. For an answer the user wrote themselves, work
     out the files it means, and ask again if that is not clear.
6. Spawn one agent per remaining file, in parallel batches. An agent starts without this skill,
   so give each one:
   - the workspace-relative path of its file and the absolute path of the workspace root;
   - the absolute paths of `reviewer.md` and `report-template.md` in this skill's folder;
   - the instruction to read both, follow `reviewer.md` for that one file, and write the report.

   Agents do not need each other's output.

7. When all agents have finished, report the totals: files with findings, clean files, skipped
   files (yours and the agents') and failures. Do not summarise the findings themselves.
