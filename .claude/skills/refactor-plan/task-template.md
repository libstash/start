---
id: <NNN>
title: <imperative, under 80 characters>
findings:
  - <every finding id this task comes from>
category: <duplication | complexity | naming | dead-code | typing | layering | testability | migration | other>
effort: <S | M | L>
risk: <low | medium | high>
needs_approval: <true | false>
wave: <n>
depends_on:
  - <ids of tasks that must land first, or leave the list empty>
touches:
  - path: <workspace-relative path of every file the task edits or creates>
    blob: <git hash-object of the file when planned; "new" for a file to create>
---

# <NNN>: <title>

## Before starting

The `blob`s and line numbers are from planning time. Tasks in `depends_on` change some of these
files first, so a different blob is expected there: find the code by its function or symbol
name, not by line. A file that changed for any other reason: re-read the cited code and adjust
the steps, or stop and report that the task is out of date.

## Goal

Why, in two or three sentences: the problem it removes and what the code looks like afterwards.

## Approval

Only when `needs_approval` is true: the contract that changes (CLI flag, file format, export,
...) and each question the user must answer, with the recommended answer and the alternatives.
Each question is followed by its own answer line, left open:

**Answer:** _open_

The task's file name then starts with `!` (`!NNN-<slug>.md`). The user replaces each `_open_`
with the answer and removes the `!` from the file name; only then can the task be carried out.
When the answer changes the steps (another module, another name), the steps are read in the
light of the answer.

Otherwise "Not needed."

## Steps

Numbered, concrete steps: which function in which file, what moves where, what is renamed to
what, which callers change. Cite `path:line` as of the blobs above.

## Behaviour to preserve

What must work exactly as before, and the tests that cover it (file and case numbers, e.g.
`test/user.test.ts` c12). If nothing covers it, step 1 adds a test that pins it.

## Done when

- `npm test`, `npm run typecheck` and `npm run format:check` pass.
- <checks specific to this task, e.g. "no import of src/dev/ in src/user/">

## Notes

What the reviewers doubted ("Why it might be wrong"), merged findings that differ in detail, or
anything the executor should watch for. "None." when there is nothing.
