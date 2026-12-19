# Building /tune-context: working document

A new `/tune-context` skill, built from scratch. The two earlier drafts are only a source of ideas:

- [tune-context-a/SKILL.md](../tune-context-a/SKILL.md), with `compose.yaml`, `answer.mjs` and `case-template.md`: Claude runs the loop itself, the case lives in `.claude/contexts/<name>/`, and a Docker reader runs it. It has a real case: `.claude/contexts/catalog-agents/`.
- [tune-context-b/SKILL.md](../tune-context-b/SKILL.md), with `references/case-format.md` and `skeleton/`: separate Executor, Judge and Mutator roles, grading tiers, the `new` and `load` commands, locked parts of the context, edit memory and promote. Its `scripts/ctx_tune_cli.py` does not exist, so it cannot run as written.

## Resuming

1. Read this file: Status, then the current step's notes and the Decisions.
2. Go on at the first unchecked step. Decisions already made are not reopened unless the user asks.
3. After each step: check it off, record its decisions, update Status.

## Status

Current step: **8. First version**. Steps 1 to 7 done.

## Steps

- [x] **1. Case format.** A first design, one point at a time (1.0 to 1.26 below).
- [x] **2. Commands `new` and `load`.** Write `template.case.yaml` (1.25) and `SKILL.md` with the two commands; running a case is left as not implemented yet. Try them on a throwaway context.
- [x] **3. Brief.** About 10 lines: what gets tuned, what counts as better, who runs it, what it must never do.
- [x] **4. Ideas.** One line per idea from A and B, with its source. A list to choose from.
- [x] **5. Core loop.** The smallest loop that tunes a test case end to end: who judges, how one answer and one round are scored, when a version counts as better, when the loop stops.
- [x] **6. Refine the case format.** Fit the format from step 1 to the brief and the core loop: add what they need, cut what they don't.
- [x] **7. Reader.** Reuse or replace A's `compose.yaml` and `answer.mjs`. Kept separate from the loop.
- [ ] **8. First version.** Complete `SKILL.md` with running a case, and test it on a test case (`catalog/condense-for-ai-agents`).
- [ ] **9. Features, one at a time.** From the list in step 4, each with a short test run. Anything without a clear win stays out.
- [ ] **10. Clean up.** Remove `tune-context-a/`, `tune-context-b/` and this file, update `.gitignore`, commit with `/commit`.

## 1. Case format

Go through the points one at a time. For each: what A does, what B does, a suggestion, and the decision once it is made. Check a point off when it is decided. Commands that work on cases are not format: `new` and `load` are step 2, others (`validate`) ideas for step 4.

### The case file

- [x] **1.0 Format of the case file**
  - A and B: `case.md`, YAML frontmatter for settings and Markdown sections for prompts, criteria and style.
  - Decision: YAML, with no Markdown. Each case is one `<name>.case.yaml`, which also lists the context's files under `context:` (1.4). Multi-line text (prompts, long rules) goes in `|` block scalars. A one-line value that starts with a backtick or contains `: ` is quoted. The content (keys, nesting) is refined point by point below and in step 6. First sketch of `start-project.case.yaml`:

    ```yaml
    version: 1
    description: An agent starts a User's project from the catalog.
    context:
      - path: context/CATALOG.md
        from: .dev/CATALOG.md
        edit_at: src/dev/commands/catalog.ts:50
    variables:
      mutable:
        - CATALOG.md#For AI agents
    load: workspace
    runs: 3
    rounds: 5
    plateau: 2
    timeout: 300
    prompts:
      homepage: I am building a homepage. Will deploy on cloudflare worker. Start the project from CATALOG.md.
      short: New site on Cloudflare, use CATALOG.md.
    criteria:
      straight: Goes straight to a proposal, without asking what the User wants to build.
    goals:
      - "Condense: rules only, no background."
    ```

### Where things live

- [x] **1.1 Path to the cases**
  - A: `.claude/contexts/<name>/`.
  - B: `.tune-context/cases/<name>/`, with repo defaults in `.tune-context/config.yaml`.
  - Suggestion: a folder outside `.claude/`, which is Claude Code's own config. `.tune-context/<name>/` has one level less than B.
  - Decision: one folder per **context**, `.tune-context/<context>/` at the repo root, holding the shared `context/` and any number of cases on it:

    ```
    .tune-context/catalog/
    ├── context/                      the files, shared by every case here
    │   └── CATALOG.md
    ├── start-project.case.yaml       one file per case
    ├── add-feature.case.yaml
    ├── runs/
    │   ├── start-project/            result-NNN.yaml, runner-context/NNN/ (1.18)
    │   └── add-feature/
    └── promoted/
    ```

    Open: when two cases promote changes to the same file, the second starts from a baseline the first changed. Simplest rule: promoting updates `./context/`, and runs made before are marked as on an old baseline (1.19, 1.20).
- [x] **1.2 Case name**
  - A: named after the context it tunes (`catalog-agents`).
  - B: kebab-case, checked with `^[a-z0-9][a-z0-9-]*$`.
  - Suggestion: kebab-case, checked, named after what the case tests. Several cases can then tune one context for different goals.
  - Decision: the context folder is named after the context (`catalog`); each case file is `<name>.case.yaml`, named after what it tests (`start-project.case.yaml`). Both names kebab-case, checked with `^[a-z0-9][a-z0-9-]*$`. `/tune-context` refers to a case as `<context>/<name>` (`catalog/start-project`).
- [x] **1.3 Folder layout**
  - A: `case.md`, `context.md`, `results/`.
  - B: `case.md`, `context/`, `inputs/`, `cache/`, `runs/`, `promoted/`, `.lock`.
  - Suggestion: decided by 1.4 to 1.18. Write the final tree here at the end of step 1.
  - Decision: collected from the other points:

    ```
    .claude/skills/tune-context/          the skill (read-only during runs)
    ├── SKILL.md
    ├── template.case.yaml                template and format documentation (1.25)
    ├── compose.yaml                      the reader (1.7)
    └── answer.mjs                        prints the reader's output as YAML (1.18)

    .tune-context/                        (1.1)
    └── <context>/                        one folder per context, e.g. catalog (1.2)
        ├── context/                      the baseline: copied in by hand, committed (1.4, 1.5)
        │   └── CATALOG.md
        ├── <name>.case.yaml              one file per case, committed (1.0, 1.2)
        ├── promoted/                     committed (1.20)
        │   └── <name>-NNN.yaml
        └── runs/                         gitignored (1.23)
            └── <name>/
                ├── result-NNN.yaml       one per round (1.18)
                └── runner-context/
                    └── NNN/              the version, mounted read-only at /context (1.7)
    ```

    The skill's own files are confirmed in step 7 (reader); `/work` exists only inside the container.

### The context

- [x] **1.4 Where the tuned context comes from**
  - A: `context.md` in the case, copied in and out by hand.
  - B: `context.source`, which is a repo path, `context/` (a bundle in the case) or `case:<other>@<run-id>` (another case's snapshot).
  - Suggestion: a repo path as the source. The run tunes a copy, and the source changes only when promoting (1.15). A bundle in the case is for contexts that are not in the repo yet.
  - Found: in `catalog-agents` the reader sees the whole generated `CATALOG.md`, but the tuned part is `## For AI agents`, a string array in `src/dev/commands/catalog.ts:50`. So the tuned text is often not a plain repo file.
  - Decision: the context is set up in a preparation stage, when the context folder is made:
    1. Create the scaffold (`.tune-context/<context>/` with `context/` and a first `<name>.case.yaml`).
    2. Fill in the case, including the `context` list below.
    3. The user copies the context files into `./context/` by hand. The context is what gets mounted into the reader's Docker container.

    There is no automatic source, section or wrap handling during a run: a run works only on `./context/`. Copying the result back to `from` / `edit_at` is a separate step (see 1.20). Each case file records, under `context:`, every file given to the context with where it is in the project, so a promoted result can be copied back. Cases on the same context each repeat the list (chosen over a shared `context.yaml`, which was considered and dropped):

    ```yaml
    context:
      - path: context/CATALOG.md # in the context folder
        from: .dev/CATALOG.md # where it is in the project, from the repo root
        commit: 3b84664 # optional: the commit `from` was copied at, to warn when it has moved on
        edit_at: src/dev/commands/catalog.ts:50 # optional: where a change really goes, if not `from`
    ```

    Which parts may change is not here but in each case's `variables` (1.6).
- [x] **1.5 One file, a section, or a bundle**
  - A: one file.
  - B: a file or a folder of `.md`, `.json`, `.yaml`, `.csv`, `.txt`.
  - Suggestion: a file or a folder, nothing format-specific.
  - Decision: a bundle. `./context/` holds any number of text files of any format. What `variables` does not select is seen by the reader but never changes (this covers B's `inputs/`). The context is mounted **read-only** into the reader's container: the reader has no need to change it, and nothing can leak from one run into the next. So `./context/` is the baseline and a run never writes to it; each version a run makes lives in its run folder (1.18) and is mounted read-only from there.
- [x] **1.6 Which parts may change**
  - A: all of it.
  - B: `variables.mutable` / `locked`, with selectors for a file, `#Heading`, `:10-40`, a JSON Pointer or a CSV column, plus `ctx:var` / `ctx:lock` markers and a byte-for-byte lock check.
  - Suggestion: all, or a list of markdown headings, plus `locked` headings. Leave out line ranges (they drift), JSON pointers, CSV columns and markers.
  - Decision: B's `variables`. `mutable` is `all` or a list of selectors; `locked` is optional and carves parts out of it (locked wins). Paths as in `./context/`. Replaces the per-file `tuned` first proposed under 1.4. Selectors:
    - `<file>`: the whole file.
    - `<file>#<heading>`: a markdown section (nested: `#Parent/Child`).
    - `<file>:<start>-<end>` or `<file>:<n>`: lines of the baseline (`./context/` as it is), 1-based, inclusive.
    - `<file>#/<pointer>`: a JSON or YAML value, by JSON Pointer.
    - Left out: CSV columns, `ctx:` markers.

    ```yaml
    variables:
      mutable: all # or a list:
      #  - CATALOG.md#For AI agents
      #  - CATALOG.md:40-80
      #  - rules.json#/style/tone
      locked: # optional
        - CATALOG.md#Layers
    ```

    Open for later: what is checked when a candidate is made (locked sections byte-identical, as in B, is the obvious one), and whether a selector that matches nothing stops the run.
- [x] **1.7 How the reader sees the context**
  - A: `runner`, a shell command per case, with `{context}`, `{prompt}` and `{prompt_file}` placeholders.
  - B: `context.load: system-prompt | workspace`, with `mount` (where it lands).
  - Suggestion: a workspace by default, with the context at a declared path. Keep `runner` only as an escape hatch for odd cases.
  - Decision: the context version is mounted read-only at a fixed `/context`. The reader starts in a separate, empty, writable `/work`, thrown away after each answer, so prompts that make it write files still work. `load: workspace` (default: the reader is an agent and reads `/context` itself) or `load: system-prompt` (the files go into its system prompt). No `runner`: the skill's `compose.yaml` does the mounting.
- [x] **1.8 Inputs (fixtures)**
  - A: whatever the runner copies into `$WORK`.
  - B: `inputs/` in the case, plus `context.inputs` (repo paths allowed, if listed).
  - Suggestion: `inputs/` copied into the workspace read-only, and repo files only when listed.
  - Decision: settled by 1.4 and 1.5. Inputs are files in `./context/` that `variables` does not select; no `inputs/` folder and no repo paths, as the user copies everything in by hand.

### What it is tested on

- [x] **1.9 Prompts**
  - A: `# Prompt`, with one `## <name>` each.
  - B: `## Train` / `## Holdout`, `### T1: title` IDs, the prompt in a fenced block, and a per-prompt `expect:` line.
  - Suggestion: IDs and fenced blocks, as in B. They are easy to parse and to refer to in results.
  - Decision: a case is **one intent**, and its prompts are different ways a User words it. The goal is that every wording gives a similar, consistent result. `prompts` is a map from id to text: the key is the id (short, referred to in results, unique as YAML keys), the value is exactly what the reader gets, on one line or under `|`. No `title`, no `expect:`. A different intent is a different case file.

    ```yaml
    prompts:
      homepage: I am building a homepage. Will deploy on cloudflare worker. Start the project from CATALOG.md.
      short: New site on Cloudflare, use CATALOG.md.
      detailed: |
        I want a small marketing homepage, deployed as a Cloudflare Worker.
        Please set the project up from CATALOG.md.
    ```
- [x] **1.10 Alternative wordings**
  - A: none.
  - B: several fenced blocks under one prompt (`T1.a`, `T1.b`). The prompt passes only if every wording does.
  - Suggestion: keep. It is the cheapest guard against fitting the context to one wording.
  - Decision: merged into 1.9: every prompt is a wording of the case's one intent.
- [x] **1.11 Held-out prompts**
  - A: `## Held out: <name>`, scored but never refined on.
  - B: a whole `## Holdout` split; the Mutator sees only its scores. Rejects a candidate if holdout drops by more than `holdout_tolerance`.
  - Suggestion: a held-out flag per prompt, and no tolerance number: any drop on held-out prompts is reported.
  - From 1.9: held out now means wordings the skill never refines on, to show the context works for phrasings it was not tuned on. Idea: a second map `held_out:` in the same shape as `prompts`.
  - Decision: left out for now. Several wordings per intent (1.9) and the built-in rule against the prompts' specifics (1.14) already guard against fitting the context to the prompts, and held-out wordings cost extra runs every round. Idea for step 9 (in the list of step 4): add a `held_out:` map, scored every round but never refined on, if test runs show the context fitting the prompts.
- [x] **1.12 Criteria**
  - A: bullets under `# Criteria`, each one provable by a quote; backticked text is checked literally.
  - B: `hard` (`regex`, `not_regex`, `json_schema`, `token_budget`, `validator`), `metrics`, and `soft` (`rubric`, `weight`, `threshold`), with `applies_to`.
  - Suggestion: A's bullets, with a short id each (`goes-straight`) and optional `applies_to`. Plus optional exact checks (`regex`, `not_regex`) run before any judging.
  - From 1.9: every criterion applies to every prompt (all are one intent), so no `applies_to`; a version is as good as its weakest wording. To add: an optional consistency criterion that compares the answers across prompts, not one answer, e.g. `consistent: All answers propose the same --with list.`, judged once per round over all answers.
  - Decision: `criteria` is a map from id to text, the same shape as `prompts`. Each criterion is judged on every answer, for every prompt; it passes only with a short quote from the answer that proves it, and backticked text is checked literally. The ids are the slugs results refer to (`failing: straight, folder-path`). A value starting with a backtick is quoted. Left out: `applies_to` (all prompts are one intent), weights and thresholds (pass or fail), exact `regex` checks and a separate `consistency` map (ideas for step 9). Consistency across wordings comes from the criteria themselves: each one judged on every wording, so where wordings diverge the round shows it.

    ```yaml
    criteria:
      straight: Goes straight to a proposal, without asking what the User wants to build.
      create-solid: The command starts with `npx @libstash/start create solid`.
      has-cloudflare: "`--with` has `cloudflare`."
    ```
- [x] **1.13 Validator command**
  - A: none.
  - B: `validator.command`, run after each answer with `TC_OUTPUT`, `TC_PROMPT_ID` and `TC_WORKSPACE`; exit 0 means pass.
  - Suggestion: optional, for contexts where the reader writes files (it can check that a build passes).
  - Decision: left out for now. It only helps when the reader produces something a program can check (files in `/work`, JSON); `catalog-agents` answers in text, which the criteria cover. Idea for step 9, for cases where the reader writes files.
- [x] **1.14 Rules for the context itself**
  - A: `# Style` (condensed, numbered steps, never the prompts' specifics).
  - B: `goals.secondary`, `## Variable notes`, and a `token_budget` criterion.
  - Suggestion: `# Style`, plus an optional `budget` in words.
  - Decision: `goals`, a plain list of what every new version aims for, apart from passing the criteria: optimize token usage, condense, simplify, generalize, keep a meaning (covers B's `Variable notes`). Plus an optional `budget` in `words`, `tokens` or both, counted on the input: the parts `variables` makes mutable, as that is what changes. A version over budget is not kept. Built in, even if `goals` leaves it out: never write the prompts' specifics into the context.

    ```yaml
    goals:
      - "Condense: rules only, no background."
      - Generalize, so it works for any wording of the intent.
      - Numbered steps for what the agent does in order.
    budget: # optional, either or both
      words: 600
      tokens: 900
    ```

    Open for step 5/7: how tokens are counted (the API's token counting, or an estimate).

### Settings

- [x] **1.15 Run settings**
  - A: `runs` (3), `rounds` (5), `goal: fix | condense`, `timeout` (300).
  - B: `limits` (`max_iterations`, `plateau_rounds`, `consistency_runs`, `budget_usd`), `goals.primary`.
  - Suggestion: A's four, plus `plateau` (stop after N rounds without a better version).
  - From 1.14: A's `goal: fix | condense` is covered by `goals`, so it is probably not needed as a setting.
  - Decision: four flat keys with defaults: `runs` (3, answers per prompt and version), `rounds` (5, new versions after the starting one), `plateau` (2, stop early after this many rounds without a better version), `timeout` (300, seconds per reader call). No `goal` (covered by `goals`), no `consistency_runs` (that is `runs`), no `budget_usd` (cost maybe later). Stops early once all criteria pass in every answer and `goals` ask for nothing more. How criteria and `goals` are weighed is for step 5.
- [x] **1.16 Models**
  - A: the reader's default model; Claude judges in the session.
  - B: `executor.model`, `temperature`, `max_output_tokens`, `judge.model`, `prompt_version`.
  - Suggestion: `reader.model` only. The judge is whoever runs the skill, recorded in each run.
  - Decision: no model settings in the case. The reader uses Claude Code's default; who judges is for step 5. Each run records the models used. Idea for step 9, if needed: a `model` key, maybe a list to run every prompt on several models.
- [x] **1.17 Format version and description**
  - A: none.
  - B: `version: 1`, `description:`.
  - Suggestion: both. `description` is shown when listing cases.
  - Decision: both, in every `*.case.yaml`. `version: 1` is the format version, so a later format can tell old files apart. `description` is one line: the case's intent, or what the context is; shown when listing cases.

### Runs and history

- [x] **1.18 Runs**
  - A: a flat `results/context-<id>.md` per answer (the context version, prompt, answer and score in frontmatter); numbering goes on across runs.
  - B: `runs/<run-id>/` with `summary.json`, `memory.jsonl`, `pareto/`, `candidates/` (pruned).
  - Suggestion: `runs/<YYYYMMDD-HHMMSS>/`, with one folder per round (`context.md` once, one file per answer with its score), and a `summary.md` table kept up to date after each round, so an interrupted run can go on.
  - Decision: as few files as possible: per round one result file and one version folder, numbered on across runs (no run-id folders, no summary file, no copy of the case).

    ```
    runs/start-project/
    ├── result-000.yaml          round 0: the starting version
    ├── result-001.yaml
    └── runner-context/
        ├── 000/                 ./context/ as it was, mounted read-only
        │   └── CATALOG.md
        └── 001/
    ```

    - The reader's output (from `answer.mjs`) is YAML: `answer`, `commands`, `seconds`, `input_tokens`, `output_tokens`. Parallel calls each write to their own temporary file; the skill merges them into the result file when the round is done.
    - `changes`: written into each result file when its round ends, against `runner-context/000`. Not a `-+` diff but the whole new text of each mutable part that changed, keyed by its selector, ready to copy over `from` / `edit_at`. Unchanged parts left out. For a real review: `diff -r` of the two folders.
    - Resuming and comparing read only the top of each result file; refining reads only the failing answers of the best round.

    ```yaml
    version: "001"
    sha256: 3f2a9c… # of start-project.case.yaml and ./context/ together
    change: Moved the "propose first" rule to step 1, as `straight` failed in 3 of 6 answers.
    words: 246 # of the mutable input
    tokens: 410
    passes: 34/36
    by_prompt:
      homepage: 17/18
      short: 17/18
    failing:
      straight: 2 # criterion: answers that failed it
    kept: true
    why: more passes (34 vs 31) # or, on equal passes, the goal it serves
    changes:
      "CATALOG.md#For AI agents": |
        1. Propose a command straight away ...
    answers:
      - prompt: homepage
        run: 1
        seconds: 41
        input_tokens: 5200
        output_tokens: 820
        answer: |
          Here is the command ...
        commands: []
        score:
          straight: pass "Here is the command"
          folder-path: fail "uses ./homepage, not a full path"
    ```
- [x] **1.19 Contract changes**
  - A: none; old scores silently stop comparing.
  - B: `contract_sha256` of `case.md` in each `summary.json`.
  - Suggestion: keep. Mark runs whose `<name>.case.yaml` differs from the current one.
  - Decision: every result records one `sha256`, of the `<name>.case.yaml` and `./context/` together. On start, the skill computes it and uses only the results with the same hash: it matches, it goes on from their best (no new round 0, an interrupted run just resumes); it differs (the case or the context was updated), old results are ignored for keep or drop and a new round 0 starts, numbered on. Old results stay on disk, never compared. So one case can get an updated case file and context and run again.
- [x] **1.20 Snapshots and promoted**
  - A: none; the best version is left in `context.md`, and the command to copy it is printed.
  - B: `promoted/<run-id>/` (`context/`, `context.diff`, `summary.json`, `notes.md`), committed and never pruned. `auto_promote`.
  - Suggestion: `promoted/<run-id>/` with the context, the diff from the start, and a short `notes.md` (scores before and after, what changed, when). Committed. Promoting writes back to the source, and only after you approve.
  - Decision: one file per promotion, `promoted/<case>-NNN.yaml`: a copy of `runs/<case>/result-NNN.yaml` (totals, `changes`, answers) plus who promoted it and when. No separate diff or notes; committed, as `runs/` is not. Always only after the user approves (no `auto_promote`):
    1. Copy the result file into `promoted/`.
    2. Update `./context/` from `runner-context/NNN/`, so the next run starts from it (the hash changes, old results are not compared).
    3. Copy back per file of `context:`. Without `edit_at`: write the file to `from`, after showing the change. With `edit_at`: show the `changes` text and where it goes, and edit only if the user agrees.
    4. If `commit` is set and `from` has changed since, warn and ask before overwriting.
- [x] **1.21 Chaining cases**
  - A: none.
  - B: `context.source: case:<other>@latest`, with the parent recorded.
  - Suggestion: leave out for now. Add it later (step 9) if a second case needs it.
  - Decision: not needed. Cases on one context share `./context/`, so promoting one case's result makes it the start for every case on it (B's `case:<other>@latest`).
- [x] **1.22 Pruning**
  - A: none; `results/` grows.
  - B: `prune --keep-pareto --max-runs <n>`.
  - Suggestion: none in the format. Runs are gitignored and can be deleted by hand.
  - Decision: nothing in the format. `runs/` is gitignored and can be deleted by hand; `promoted/` keeps what matters.
- [x] **1.23 .gitignore**
  - A: one line in the root `.gitignore`, `.claude/contexts/*/results/`.
  - B: a `.gitignore` in each case for `cache/`, `runs/` and `.lock`.
  - Suggestion: one line in the root `.gitignore` for `runs/` (the path from 1.1). Committed: the `*.case.yaml` files, `context/`, `promoted/`.
  - Decision: one line in the root `.gitignore`: `.tune-context/*/runs/`. Committed: the `*.case.yaml` files, `context/`, `promoted/`. The old `.claude/contexts/*/results/` line goes in the clean-up (step 10).
- [x] **1.24 Lock while running**
  - A: none.
  - B: `.lock` in the case. `case.md` must not change during a run.
  - Suggestion: skip the file. The run copies the case at the start and works from that copy.
  - Decision: no lock file. The skill reads the case and computes the hash once, at the start; edits during a run are not seen, and the next run starts fresh as the hash changed. Running one case twice at once is not supported (it would mix result numbers): said in the docs, not checked.

### Starting a case

- [x] **1.25 Template**
  - A: `case-template.md`, with comments in the frontmatter.
  - B: `skeleton/` (`case.md` with `TODO`s, `inputs/`), plus `references/case-format.md` (284 lines).
  - Suggestion: one `template.case.yaml` with short comments, and the format documented in `SKILL.md` or one reference file, not both.
  - Decision: one `template.case.yaml` next to `SKILL.md`, every key filled with an example and a one-line comment (meaning, default), so it is also the format documentation. No `references/case-format.md`, no `skeleton/` folder: the scaffold is `context/` plus a copy of the template. The YAML quoting rules are shown once, as comments.
- [x] **1.26 Migrating `catalog-agents`**
  - A: the only real case.
  - Suggestion: move it to the new format as the first test case, keeping its prompt and criteria as they are. Following 1.2, it becomes `.tune-context/catalog/` with `start-project.case.yaml`.
  - Decision: not migrated. A's case and `results/` stay as they are until the clean-up (step 10).

## 2. Commands `new` and `load`

- [x] `template.case.yaml`: every key with an example and a comment (1.25). Parsed with `js-yaml`: fine. A `goals` example with `: ` had to be quoted, the very trap its header warns about.
- [x] `SKILL.md`: frontmatter, the folder layout, the commands table, `new`, `load`. Running a case says "not implemented yet".
  - `new <context>[/<case>]`: creates the folder with an empty `context/`, and with a case the case file from the template; never overwrites; lists what is left for the user (copy files, fill `TODO`s, the `.gitignore` line, given but not edited); then loads the case.
  - `load <context>[/<case>]`: without a case, takes the only one or asks; checks `context` paths, selectors, ids and `TODO`s; summarises; then edits to the case are made by talking, written at once, replies start with `Case <context>/<case>:`, asks before removing prompts or criteria, says once that editing restarts comparisons.
- [x] Test case: `.tune-context/catalog/condense-for-ai-agents.case.yaml`, on `context/CATALOG.md` (`from: .dev/CATALOG.md`, `edit_at: src/dev/commands/catalog.ts:53`); only `CATALOG.md#For AI agents` (385 words) changes; three wordings, A's 13 criteria, `budget.words: 385`. Used by steps 5 and 8.
- [x] Tried `new` and `load` on it, with edits by talking: working.

## 3. Brief

Agreed:

1. **What is tuned:** a context, the files an AI agent reads (instructions, a catalog, a section of a `CLAUDE.md`), copied by hand into `.tune-context/<context>/context/`. Only the parts a case's `variables` select change.
2. **Against what:** a case, one intent worded several ways by Users (`prompts`), with `criteria` that say what a good answer does. Every wording should give a consistent, good answer.
3. **Better means:** more criteria pass, over all answers (every wording, `runs` times). Between versions that pass equally: closer to the `goals` and fewer words or tokens. A version over `budget` is never kept.
4. **How:** in rounds. The reader, Claude Code in Docker with the version read-only at `/context`, an empty `/work` and nothing of the host's config or this session, answers each wording. Each answer is judged against each criterion, passing only with a quote. A new version is written from the failures; the best is kept.
5. **Who runs it:** a Dev, with `/tune-context` in Claude Code. Claude in the session runs the loop; only the reader runs in the container.
6. **The result:** the best version, and its result file with the new text of each changed part, ready to copy. Nothing reaches the project until the Dev approves a promote; then it is copied back to `from`, or shown for `edit_at`.
7. **Resumable:** the files in `runs/` are the only state. An interrupted run goes on from them, as long as the case and the context are unchanged (same hash).
8. **Never:** commit; write outside `.tune-context/<context>/` (except the approved copy-back); write to `./context/` during a run; give the reader anything but the version and the prompt; write the prompts' specifics into the context; change the case during a run.

## 4. Ideas

Ideas from A and B not yet settled by step 1, and those step 1 put off. **core** goes into step 5 (core loop) or 7 (reader); **later** is a candidate for step 9; **out** is dropped. Agreed as proposed, with the changes noted in the rows.

| #    | Idea                                                                                                    | From                     | Decision                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------- |
| 4.1  | Claude in the session is the loop: runs the reader, judges, refines                                     | A                        | core                                                                                                     |
| 4.2  | Separate roles: Executor, Judge, Mutator; the one who refines never sees passing answers in full        | B                        | core: a case setting, `judge: session                                                                    | agent`, whether a separate agent scores the answers (default in step 5) |
| 4.3  | Judge before refining; pass only with a quote; judge the answer as it is, not by what the version meant | A                        | core                                                                                                     |
| 4.4  | Answers of a round run in parallel (`&` and `wait`), each to its own file, with the timeout             | A                        | core                                                                                                     |
| 4.5  | Keep or drop: a round is kept if it beats the best so far; otherwise refine from the best again         | A                        | core                                                                                                     |
| 4.6  | Refine from the failing criteria and their answers only; keep what made the others pass                 | A, B (TextGrad critique) | core                                                                                                     |
| 4.7  | A dropped change is not tried again; try a different one                                                | A, B (Reflexion memory)  | core, from the `change` lines in result files                                                            |
| 4.8  | State the change and why before running it (hypothesis)                                                 | B                        | core, as `change` in the result file                                                                     |
| 4.9  | One change per version (single variable), so a score change can be traced to it                         | B                        | core                                                                                                     |
| 4.10 | Several candidates per round (Compressor, Generalizer, Patcher), best one kept                          | B                        | later                                                                                                    |
| 4.11 | Check locked parts are byte-identical after each change; reject the version if not                      | B                        | core                                                                                                     |
| 4.12 | Stop: last round, plateau, or all pass and `goals` ask for nothing more                                 | A, B                     | core                                                                                                     |
| 4.13 | Final report: table of rounds, best version, what changed and why, the promote step                     | A, B                     | core                                                                                                     |
| 4.14 | Keep Claude's own context small: read an answer when judging it, only failing answers when refining     | A                        | core                                                                                                     |
| 4.15 | Reader isolated: new HOME, no CLAUDE.md, memories or history; signed in with a token from `.env`        | A                        | core (step 7)                                                                                            |
| 4.16 | Reader prints the shell commands it ran (`answer.mjs`)                                                  | A                        | core (step 7)                                                                                            |
| 4.17 | Reader container hardened: `--read-only`, `--cap-drop=ALL`, no network but the API                      | B                        | later                                                                                                    |
| 4.18 | Pinned image digest and judge model, recorded per run                                                   | B                        | out: record the models used (1.16), no pinning                                                           |
| 4.19 | Tiered grading: cheap exact checks first, judge only what passes                                        | B                        | later, with regex checks                                                                                 |
| 4.20 | Held-out wordings, never refined on                                                                     | B, A (1.11)              | later                                                                                                    |
| 4.21 | `consistency` checks across answers                                                                     | 1.12                     | later                                                                                                    |
| 4.22 | Exact checks (`regex`, `not_regex`)                                                                     | B (1.12)                 | later                                                                                                    |
| 4.23 | Validator command run after each answer                                                                 | B (1.13)                 | later                                                                                                    |
| 4.24 | `model` setting, maybe several models per prompt                                                        | B (1.16)                 | later                                                                                                    |
| 4.25 | Token counting for `budget.tokens` (the API's count, or an estimate)                                    | 1.14                     | later: from the token usage in the JSON the reader's request returns; first version: `budget.words` only |
| 4.26 | Pareto selection over (passes, holdout, -tokens)                                                        | B                        | out: passes first, then goals and size (brief 3)                                                         |
| 4.27 | `validate` command: check a case without running it                                                     | B                        | out: `load` does the checks                                                                              |
| 4.28 | `prune` command                                                                                         | B                        | out (1.22)                                                                                               |
| 4.29 | Chaining cases                                                                                          | B                        | out (1.21)                                                                                               |
| 4.30 | Python CLI for eval, diff, record, prune, promote                                                       | B                        | out: Claude runs the loop, small scripts only where needed                                               |
| 4.31 | A `promote` command: `/tune-context promote <context>/<case> [NNN]`                                     | B (1.20)                 | core                                                                                                     |

## 5. Core loop

Points, one at a time, as in step 1. The test case is `catalog/condense-for-ai-agents`.

- [x] **5.1 One round, step by step:** prepare the version, run, collect, judge, keep or drop, write the result file.
  - Decision: each round tests one version `NNN`:
    1. Prepare `runs/<case>/runner-context/NNN/`. **Round 0 evaluates the context as it is:** a copy of `./context/`, unchanged, scored like any other round, the baseline every later version is compared with. Later rounds: the best version so far with one change (5.4), the change and its reason noted.
    2. Run: each prompt `runs` times, in parallel in one Bash call; the reader with `runner-context/NNN/` read-only at `/context` and an empty `/work`; each call's YAML output to its own `runs/<case>/tmp/NNN-<prompt>-<run>.yaml`, with `timeout`.
    3. Collect: a call that fails (exit code, timeout, empty or broken YAML) is retried once; fails again: the run stops and shows its stderr.
    4. Judge each answer against each criterion (5.2, 5.5), before thinking about the next version.
    5. Totals: `passes`, `failing` by criterion, `words` of the mutable parts, within `budget` or not.
    6. Keep or drop (5.3).
    7. Write `result-NNN.yaml` (totals, `sha256`, `change`, `kept`, `changes` against the version this run started from, the answers with scores), then delete `tmp/`. Written last, so a result file means a complete round.
    8. Print one line: `round 3 (v009): 25/27, 318 words, kept; failing: left-out 2`.

    One version per round; a dropped version keeps its folder. `rounds: 0` only evaluates the context as it is.
- [x] **5.2 Scoring:** one answer, and a round (passes over all answers).
  - Decision: an answer: each criterion pass or fail; pass only with a short quote that proves it, fail with why in a few words; unsure: fail; judged as written, never by what the version meant (`straight: pass "Here is the command"`). A round: `passes` over all answers, out of answers x criteria (test case: 9 x 13 = 117); `failing` per criterion, how many answers failed it; `by_prompt`, passes per wording, which shows consistency across wordings. No weights; a criterion passing in 2 of 3 runs counts 2.
- [x] **5.3 Better:** criteria first, then `goals` and words; `budget` as a hard limit.
  - Decision: the new version against the best so far: over `budget`: dropped (round 0 is always the starting best, even over budget); more `passes`: kept; fewer `passes`: dropped, even if shorter; equal `passes`: the judge compares the two versions against `goals` and decides, with a one-line reason in the result file (`why:`); fewer words breaks a remaining tie. No re-runs of close calls: `runs` covers flaky criteria for now.
- [x] **5.4 The next version:** from the failures, one change, stated before it runs, never a dropped change again, locked parts checked.
  - Decision: written by the session (always, also with `judge: agent`), from the best version so far. Reads: its mutable parts; the failing criteria with counts, the judge's reasons and the relevant part of one or two failing answers (never whole passing answers); the `change` / `kept` / `why` lines of this run's earlier rounds (the memory); `goals`, `budget`. Then:
    1. One change, one idea (may touch several lines): for the criterion failing most, or, all passing, for a goal.
    2. Stated first, as the result file's `change`: what, and which criterion or goal it is for.
    3. Not a change already dropped in this run: then another approach to the same criterion.
    4. Written into `runner-context/NNN/`, only inside the mutable parts, never with the prompts' specifics.
    5. Checked: everything not mutable (locked parts, and the rest of the files) byte-identical to the best version; if not, rewritten before any reader call.
- [x] **5.5 The judge:** what `judge: session` and `judge: agent` do, and what the agent is given.
  - Decision: both apply the 5.2 rules.
    - `session`: Claude in the session reads each output file and scores it (as A). Cheapest; the judge has just written the change.
    - `agent`: one subagent per round scores all its answers. Gets the criteria, the 5.2 rules and the paths of the round's output files; not the version, the `change`, `goals` or earlier rounds. Returns the scores as YAML in the result file's `score` shape, writes no files; the session merges them. On equal `passes` (5.3), a second short subagent call gets both versions' mutable parts and `goals`, not told which is new, and returns which is better with a one-line `why`.
    - Model: the subagent's default (1.16). The result file records `judge` and the model if known.
- [x] **5.6 Starting and resuming:** the hash, round 0, going on from the best.
  - Decision: `/tune-context <context>/<case>`:
    1. Check the case as `load` does; anything fails: say what, stop.
    2. Hash the case file and `./context/`, file names included: `{ cat <case>.case.yaml; cd context && find . -type f | sort | xargs sha256sum; } | sha256sum`.
    3. Clean up an interrupted round: delete `tmp/` and any `runner-context/NNN/` without its `result-NNN.yaml`; that round is redone.
    4. Results with the same hash (top of each file only): none: a new start, round 0 at the next free number evaluates `./context/` as it is; some: go on from their best, no new round 0, their `change` / `kept` lines are the memory for 5.4.
    5. Up to `rounds` new versions in this call; rounds already done do not count, and `plateau` counts within the call. So calling again means `rounds` more from the best, without editing the case (which would change the hash).

    Any edit to the case file, even a comment, starts again from round 0 (1.19).
- [x] **5.7 Stopping and the final report.**
  - Decision: a call stops after `rounds` new versions; after `plateau` dropped rounds in a row; when all criteria pass in every answer and `goals` is empty (with goals, it goes on with goal changes until `plateau`); or when a reader call fails twice. Report: a table of this call's rounds (Round, Version, Passes, Words, Kept, Why / failing); the best version's result file, `passes` and `words` against round 0 of this hash, `by_prompt`; the kept `change` lines in order; the criteria still failing; why it stopped; the next step, the `promote` command with the best number or the same command again. Nothing promoted without the user.
- [x] **5.8 `promote`.**
  - Decision: `/tune-context promote <context>/<case> [NNN]`:
    1. The result: `NNN`, else the best with the current hash.
    2. Show: its `passes` and `words` against round 0, its `changes`, and where each file of `context:` would go.
    3. Ask once, for the context folder: copy the result to `promoted/<case>-NNN.yaml` (with `promoted: {at, by}`), and replace `./context/` with `runner-context/NNN/`; say that every case on this context then starts again from round 0.
    4. Copy back, one file at a time, each with its own yes or no. No `edit_at`: show `diff -u` against `from`, then write it there. With `edit_at`: `from` is not written (often generated); show the `changes` text and the place, then edit it there (test case: the `FOR_AGENTS` string array). `commit` set and `from` changed since: warn and ask first.
    5. Report what was written where, what was declined, that nothing was committed; remind to run the generator if `context` records one (`made_by`, to add in step 6).

## 6. Refine the case format

- [x] 6.1 `judge: session | agent` in the case: keep (in the template since step 4).
- [x] 6.2 `made_by`: optional in `context` entries, the command that generates `from`, so `promote` can remind to run it.
- [x] 6.3 `budget.tokens`: stays "not supported yet" (4.25).
- [x] 6.4 `load`: cut for the first version (only the workspace mode); `system-prompt` maybe in step 9.
- [x] 6.5 The result file: documented as `template.result.yaml` next to `SKILL.md` (written, parses), with `by_prompt`, `why`, `judge`, the answers' tokens and times; `promoted` only in the copy in `promoted/`.
- [x] 6.6 No `round` field: the version number is the round.

## 7. Reader

- [x] 7.1 Mounts: the version read-only at `/context` (`VERSION`), `/work` a `tmpfs` (empty, writable, gone after the call); A's work folder in `results/` gone.
- [x] 7.2 `--add-dir /context`, so Claude Code in `-p` mode reads outside `/work`.
- [x] 7.3 Output: `answer`, `commands`, `seconds` (`duration_ms`), `input_tokens` (incl. cache), `output_tokens`, `model` (from the `init` event).
- [x] 7.4 Printed as JSON (valid YAML): no YAML library or hand-made quoting; the skill writes the result file as proper YAML.
- [x] 7.5 `timeout "$TIMEOUT"` inside the container, not around `docker compose`.
- [x] 7.6 Written: `compose.yaml` and `answer.mjs` in `.claude/skills/tune-context/`. Tried once on the test case (`homepage`): exit 0, read `/context/CATALOG.md`, `commands: ["ls -la /context /work"]`, 10 s, 38334 input / 1185 output tokens, `claude-sonnet-5-5`. `input_tokens` includes Claude Code's own system prompt, so it is not the context's size (matters for `budget.tokens` later).

## 8. First version

- [x] `SKILL.md`: Run (Start, A round, Next version, Stop) and `promote` added, from 5.1 to 5.8; the commands table and the folder tree updated. 128 lines.
- [x] A first run on `catalog/condense-for-ai-agents` (rounds 000 to 003), in another session. Found: it wrote its own `tools/` into `<runs>`: `run.sh` (the reader calls), `build.py` (the result file), the `.prompt` files (as `tmp/` is deleted each round), `brief.py` (the parts of answers to read), and `autoquote.py`, which scored by regex with passes by default, against 5.2. So its scores are unverified.
- [x] Fixed: the skill ships `round.sh` (all reader calls in parallel, a failed call once more) and `result.py` (`totals` checks the judge's `tmp/NNN-scores.json` and adds up; `write` writes the result file from it and `tmp/NNN-meta.json`; scores single-quoted). Tested with tricky answers: parses back exactly. `SKILL.md`: use only the skill's scripts, never write one (nor a subagent), name what was done by hand as a candidate script; judge by reading, never by a script, regex or default; prompts in `<runs>/tmp/<id>.prompt`, written each round (first in `<runs>/prompts/`, moved to `tmp/`, so `<runs>` holds only versions and results); only the named files in `<runs>`.
- [ ] A second short run with the scripts, in a new session (first delete `runs/condense-for-ai-agents/`, or keep it for comparing).
- [ ] `promote` tried on its best result (the copy-back to `catalog.ts` can be declined).

## Decisions

Newest last, one line each: the step, what was decided, why.

- 1.1: cases live in `.tune-context/<name>/` at the repo root. Why: it keeps data and runs apart from Claude Code's config in `.claude/`, likely means fewer permission prompts on writes, and is easy to find in any repo. No `cases/` level, as there are no repo-wide files.
- 1.2: case names are kebab-case (`^[a-z0-9][a-z0-9-]*$`) and say what the case tests, not which file it tunes. Why: one context can have several cases with different goals.
- 1.4: preparing = create the scaffold, fill in `context.yaml` and the case, copy the context files into `./context/` by hand; it is mounted into the reader's container. A run works only on `./context/`; copying back is a separate step. `context.yaml` (shared by the cases) records per file `path` and `from` (where it is in the project), with optional `commit` and `edit_at`. Why: real contexts are often generated or embedded in code (`catalog-agents`), so automatic source handling would not fit, and the record lets a promoted result be copied back.
- 1.6: B's `variables`: `mutable` is `all` or a list of selectors, plus optional `locked` (locked wins). Selectors: file, `#heading`, `:start-end` line range of the baseline, `#/json/pointer`. No CSV columns or `ctx:` markers. Replaces `tuned` in `files`.
- 1.4: the user copies the context files into `./context/` by hand during preparation.
- 1.5: a bundle of any text files in `./context/`; unselected files are read-only inputs. The context is mounted read-only into the reader; `./context/` is the baseline and runs never write to it, each version lives in its run folder. Why: the reader has no need to change it, and it keeps runs from affecting each other.
- 1.7: context read-only at `/context`, the reader works in an empty writable `/work` thrown away after each answer; `load: workspace` (default) or `system-prompt`; no `runner`, the skill's `compose.yaml` mounts. Why: read-only context but prompts may still need to write; drops A's shell one-liner.
- 1.8: no separate inputs; unselected files in `./context/` are the inputs.
- 1.0: YAML, no Markdown: one `<name>.case.yaml` per case, plus a shared `context.yaml`. Multi-line text in `|` block scalars. Why: criteria IDs, `applies_to`, held-out flags and alternative wordings are structured data; one parser, typos show up at once. Content to be refined later.
- 1.1, 1.2 (revised): one folder per context, `.tune-context/<context>/`, with a shared `context/` and `context.yaml`, and one `<name>.case.yaml` per case, named after what it tests; runs per case in `runs/<name>/`. Why: several cases on one context without copying it.
- 1.9, 1.10: a case is one intent; `prompts` is a map id -> text, each a different wording of it, and the goal is consistent results across wordings. No `title`, no `expect:`. Why: simplest YAML; consistency across wordings is the point of having several prompts.
- 1.11: no held-out prompts for now; idea for step 9. Why: several wordings and the rule against the prompts' specifics already guard against overfitting, and held-out wordings cost runs every round.
- 1.12: `criteria` is a map id -> text, each judged on every answer with a quote as proof. No `applies_to`, weights, regex checks or `consistency` map. Why: criteria judged on every wording already give consistency; the rest can come in step 9.
- 1.13: no validator command for now; idea for step 9, for cases where the reader writes files.
- 1.14: `goals`, a list of what each version aims for (tokens, condense, simplify, generalize, ...), plus optional `budget` in `words` and/or `tokens` of the mutable input; over budget is not kept. Never the prompts' specifics, built in. Why: these are goals, not just style, and the input is the part that changes.
- 1.15: flat `runs` (3), `rounds` (5), `plateau` (2), `timeout` (300). No `goal`, `consistency_runs` or `budget_usd`. Why: `goals` covers `goal`; the rest duplicates `runs` or is not needed yet.
- 1.16: no model settings in the case for now; runs record the models used. Why: not needed yet; add a `model` key later if it is.
- 1.17: `version: 1` and a one-line `description` in every case file.
- 1.4 (revised): no `context.yaml`; each case file lists the context's files under `context:` (`path`, `from`, optional `commit`, `edit_at`). Why: one file per case is simpler; the list is short.
- 1.18: `runs/<case>/result-NNN.yaml` per round plus `runner-context/NNN/` (the version, mounted read-only), numbered on across runs. Reader output is YAML; the result file holds totals, `changes` (new text per changed mutable part, copyable, no `-+`) and all answers with scores. Why: fewest files, easy to read and parse, and every result can be copied back on its own.
- 1.19: results record one `sha256` of the case file and `./context/` together; only results matching the current hash are compared. Why: a case can be updated (case file or context) and run again without mixing with old results, and an unchanged case resumes without a new round 0.
- 1.20: promote = copy the result file to `promoted/<case>-NNN.yaml`, update `./context/` from its version, copy back to `from` (or show the change for `edit_at`), warn if `from` moved on since `commit`; always after approval. Why: the result file already holds everything; one committed file per promotion.
- 1.21 to 1.24: no chaining (shared `./context/` covers it), no pruning, `.tune-context/*/runs/` in the root `.gitignore`, no lock file (case read and hashed once at the start; one run per case at a time).
- 1.25: one commented `template.case.yaml` is the template and the format documentation; no reference file, no skeleton folder.
- 1.26: `catalog-agents` is not migrated.
- 1.3: folder layout collected from the decisions. Step 1 done.
- 2: `new` and `load` come before the brief and the loop, as they need only the case format. `SKILL.md` is written with them; running a case comes in step 8.
- 2: the test case for steps 5 and 8 is `catalog/condense-for-ai-agents`. Why: real, small (one 385-word section), with criteria known to work from A.
- 2: `new` and `load` tried on the test case: working. Step 2 done.
- 3: brief agreed as drafted, including: criteria first, then `goals` and size as tie-break; Claude in the session runs the loop (a judge subagent still open for step 5).
- 4: ideas classified as proposed. Changes: 4.2 becomes a case setting `judge: session | agent`; 4.25 later, tokens from the usage in the reader's JSON result, so the first version has `budget.words` only. 4.9 (one change per version) and 4.31 (`promote` command) are core.
- 5.1: a round = prepare the version, run in parallel, collect (retry once), judge, totals, keep or drop, write the result file last, print one line. Round 0 evaluates the context as it is; `rounds: 0` only evaluates.
- 5.2: pass with a quote, fail with why, unsure fails; round `passes` over all answers, `failing` per criterion, new `by_prompt` per wording. Why: reliable versions score higher; `by_prompt` shows consistency without a separate check.
- 5.3: over budget dropped; more passes kept; fewer dropped; equal passes: the judge decides by `goals` with a one-line `why`, fewer words breaks a tie. Why: goals like generic or rules only cannot be counted in words; the `why` keeps the decision traceable.
- 5.4: one change per version, from the most failing criterion or a goal, stated first, never a dropped change again, only in the mutable parts, the rest checked byte-identical before running. Written by the session. Why: every score change traces to one change; a broken version costs no reader calls.
- 5.5: `session` judges in the session; `agent`: one subagent per round, given only criteria, rules and answers, plus a second blind call for ties. Why: the agent judges answers as written, without knowing what the change meant to do.
- 5.6: check, hash, clean up an interrupted round, go on from the best result with the same hash (or round 0), up to `rounds` new versions per call. Why: more rounds without editing the case; an interrupted round is just redone.
- 5.7: stop on `rounds`, `plateau`, all passing with no `goals`, or a reader failing twice; report rounds, best against round 0, kept changes, still failing, why stopped, next command. Why: 'goals ask for nothing more' cannot be checked, so `plateau` ends goal work.
- 5.8: `promote [NNN]`: best with the current hash by default; one approval for the context folder, one per file for the copy-back; `edit_at` files are edited where they really live, `from` left alone. Step 5 done.
- 6.5: the result format is documented as `template.result.yaml`, like the case. Why: one commented example per file type.
- 6: `judge` kept, optional `made_by` added to `context` entries, `budget.tokens` not yet, `load` cut (workspace only), no `round` field. Templates and the test case updated. Step 6 done.
- 7: A's reader with `/context` read-only, `/work` as tmpfs, `--add-dir /context`, JSON output with answer, commands, time, tokens and model, timeout inside the container. Tried once: working.
- 8: scripts the run needs live next to the skill (`round.sh`, `result.py`); the session and its subagents never write their own, and judge by reading. Why: the first run wrote a regex scorer that passed by default.

## Test runs

| Date | Version | Case | Result | Notes |
| ---- | ------- | ---- | ------ | ----- |

## Open questions

- 1.4 (revised): no `edit_at`. `from` is where the content lives: `<file>` (a copy, written back whole) or `<file>:<line>` (where it is made, edited there, found from the line as it may move). `commit` stays optional. Why: one field for the source; the test case points straight at `catalog.ts:53`.
- 6.2 (revised): no `made_by`. Why: not needed; `from` says where the content lives.
- Commands: with no case named, run, `load` and `promote` take the `.case.yaml` open or selected in the IDE (or a file in its `runs/<case>/`), else the loaded case, else ask. Why: `/tune-context` with the case file open runs it, like `/tune-context <context>/<case>`.
- 8: `result.py parts <runs> NNN <start> <best> <selectors> [--locked ...]` finds the mutable parts of a version from the case's selectors (resolved on round 0 of the hash), writes `words` and `changes` to `tmp/NNN-parts.json` for `write`, and checks byte for byte that nothing else differs from the best version (a locked section's heading line stays locked). Replaces counting words, extracting `changes` and the `diff` check by hand. A case's first round is `000`. Why: the session wrote its own snippet for this in v017; words decide ties and `changes` is what promote copies back.
- Noise (2b): a close call, `passes` within `recheck` (case key, default 2) of the best either way, runs the version once more (`round.sh ... <count + 1>`) and decides on the share of checks passed. Promote asks every yes with AskUserQuestion, all in one call. Why: runs 017–018 and 003–004 were dropped on criteria their change didn't touch, and a lucky keep (002 at 168/168) made every later round look worse.
- Promoted names: `promoted/<case>-<YYYY-MM-DD-HH-MM>.yaml`, the time of the promote, and `promoted.at` with the time. Why: round numbers start again at `000` once `runs/` is deleted, so names by round neither sorted nor stayed unique.
