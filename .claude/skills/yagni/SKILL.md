---
name: yagni
description: Suggest a simpler version of the selected code (or the whole open file, if nothing is selected) that follows YAGNI, "You Aren't Gonna Need It". Only suggests; changes nothing until the user confirms. Usage is /yagni [path].
argument-hint: "[path]"
disable-model-invocation: true
---

# YAGNI

Usage: `/yagni [path]`

Look at a piece of code and suggest how to cut it down to what is needed today. **This command only suggests.** Never edit, write, delete or commit anything until the user has confirmed the suggestion in a later message.

## What to look at

Take the first of these that applies:

1. A `path` argument: that whole file.
2. The selection in the IDE (`ide_selection` in the context): only the selected lines. Read the file around it as needed to understand it.
3. The file open in the IDE (`ide_opened_file`) with nothing selected: the whole file.
4. None of these: ask which file to look at, and stop.

**Focus:** findings come only from the selection (or the file). Code elsewhere is never a finding of its own. But a suggestion may reach beyond it where it has to: simplifying a function can change its parameters and so its callers, removing an option can touch the type that declares it, in this file or another. Include those changes in the same suggestion, marked as follow-on changes, so the suggestion is complete and applies cleanly.

Read the code before judging it. To know whether something is used, search the repo for its callers (`grep`), rather than guessing. Follow the project's CLAUDE.md: what it documents as needed (a rule, a check, a field) is not a YAGNI candidate, however unused it looks locally.

## What counts as YAGNI

Things the code does or allows that nothing needs now, for example:

- Parameters, options, flags or config fields that no caller passes or sets.
- Abstractions with one implementation: an interface, factory, base class, generic or strategy used in one place.
- Exports, functions, types or branches that nothing uses.
- Handling for cases that cannot happen given the callers (defensive checks repeated in layers, impossible states).
- Hooks, extension points or "for later" code with no current user.
- Indirection: wrappers that only pass through, helpers called once that are clearer inline.
- Generality beyond what is used: a map for one key, a loop over one item, a config for one value.

Not YAGNI, leave alone: error handling for real failures (I/O, user input, network), what the Security model or another documented rule requires, tests, and code a test exercises on purpose.

## What to reply

1. **Findings**, most worthwhile first. For each: the location as a link (`[file.ts:42](src/file.ts#L42)`), what is not needed, and the evidence (e.g. "no caller passes `opts.retry`; grep finds only the definition").
2. **Suggested code**: for each finding, the current code and the proposed code as short snippets, or one combined diff for the whole selection when that is clearer. Keep behaviour the same for every current caller; say so explicitly where it matters. Show the follow-on changes outside the selection (callers, declarations, tests, other files) under the finding they belong to, each with its location.
3. **What it saves**: lines, concepts or files removed, in a sentence.
4. If nothing qualifies, say so plainly. Do not invent findings.
5. End by asking which suggestions to apply: all, some (by number), or none.

## After the user answers

Only then apply exactly the suggestions they confirmed, with the Edit tool, and nothing more. Update callers and tests the change needs, run `npm run typecheck` (and the tests, if `src/` or `test/` changed), and report the result. Do not commit.
