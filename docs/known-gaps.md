# Known gaps

Part of the docs of this repo; the overview and the rules are in [CLAUDE.md](../CLAUDE.md).

Things that behave in a way a Dev or User may not expect, and are not fixed. Check here before reporting one as a new bug; remove an entry when it is fixed.

## Conflicts between features in code files

Two ordinary features often change the same lines of a code file: each adds an import after the same line and an entry to the same `plugins: []` list of a `vite.config.js`. The [`union`](user-cli.md#merging-lists) and [`json`](user-cli.md#merging-json) strategies cover lists and JSON, and [stop and continue](user-cli.md#conflicts-stop-and-continue) keeps such conflicts apart, but nothing resolves them. What helps today:

- **Design the base so features add files instead of editing lines**: e.g. a folder the base loads, with one file per feature. A feature that only adds files never conflicts.
- **Run `npm run dev:check <base>`** before pushing, to see which pairs conflict.
- **Make a [combination](layers.md#combinations)** for a pair that conflicts in a way the base cannot avoid: the Dev fixes the conflict once, on the combination's branch.

Ideas for resolving them are in the todo list [.dev/docs/todo.md](../.dev/docs/todo.md).

## Not enforced, only documented

- **A feature behind its base undoes base changes in the User's project, silently** (see [Download](user-cli.md#download)). `dev:check` and `dev:release` report such features; nothing stops a `git push` of them.
- **A feature that lists a file its base ships in its `.startignore`** makes that file "deleted by the feature": it is removed from the User's project.
- **A combination behind one of its features takes that feature's later changes out of Users' projects, silently**: the other feature is its ancestor, so the diff to the combination undoes them. `dev:check` reports it, and `dev:update` or `dev:cascade` fixes it; nothing stops a `git push` of it.

## Not tested

- Downloads from a remote: degit's tarball mode, `--mode=git`, `listReleases()` with `git ls-remote`, and that degit takes refs such as `solid/tailwindcss@1.2.3`. A way in: let `--mode=git` take a `file://` URL, so the suite can use a local bare repo.
- `npx github:libstash/start#main ...` from [.dev/docs/development.md](../.dev/docs/development.md): it relies on npm building `dist/` through `prepare` when installing from git.
- The CI workflow has not run yet.
- CRLF projects are tested with CRLF files on Linux, not on Windows.
- A run that is killed is tested by putting `start.json` and `.start-pending/` in the state a kill leaves, not by killing a process.

## Smaller points

- **`create` refuses a folder that holds only `.git`** (after `git init`, or an empty clone); it needs `--force`.
- **`create` writes into the current folder when `<dir>` is left out**; the README does not say so.
- **A tip is recorded without its commit** (`solid/tailwindcss`), so a project cannot be rebuilt exactly, and an upgrade command would have no ancestor to start from.
- **A repeated mixin gives duplicate keys** (`node:` twice in `compose.yaml`); fixing them is left to the User.
- **`start.json` means two things**: the layer's settings and the project's manifest.
- **`dev:update`, `dev:cascade` and `dev:new` use the local base branch without fetching**, also when `origin` has a newer one.
- **A file-mode change alone is not a change** for the merge, and a merged file keeps the project's mode.
- **A JSON merge rewrites the file's formatting** (inline arrays are expanded), and JSON with comments, such as `tsconfig.json`, falls back to a text merge.
- **`--repo` takes any existing folder as a local repo**, so a folder `libstash/start` under the current folder would be used instead of GitHub.
- **Prerelease versions are accepted** (`tailwindcss@1.2.0-beta.1`), but `dev:release` never makes them.
- **A stacked feature cannot be added to a project started from a base release**, as it has no releases (see [Stacked features](layers.md#stacked-features)).
- **A combination is only added together with one of its features**: a project that has both before the combination exists (or got them from releases) never gets it, as the CLI has no snapshot of the two merged without it to use as ancestor.
- **One combination per feature added**, and only of two features: a feature with combinations with two features the project has gets the first only.
- **`dev:update` of a stacked feature whose parent is behind the base says "already up to date"**: it only looks at the parent. `dev:cascade` and `dev:check` see it.
