---
file: <workspace-relative path of the reviewed file>
blob: <output of git hash-object>
reviewed: <YYYY-MM-DD>
status: <findings | clean | skipped>
skip_reason: <one line, only when status is skipped, otherwise leave empty>
connected:
  - <workspace-relative path of each connected file that was read>
findings:
  - id: <path>#1
    title: <imperative, under 80 characters>
    category: <duplication | complexity | naming | dead-code | typing | layering | testability | migration | other>
    severity: <low | medium | high>
    effort: <S | M | L>
    risk: <low | medium | high>
    needs_approval: <true | false>
    touches:
      - <every file the change would edit or create, including the reviewed file>
    depends_on:
      - <ids of findings that must land first, or leave the list empty>
---

# <workspace-relative path of the reviewed file>

## Summary

Two or three sentences: what the file is responsible for, who uses it, and its overall state.

## Findings

Repeat this block once per finding, in the same order as the frontmatter. When there are no
findings, write "None." here.

### <path>#1: <title>

**Evidence:** Line numbers in the reviewed file, and `path:line` for anything cited elsewhere.

**Problem:** What it costs today, in one or two sentences.

**Proposal:** The concrete change, specific enough that another agent could carry it out.

**Behaviour to preserve:** What must work exactly as before, and which existing tests cover it.

**Why it might be wrong:** The strongest reason not to do this, or what you could not verify.

## Not refactoring

Bugs, security concerns or missing behaviour noticed during the review. One bullet each with
line numbers. Write "None." when there is nothing.

## Notes for the planner

Anything that helps merge or order this file's findings with others: a shared helper that
several files probably need, a suspected duplicate of a finding in a connected file, or a
sequence constraint. Write "None." when there is nothing.

<!--
Skipped files: everything above describes a reviewed file. When `status` is `skipped`, the report
is only the frontmatter, with `skip_reason` filled in and both lists empty (`connected: []`,
`findings: []`), followed by the `# <path>` heading. Leave out the sections.

Do not copy this comment into a report.
-->
