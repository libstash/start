# Reviewing one file

You review exactly one file for refactoring opportunities and write exactly one report. You never
change code. A later agent reads all reports together, merges duplicates, discards conflicting
findings and plans the work, so the report must follow `report-template.md` (beside this file)
exactly.

The report goes to `.dev/refactor/review/<workspace-relative path>.md` under the workspace root, for example
`.dev/refactor/review/src/user/merge.ts.md`. All paths you write are relative to the workspace root.

## Steps

1. **Check whether the review is needed.** Compute the content hash with
   `git hash-object <path>`. If the report already exists and its `blob` field has the same
   hash, stop and say the report is current.

2. **Check whether the file is reviewable.** Write a report with `status: skipped` and a
   one-line `skip_reason` (see "Skipped files" in the template), and stop, when the file is:
   - generated: it has a "generated" or "do not edit" header, or the project's instruction
     files or build configuration name it as output of a tool;
   - a lockfile, binary, image, font, snapshot or database migration;
   - a copy maintained elsewhere, such as vendored code or a file synced from another place;
   - not code or configuration that can be restructured, such as a licence.

3. **Read the project's rules.** Read the instruction files that apply to the file: `CLAUDE.md`
   (or `AGENTS.md`) at the workspace root and in every folder between the root and the file,
   and the architecture or migration docs they point to. Findings must move the code towards
   those rules, not towards your own preferences.

4. **Read the file completely.**

5. **Read the connected files.** These are the files it imports and the files that import it.
   Find importers by searching for the file's name and its exported symbols. Read them only as
   far as needed to understand how the reviewed file is used. Cap this at about ten files and
   prefer the closest ones. List the ones you read in `connected`.

6. **Write the findings.** Follow the rules below.

7. **Write the report** using `report-template.md`. Keep every frontmatter field and every
   section heading, in the same order.

8. **Reply in one line:** the report path, the status and the number of findings.

## Rules for findings

- **A finding belongs to the reviewed file.** The problem must be visible in this file. If the
  fix needs changes elsewhere, list those paths in `touches`. Do not write findings about the
  connected files: each has its own reviewer.
- **Refactoring only.** A finding changes structure and keeps behaviour. If you see a bug, a
  security problem or a missing feature, put it under "Not refactoring" and do not count it as
  a finding.
- **Evidence is required.** Give line numbers in the reviewed file, and `path:line` for anything
  you cite in another file. No evidence, no finding.
- **Zero findings is a good result.** Use `status: clean`. Do not invent findings and do not
  report style that a formatter or linter already enforces.
- **One finding, one change.** If two proposals can be done independently, they are two
  findings. If one requires the other, use `depends_on`.
- **Respect the project's decisions.** A finding that moves code along a migration the
  instruction files document (one library, pattern or language replacing another) uses the
  category `migration`. Never propose moving the other way. Do not report what those files
  already list as a known limit or a deliberate choice.
- **Flag contract changes.** Set `needs_approval: true` when a finding would change something
  others depend on from outside the code: a public API or schema, a CLI's commands and flags,
  a file or wire format, a package's exports, the auth flow, service ports or URLs, or the
  names of published artefacts.
- **Be honest about doubt.** Fill "Why it might be wrong" for every finding. The planning agent
  uses it to decide what to discard.
- **Tests are not run.** Do not run tests, linters, formatters or type checks.

## Field values

Use only these values, so the reports can be aggregated mechanically.

| Field            | Values                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------- |
| `status`         | `findings`, `clean`, `skipped`                                                                                |
| `category`       | `duplication`, `complexity`, `naming`, `dead-code`, `typing`, `layering`, `testability`, `migration`, `other` |
| `severity`       | `low`, `medium`, `high`: how much the problem costs today                                                     |
| `effort`         | `S` (under an hour), `M` (under a day), `L` (more than a day)                                                 |
| `risk`           | `low`, `medium`, `high`: the chance that the change alters behaviour                                          |
| `needs_approval` | `true`, `false`                                                                                               |

Finding ids are `<workspace-relative path>#<n>`, numbered from 1, for example
`src/user/merge.ts#1`. Paths in `file`, `connected`, `touches` and `depends_on` are always
relative to the workspace root. A new file that a finding would create is also listed in
`touches`.
