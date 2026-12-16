# Tests

Part of the docs of this repo; the overview and the rules are in [CLAUDE.md](../CLAUDE.md).

Tests use Node's built-in runner (`node:test`), in `test/`:

| Command             | Runs                                                                                                                                                                                               | Speed           |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `npm test`          | `dev.test.ts` (`dev:new`, `dev:link`, `dev:update`, `dev:cascade`, `dev:check`, `dev:open`, `dev:release`, `dev:clear`, `dev:remove`, `dev:continue`, `dev:catalog`) and `user.test.ts` (User CLI) | a few seconds   |
| `npm run test:pack` | `pack.test.ts`: `npm pack` both packages, install them, run them as Users do                                                                                                                       | slower, network |
| `npm run test:all`  | all of them                                                                                                                                                                                        |                 |

- Each test file works in a **throwaway repo**, `.test/run/<file>/repo`: a new git repo holding a copy of the working tree (uncommitted changes included), with `node_modules` linked in. The test layers (`test/*`, `test-mixin/*`) are branches of that repo only; the tests never touch this repo's branches or worktrees.
- `.test/run/<file>` is wiped when the file starts and kept afterwards, for inspection. User projects are in `.test/run/<file>/cases/c<N>`.
- Cases are numbered `c1`…`c97` (with a `c1b`, and no `c55`); run some with `node --test --test-name-pattern "c2[0-9]" test/user.test.ts`.
- Every test passes a local folder as `--repo`, so only `fetchLocal()` (`git archive`) downloads anything. The degit tarball download, `--mode=git`, the raw GitHub read of a layer's `start.json` for its notes (only its URL, c96f) and the `git ls-remote` lookups of releases and combinations are **not tested** (see [Known gaps](known-gaps.md)).
- `test/layers.ts` holds the test layers' content, and `buildLayers()` builds them for the files that need them; `buildStacked()` builds the `stk/*` layers for stacked features, `buildCombinations()` the `cmb/*` layers for combinations.
- In Claude Code, `/test` runs the tests and reports the results.
- `npm run typecheck` checks `src/` and `test/` with `tsc`; `npm run format:check` checks the formatting of every file Prettier knows that git does not ignore. CI (`.github/workflows/ci.yml`) runs both and `npm run test:all` on every push and pull request to `main`, on Node 22, 24 and 26.
- `src/dev/merge-driver.ts` runs as a git merge driver during `dev:update`, with `process.execPath`; c78 and c79 test it.
- `--no-commit` (`dev:update`, `dev:cascade`) also works without `--`: npm then reads it as its own `--no-commit-hooks` and passes on only `npm_config_commit_hooks=""`, which `noCommitFlag()` in `update.ts` reads.
