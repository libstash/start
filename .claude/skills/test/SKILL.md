---
name: test
description: Run the test suite (node:test, test/*.test.ts) for the Dev commands and the User CLI, and report the results. Only when the user asks to run the tests or types /test; the full suite takes over a minute, so never run it on your own after a change.
---

# Test

The facts about the tests (throwaway repos, `.test/run/<file>`, case numbers, test layers) are in docs/tests.md.

After changing code without being asked to test, do not run anything: say which test files the change affects (see below), and let the user decide.

## What to run

From the repo root, only the files the change touches:

| Changed                                            | Run                                      |
| -------------------------------------------------- | ---------------------------------------- |
| `src/user/`, `src/start.ts`, `src/create.ts`       | `node --test test/user.test.ts`          |
| `src/dev/`                                         | `node --test test/dev.test.ts`           |
| `src/shared/`, `test/helpers.ts`, `test/layers.ts` | `npm test` (both)                        |
| `package.json`, `packages/`, the build             | also `npm run test:pack` (slow, network) |
| Asked for everything                               | `npm run test:all`                       |

What the user names (a file, a case, "all") overrides the table.

While fixing a failure, run only the cases concerned: `node --test --test-name-pattern "c4[0-9]" test/user.test.ts`. In `dev.test.ts` the cases build on each other (`c1`–`c9` make the layers), so a case run alone there can fail for that reason only; run the whole file before reporting such a failure.

Give each command a timeout of several minutes.

## Report

1. A summary: which files ran, tests passed, failed, skipped, and the duration.
2. For each failure: the case, the assertion that failed, and the relevant part of the expected/actual diff or command output. Look in `.test/run/<file>/cases/c<N>` and the repo there when the output alone does not show the cause, and point to the likely place in `src/`.
3. Do not change any code unless asked.
