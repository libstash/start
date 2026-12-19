---
name: tune-context
description: Tune a context (files an AI agent reads) against cases in .tune-context/<context>/ - each case one intent, several User wordings of it, and criteria for a good answer. Use when the user types /tune-context, or asks to create, load, edit or tune a tune-context case. Usage is /tune-context new <context>[/<case>], /tune-context load <context>[/<case>], /tune-context <context>/<case> to run a case (or just /tune-context with its .case.yaml open in the IDE), or /tune-context promote <context>/<case> [NNN].
---

# Tune context

A **context** is a folder of files an AI agent reads, `.tune-context/<context>/context/`. A **case** is one intent to tune it for, `.tune-context/<context>/<case>.case.yaml`: different User wordings of the intent (`prompts`), what a good answer does (`criteria`), what may change (`variables`), what each version aims for (`goals`). Several cases can share one context.

```
.tune-context/<context>/
├── context/              the files, copied in by hand; the baseline, never written by a run
├── <case>.case.yaml      one per case; the format is template.case.yaml, next to this file
├── promoted/             committed: <case>-<YYYY-MM-DD-HH-MM>.yaml, a copy of a promoted result
└── runs/<case>/          gitignored
    ├── result-NNN.yaml   one per round; the format is template.result.yaml, next to this file
    └── runner-context/NNN/   the version that round tested
```

`<context>` and `<case>`: kebab-case, `^[a-z0-9][a-z0-9-]*$`. The repo root is `git rev-parse --show-toplevel`. Never commit.

## Commands

The first word of the arguments:

| Command                            | Does                                                       |
| ---------------------------------- | ---------------------------------------------------------- |
| `new <context>[/<case>]`           | Creates a context folder, and a case in it.                |
| `load [<context>[/<case>]]`        | Loads a case into this session, to refine it by talking.   |
| `[<context>/<case>]`               | Runs a case: see Run.                                      |
| `promote [<context>/<case>] [NNN]` | Takes a result's version into the context and the project. |

**No case named** (`/tune-context`, `/tune-context load`, `/tune-context promote [NNN]`): take the file open or selected in the IDE if it is a `.tune-context/<context>/<case>.case.yaml` (or a file in its `runs/<case>/`); else the loaded case; else ask. Say which case you took, in the first line.

## new

1. Check the names. Missing or not kebab-case: ask for one.
2. No `.tune-context/<context>/`: create it with an empty `context/`. With no `<case>` and the folder already there: say so and stop.
3. With `<case>`: `<case>.case.yaml` already there: say so and stop; never overwrite a case. Otherwise copy `template.case.yaml` (next to this file) to it.
4. Report, as steps for the user: copy the context files into `context/`; fill in the `TODO`s of the case; if the root `.gitignore` has no line for it, add `.tune-context/*/runs/` (give the line, do not edit `.gitignore`).
5. With `<case>`: load it, as `load` does.

## load

Makes one case the **loaded case** of this session.

1. No `<case>`: one `*.case.yaml` in the folder: take it; several: list them with their `description` and ask; none: offer `new <context>/<case>`. No folder: offer `new`.
2. Read the case file and list `context/`. Do not read `runs/`.
3. Check, and list what fails:
   - every `context` entry: `path` exists in the folder;
   - every selector in `variables`: the file exists; a heading exists and is unique (else give its parents: `#Parent/Child`); a line range is inside the file; a JSON pointer resolves;
   - prompt and criterion ids are kebab-case; `TODO`s left.
4. Summarise in a few lines: `description`; the context files with `from` (and `commit`); `variables`; the prompt ids, criterion ids, `goals`, `budget`, `judge`, `runs` / `rounds` / `plateau` / `recheck` / `timeout`; how many result files `runs/<case>/` has. Then ask what to change.

**While loaded**, a message about the case's prompts, criteria, goals, budget, variables, context files or settings is an edit to its file. Unsure whether a message is about the case: ask. Other work is done as usual; the case stays loaded.

- **The case file is the only state.** Write each agreed change at once, in place, keeping the user's other text and comments. Start each reply that edits it with `Case <context>/<case>:`, and say what changed.
- New wordings of the intent are new `prompts`, with a short kebab-case id from their gist. A different intent is a different case: offer `new <context>/<case>`.
- A criterion says what a good answer does, provable by a quote. Never invent one: ask what a good answer does.
- Check a selector, as in step 3, before writing it.
- Additions and changes need no confirmation; ask before removing prompts or criteria.
- The first edit while `runs/<case>/` has results: say once that runs compare only results with the same case and context, so the next run starts again from round 0.
- `load` of another case, or `new`, switches to it. Unclear after a context reset which case is loaded: ask.

## Run

You are the loop: run the reader, judge, keep or drop, write the next version. In this section `<dir>` is `.tune-context/<context>`, `<runs>` is `<dir>/runs/<case>`, and commands run from the repo root.

**Use only the skill's scripts** (next to this file): `round.sh` runs the reader calls, `result.py` finds the mutable parts of a version (`parts`), adds up the scores and writes the result file. Never write a script, helper or tool of your own, in `<runs>` or anywhere else, and never let a subagent write one. What a script would do and these do not: do it by hand, and tell the user at the end, as a candidate for a script next to the skill. In `<runs>`, write only what this section names: `runner-context/NNN/`, `tmp/` and `result-NNN.yaml`.

### Start

1. Check the case as `load` does (steps 1 to 3). Anything fails: say what, and stop.
2. The hash: `{ cat <dir>/<case>.case.yaml; cd <dir>/context && find . -type f | sort | xargs sha256sum; } | sha256sum`.
3. An interrupted round: delete `<runs>/tmp/` and every `runner-context/NNN/` without its `result-NNN.yaml`.
4. Read the top of each `result-NNN.yaml` (up to `changes:`), never the answers. Those with this `sha256`: none, round 0 comes next; some, the best of them is the best so far, their `change` / `kept` / `why` lines are the memory, and there is no new round 0.
5. Rounds in this call: round 0 if due, then up to `rounds` new versions. `NNN`: 3 digits, the next number after the largest in `<runs>`; `000` if there is none.

### A round

1. **The version.** `<runs>/runner-context/NNN/`. Round 0: a copy of `<dir>/context/`, unchanged: it evaluates the context as it is. Later rounds: see Next version. Then, before any reader call:

   ```bash
   python3 -I .claude/skills/tune-context/result.py parts <runs> NNN <start> <best> <mutable>... [--locked <locked>...]
   ```

   `<start>`: round 0 of this hash; `<best>`: the best so far (round 0: both `NNN`). `<mutable>` and `<locked>`: the case's `variables` (`all`, or each selector, quoted). It checks that nothing outside the mutable parts differs from the best version, and writes `<runs>/tmp/NNN-parts.json`: `words` (of the mutable parts) and `changes` (the new text of each part that differs from `<start>`). Exit 1: the version changed something else; rewrite it, and never run the reader on it.

2. **Run.** Write each prompt's text to `<runs>/tmp/<id>.prompt` (Write tool), then run all reader calls, with a Bash timeout above `timeout` x 2:

   ```bash
   .claude/skills/tune-context/round.sh <runs> NNN <count> <timeout>
   ```

   `<count>` and `<timeout>`: the case's `runs` and `timeout`.

   It runs every prompt `runs` times in parallel, each output one JSON object (valid YAML) in `<runs>/tmp/NNN-<id>-<run>.yaml` (`answer`, `commands`, `seconds`, `input_tokens`, `output_tokens`, `model`), and runs a failed call once more. Exit 1: show the `.err` of each `FAIL` line, stop the run, and report as in Stop.

3. **Judge** every answer against every criterion, before you think about the next version:
   - read the answer, and judge each criterion yourself: never by a script, a regex or a default; a criterion not judged is not passed;
   - pass only with a short quote from the answer that proves it; fail with why, in a few words; unsure: fail;
   - judge the answer as written, never by what the version meant to achieve; backticked text in a criterion is checked literally.

   Write the scores to `<runs>/tmp/NNN-scores.json`: `{"<id>-<run>": {"<criterion>": "pass \"quote\"" | "fail \"why\""}}`, every criterion for every answer.

   `judge: session` (default): you read each output and score it. `judge: agent`: one subagent (Agent tool) per round; give it the criteria, the rules above, the paths of the output files and the path of the scores file to write, nothing else (not the version, the change, `goals` or earlier rounds), and tell it to read every answer itself, write no script and no other file.

4. **Totals.** `python3 -I .claude/skills/tune-context/result.py totals <runs> NNN` checks the scores file and prints `passes`, `by_prompt`, `failing`. `words` is in `tmp/NNN-parts.json`.
5. **Keep or drop**, against the best so far. Round 0 of this hash: the best. Otherwise: over `budget.words`: dropped. **A close call** (`passes` differ from the best's, by at most `recheck`, default 2): run the version once more before deciding, as answers can vary by chance: `round.sh <runs> NNN <count> <timeout> <count + 1>` (the prompt files are still in `tmp/`), judge only the new outputs and add them to the scores file, then `result.py totals` again. Compare `passes` as the share of all checks (`passes` / total), as the best may have more or fewer answers: higher: kept; lower: dropped; `why` says it was rechecked. Equal: compare the two versions against `goals` (with `judge: agent`, a second subagent gets both versions' mutable parts and `goals`, not told which is new, and says which is better and why); fewer words breaks a remaining tie. `why`: one line.
6. **Write** `<runs>/tmp/NNN-meta.json`: `{"sha256", "judge", "change", "kept", "why"}`, with `change` null in round 0 (`words` and `changes` come from `tmp/NNN-parts.json`). Then:

   ```bash
   python3 -I .claude/skills/tune-context/result.py write <runs> NNN
   ```

   It writes `<runs>/result-NNN.yaml` (as in `template.result.yaml`) and prints the round's line. Then delete `<runs>/tmp/`. The result file is written last: it exists only for a complete round.

7. **Print** the line, with the round in this call: `round <n> (v<NNN>): <passes>, <words> words, kept|dropped; failing: ...`.

### Next version

Write the next version into `<runs>/runner-context/NNN/`: a copy of the best version so far, with **one change**:

- Read: the best version's mutable parts; the failing criteria with their counts and judge's reasons, and the relevant part of one or two failing answers (never whole passing answers); the memory (`change` / `kept` / `why` of this hash's rounds); `goals`; `budget`.
- One idea, maybe over several lines: for the criterion failing most; all passing: for a goal. Change what made the reader miss, keep what made the other criteria pass.
- State it first, as the round's `change`: what, and for which criterion or goal.
- Never a change already dropped for this hash: try another approach to the same criterion.
- Only inside what `variables` makes mutable (minus `locked`). Never write the prompts' specifics (their topic, names, expected answers) into it: it must work for any wording of the intent. Follow `goals`.
- Then `result.py parts` (step 1 of A round) checks that only the mutable parts changed.

### Stop

Stop after `rounds` new versions in this call, after `plateau` dropped rounds in a row, when all criteria pass in every answer and the case has no `goals`, or when a reader call failed twice. Then report:

- a table of this call's rounds: Round, Version, Passes, Words, Kept, Why / failing;
- the best version: its result file (link), `passes` and `words` against round 0 of this hash, `by_prompt`;
- the kept `change` lines in order; the criteria it still fails; why the run stopped;
- next: `/tune-context promote <context>/<case> <NNN>`, or the same run again for `rounds` more;
- anything you did by hand that a script next to the skill could do.

Keep your own context small: read an answer when you judge it, and only failing answers when you write a version; never read all of `<runs>` again. Never write to `<dir>/context/` or the case file during a run; one run per case at a time.

## promote

`/tune-context promote <context>/<case> [NNN]`. Nothing here happens without the user's yes, always asked with the AskUserQuestion tool: all the questions of steps 3 and 4 in one call (more than 4: the rest in the next call), each standing on its own (the case, `NNN`, the paths, what a yes writes), with the options `Yes, <what it does>` and `No` (`Change nothing.`).

1. The result: `result-NNN.yaml`, else the best with the current hash (as in Start).
2. Show its `passes` and `words` against round 0 of its hash, its `changes`, and where each file of the case's `context` would go.
3. Ask: copy the result to `<dir>/promoted/<case>-<YYYY-MM-DD-HH-MM>.yaml` (the time of the promote, `date '+%F-%H-%M'`; named by time, not by round, as round numbers start again once `runs/` is deleted) with `promoted: {at: <YYYY-MM-DD HH:MM>, by: <git user.name>}` added, and replace `<dir>/context/` with `<runs>/runner-context/NNN/`. Say that every case on this context then starts again from round 0.
4. Copy back, per `context` entry, each its own question, naming the file and what changes in it. `commit` set and `git diff --quiet <commit> -- <file of from>` fails: say so in that question. Each yes is done on its own, whatever the other answers. `from` a file: show `diff -u` of it and the new file, then write it there. `from` a `<file>:<line>`: show the `changes` text, and find where that text is made in the file, starting at the line (it may have moved); then make the change there, in the file's own form (e.g. a string array in code).
5. Report what was written where, what was declined, and that nothing was committed.
