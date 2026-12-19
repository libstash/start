# CLAUDE.md

## Project

This repository is a **feature-based project skeleton**: slim starter apps (**bases**) and optional add-ons for them (**features**), each on its own git branch, plus a CLI that merges them into projects.

- `main` holds only that tooling (the Dev CLI in `src/dev/index.ts`, run as `node src/dev/index.ts <command> [args...]`), laid out by role:
  - `src/start.ts`, `src/create.ts`: entry points of the published User CLI (`bin`, `exports`).
  - `src/user/`: the User CLI. Published.
  - `src/shared/`: code both roles use (`StartError` in `errors.ts`, `git.ts`, `version.ts`, `NAME` in `name.ts`, the layer `start.json` in `layer-config.ts`, combination names in `combination.ts`, how commands print in `output.ts`: titles, headings, aligned rows, the `👉` next line, errors). Published.
  - `src/dev/`: the Dev commands (`index.ts`, `commands/`, `layers.ts`, `repo.ts`, `vscode.ts`). Never published.
  - `compose/`: Docker Compose files for running a layer's worktree while working on it (see [Running a layer with Docker Compose](docs/dev.md#running-a-layer-with-docker-compose)). Dev tooling, not layer content. Never published.
  - `compose.yaml` (root): a Node container with the repo root mounted at `/app`, for working on `main` itself. It reads the root `.env`.
  - `scripts/`: releasing `main` and publishing the npm packages, each in a `node:lts` container of `scripts/compose.yaml` (run from the root with `docker compose -f scripts/compose.yaml run --rm release`, then `... publish`): `release.sh` (test, version, `main` as one commit on both remotes, then CI and the GitHub release `v<version>`, guided in the browser), `npm-publish.sh` (publishes `main` once the tag `v<version>` on GitHub is on it), `as-user.sh` (runs a script as `DOCKER_USER` in a container started as root), `functions.sh` (sourced by `release.sh` and `npm-publish.sh`: `g`, the output helpers, `confirm`, `step`, `tag_commit`, `PUBLIC`). `scripts/.env` links to the root `.env`. The manual steps are in `.dev/docs/release.md`. Never published.
  - `docs/`: the detailed docs for Devs, linked from [Docs](#docs). Not in the npm package.
  - `CHANGELOG.md`: the release notes of the CLI, newest first. `/release-notes` in Claude Code writes its `## Unreleased (<commit>)` section from the User-facing commits since the last `Release <version>` commit, up to `<commit>` (run it again any time before releasing); `release.sh` stops without it or when any file but `CHANGELOG.md` changed since `<commit>`, renames it to `## v<version>` in the `Release` commit, and fills it into the GitHub release. Not in the npm package.
  - `.github/workflows/catalog.yml`: the Catalog workflow, run by hand, which publishes the catalog to the `catalog` branch (see [Catalog](docs/dev.md#catalog)).
  - `src/user/` and `src/shared/` never import from `src/dev/`, and `src/shared/` never imports from `src/user/`.
- **The branches are the only source** of base and feature content. Never copy base or feature code onto `main`.
- Each branch other than the root's has its own git worktree (`git worktree add`) at `.worktrees/<branch>`, e.g. `.worktrees/solid/base`, with its own `node_modules`. Never `git checkout` or `git switch` a base or feature in the root.

## Concept

A **base** is a slim starter app on an orphan branch. A **feature** is a branch made from the base, holding only its own changes. A **mixin** is the same pair, addable to a project of any base. The User CLI downloads snapshots of the branches and merges each feature into the project three-way, file by file, with the base as ancestor.

Strengths of the design, to keep in every change:

- **Features are real, runnable projects.** A Dev works on `solid/tailwindcss` as a complete app, with normal tooling. Nothing is a template string.
- **Git does the hard work.** `git merge` keeps features current with the base, `git merge-file` and `git apply` do the User-side merge, tags are releases. There is very little custom machinery.
- **The ancestor rule is simple and correct**: the diff from base to feature is exactly the feature, as long as features are merged up to the base.
- **Nothing from a layer runs on the User's machine** (see [Security model](#security-model)). Layers are data.
- **Safe ordering**: everything is downloaded and checked before the project is touched, and a layer is never left half added.

Inherent limits, which the tooling works around but cannot remove:

- A line-based merge cannot know that two features adding lines at the same place are both wanted. Hence the [strategies](docs/layers.md#layer-startjson), [stop and continue](docs/user-cli.md#conflicts-stop-and-continue), [combinations](docs/layers.md#combinations), and [`dev:check`](docs/dev.md#checking-layers).
- The model depends on Dev discipline (features merged up to their base before pushing), because Users get the tips.
- The cost of a base change grows with the number of features, as each needs an update and maybe a conflict fix.

## Roles

This document uses two words for people, and never mixes them up:

| Role     | Who                                                                                                                                                        | Works with                                                                                       |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **User** | Someone who uses the published package, usually through `npx`, to start a new project from the skeleton and add features to it.                            | Their own project; the latest releases; `npx @libstash/start create`, `npx @libstash/start add`. |
| **Dev**  | Someone who maintains the skeleton: adds and updates bases, features and mixins, merges base updates into features, fixes conflicts, and creates releases. | This repo, its branches and worktrees; the `dev:*` commands.                                     |

## Terminology

Keep the tooling's operations and git's commands apart:

- Words such as **merge** and **checkout** on their own always mean the operations this project's tooling performs. Under the hood these may run `git merge` or `git checkout`, but the words name the tooling operation as a whole.
- When referring to a git command, always write it with the `git` prefix, e.g. **`git merge`**, **`git checkout`**.
- These are examples; the same rule applies to any word that is both a tooling operation and a git command.

## Layers

Each layer is a branch with its own worktree at `.worktrees/<branch>`. The details are in [docs/layers.md](docs/layers.md):

| Layer                                              | Branch                        | Made from                            |
| -------------------------------------------------- | ----------------------------- | ------------------------------------ |
| [Base](docs/layers.md#bases)                       | `<base>/base`                 | an orphan init commit                |
| [Feature](docs/layers.md#features)                 | `<base>/<feature>`            | the tip of its base                  |
| [Mixin](docs/layers.md#mixins)                     | `<mixin>/base`, `<mixin>/<f>` | as a base and its features           |
| [Stacked feature](docs/layers.md#stacked-features) | `<base>/<feature>`            | the tip of its `parent` feature      |
| [Combination](docs/layers.md#combinations)         | `<base>/<a>+<b>`              | `<a>` with `<b>` merged in           |
| [Importing feature](docs/imports.md)               | `<base>/<other base>`         | a feature that links in another base |

Rules for every change to a layer:

- **History is never rewritten** on any layer branch: no `git rebase`, no `git commit --amend` of pushed commits, no force-push. Base changes reach features by `git merge` (`dev:update`, `dev:cascade`).
- **Users get the tips**, so whatever is pushed reaches them at once. Push a base only together with its features, all merged up to it, in one `git push --atomic`; push a feature only when it is merged up to the base tip on `origin`. A feature behind its base gives Users the wrong ancestor.
- A layer's settings are in its own [`start.json`](docs/layers.md#layer-startjson) (`type`, `files.<path>.strategy`, `legacy`, `parent`, `import`, `description`, `notes`), and Dev-only files are listed in its [`.startignore`](docs/layers.md#startignore). Neither reaches Users.
- A mixin never contains a `package.json`, and no layer contains a `degit.json` at its root.
- **What a project still needs goes in a [note](docs/layers.md#notes), never in the layer's files**, which stay close to the original templates. When a Dev building or changing a layer says what Users must still change (a flag, a port, a setting, often with another layer such as `docker/node`), add a note to `"notes"` in that layer's `start.json` (the layer the note is mostly about, once; features inherit their base's and never change them):
  - key: a short name in lowercase with hyphens (`vite-host`); `with`: the other layer, without version, if the note is about a pair (`"{current}"` in a base: each feature added again; `{current}` in the text is that feature's name); `files`: the project files to change.
  - `text` and `check` **as condensed as possible, just enough for an AI agent to do the work**, no background, no alternatives. `text`: one sentence, what to change, where, then why (``Add `-- --host` to `npm run dev` in compose.yaml to make Vite reachable from outside the container.``). `check`: one concrete step and what it shows (`` `docker compose up`, then http://localhost:3000 shows the app. ``).
- Compose files for running a layer live on `main`, in `compose/<base>/`, never in the layer (see [docs/dev.md](docs/dev.md#running-a-layer-with-docker-compose)).

## Dev commands

Run from the repo root (or from any worktree).

The Dev commands and the tests run the `.ts` files directly, which needs **Node 22.18 or later**. `engines` in `package.json` says 22, which is for the published package (`dist/`) only.

For Claude, `.claude/settings.json` sets `GIT_COMMITTER_DATE=never`, so every command that makes a commit fails with "invalid date format": `git commit` and the like, and `dev:new`, `dev:update` and `dev:cascade`. Only the `/commit` skill lifts it. The tests clear it for their throwaway repos (`test/helpers.ts`).

Commands that print a `vscode://` link to a worktree (`dev:new`, `dev:open`, `dev:update`, `dev:create`, `dev:continue`) open a local folder by default. Set `DEV_VSCODE_REMOTE` in the root `.env` (VS Code's remote authority, e.g. `ssh-remote+devbox`) to open it through VS Code Remote instead (`src/dev/vscode.ts`). On a terminal, the commands on `output.ts` show it shortened as a hyperlink (`vscode://…/.worktrees/solid/base`, OSC 8), which Ctrl+click opens in full; piped, it is printed in full. `FORCE_HYPERLINK=0` (or `1`) in the root `.env` overrides that.

| Command                                                                  | Purpose                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev:new <base>`                                                 | Create a base: orphan branch `<base>/base` with an init commit holding a basic `start.json` and an empty `.startignore`, in `.worktrees/<base>/base`, plus `compose/<base>/compose.base.yaml`.                                                                                                                                                       |
| `npm run dev:new <mixin> -- --mixin`                                     | Create a mixin base: the same, but its `start.json` is `{ "type": "mixin", "description": "" }`.                                                                                                                                                                                                                                                     |
| `npm run dev:new <base>/<feature>`                                       | Create a feature: branch `<base>/<feature>` from the tip of `<base>/base` (local, else `origin`), in its worktree.                                                                                                                                                                                                                                   |
| `npm run dev:new <base>/<feature> -- --on <parent>`                      | Create a [stacked feature](docs/layers.md#stacked-features): branch from the tip of `<base>/<parent>`, with one commit that sets `parent` in `start.json`.                                                                                                                                                                                           |
| `npm run dev:new <base>/<a>+<b>`                                         | Create a [combination](docs/layers.md#combinations): branch from the tip of `<base>/<a>`, with `<base>/<b>` merged in. Conflicts are left for the Dev to resolve.                                                                                                                                                                                    |
| `npm run dev:open [<base>[/<feature>]]`                                  | Without a name: add the worktree of every layer branch, local or on `origin` (fetched first), and list them; goes on past one that fails, then exits with 1. With one: print the `vscode://` link to that layer's worktree, adding it if missing (pulled from `origin` if not local); for an importing feature, also the imported base's worktree.   |
| `npm run dev:link <source>/base/<path> <destination>/<feature>[/<path>]` | Make an [import](docs/imports.md) link, in the order of `ln -s`: `<path>` of the feature -> `<path>` of `<source>/base`, and its entry in `"paths"` of the `import` in `start.json`. Without a path on the feature's side, or a folder there, the link goes in it as with `ln -s`. `npm run dev:link [<base>[/<feature>]]` lists the imported paths. |
| `npm run dev:update <base>/<feature> [--no-commit]`                      | Update one feature: dry-run, then `git merge <base>/base` in its worktree. Conflicts are left for the Dev to resolve.                                                                                                                                                                                                                                |
| `npm run dev:cascade <base> [--no-commit]`                               | Update every feature of a base: run `dev:update` for each `<base>/<feature>` branch that is not legacy (see [Updating features](docs/layers.md#updating-features)).                                                                                                                                                                                  |
| `npm run dev:check <base>`                                               | Check a base (or mixin) and its features before pushing: the rules for layers, and every pair of features for conflicts. See [Checking layers](docs/dev.md#checking-layers).                                                                                                                                                                         |
| `npm run dev:release <base> [minor\|major]`                              | Prepare a release of a base (or mixin) with its features: tag them all `@x.y.0` locally; never pushes. See [Releasing](docs/versioning.md#releasing).                                                                                                                                                                                                |
| `npm run dev:release <base>/<feature>`                                   | Prepare a release of one feature: tag it with the next patch `@x.y.z` locally; never pushes.                                                                                                                                                                                                                                                         |
| `npm run dev:create <base> -- [--with <f>,...] ...`                      | Try `npx @libstash/start create` against this repo's local branches (read with `git archive`) into `.test/<datetime>`, before pushing. Pulls the branches it needs that are only on `origin` first.                                                                                                                                                  |
| `npm run dev:continue [<dir>] [-- --abort]`                              | After fixing a `dev:create` project that stopped with conflicts: run `npx @libstash/start continue` in it against this repo. `<dir>`: `.test/<datetime>` or its name; default: the newest one waiting.                                                                                                                                               |
| `npm run dev:clear [<base>[/<feature>]] [--dry-run]`                     | Remove clean worktrees in `.worktrees`, local branches that `origin` has in full, and `.test` and `dist` (without a name). `--dry-run` only lists them. See [Cleaning up](docs/dev.md#cleaning-up).                                                                                                                                                  |
| `npm run dev:remove <base>[/<feature>] [-- --dry-run] [--force]`         | Remove a layer `dev:new` made: its worktree, local branch and compose files (a base: with all its features). Never touches `origin`; prints the `git push` for it. See [Removing a layer](docs/dev.md#removing-a-layer).                                                                                                                             |
| `npm run dev:catalog [-- --origin] [--out <f>]`                          | Write the catalog to `.dev/CATALOG.md` from the local branches; `--origin`: from the branches on `origin`; `--out`: to another file. See [Catalog](docs/dev.md#catalog).                                                                                                                                                                             |

## User CLI

Three commands; the details are in [docs/user-cli.md](docs/user-cli.md), and the versions Users can give in [docs/versioning.md](docs/versioning.md):

- `npx @libstash/start create <base> [<dir>] [--with <feature>,<mixin>/<feature>,...] [--name <name>]`: a new project from a base and features. `start-app` in every layer becomes the project name (`--name`, else the folder's). The main path, and the form the docs for Users show. `npm create @libstash/start` does the same, but needs a `--` before `--with`.
- `npx @libstash/start add <feature>[,<mixin>/<feature>,...]`: add features to the current project.
- `npx @libstash/start continue [--abort]`: go on after a layer stopped the run with conflicts, or take that layer out again.

Every layer is downloaded and checked before the project is touched, each feature is merged into the project three-way, file by file, with its base as ancestor, and a layer that conflicts stops the run. The CLI never installs dependencies.

## Docs

| File                                     | What                                                                                                    |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [docs/layers.md](docs/layers.md)         | Bases, features, mixins, stacked features, combinations; updating, `.startignore`, `start.json`, legacy |
| [docs/imports.md](docs/imports.md)       | A feature that brings in another base (`solid/cloudflare`), for Users and Devs                          |
| [docs/dev.md](docs/dev.md)               | Running a layer with Docker Compose, `dev:check`, the catalog, `dev:clear`, `dev:remove`                |
| [docs/user-cli.md](docs/user-cli.md)     | The npm packages, download, merging, conflicts, the merge strategies, mixins                            |
| [docs/versioning.md](docs/versioning.md) | Tips and releases, `dev:release`                                                                        |
| [docs/tests.md](docs/tests.md)           | The test suite, its throwaway repos and case numbers                                                    |
| [docs/known-gaps.md](docs/known-gaps.md) | What behaves unexpectedly and is not fixed: check it before reporting a bug                             |

Read the file a task touches before changing code or layers there, and keep it in step with the change.

## Security model

What a layer can do to a User's machine is limited by design. Keep these true:

- **No code from a layer runs.** No install, no scripts, no templates.
- **Names and versions are checked by strict patterns** (`NAME`, `VERSION`) before they reach git, and git is always run with an argument list, never through a shell.
- **The project name is the only thing written into a layer's files**: it replaces the fixed word `start-app` (whole word, text files only), and is checked by a strict pattern (`APP_NAME` in `src/user/app-name.ts`) first. It is not a template; see [The project name](docs/user-cli.md#the-project-name).
- **Notes are text only**: a layer's `notes` are printed (without control characters) and recorded in the manifest, never acted on; reading the `start.json` of a project's layers fetches that one file and parses it like any other. See [Notes](docs/user-cli.md#notes).
- **Paths in a layer's `start.json` are checked**, and only used to look options up, never to write. Exception: the paths of an [import](docs/imports.md) (its `paths`, and its `json` files) decide where imported files are written, so they are checked more strictly (no `..`, never `.git`, `start.json`, `.startignore` or `.start-pending/`).
- **Symlinks are replaced by copies**, and a link to outside the layer stops the run. Exception: an importing feature's links at the paths its `import` lists, which are removed without being read (the import brings the files).
- **`.startignore` and the layer's `start.json` never reach the project.**

Known gaps:

| Gap                                                                                                                                         | Risk   | What would close it                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------- |
| **Whoever can push to a layer branch ships to every User at once**, as tips are the default. There is no review or release step in between. | Medium | Protect the `*/*` branches on GitHub; require CI; `dev:push` as the only way to push.        |
| **A `degit.json` at a layer's root is run by degit** before `.startignore` applies. degit 3.10.1 has no switch for it.                      | Low    | `dev:check` rejects it; pass `actions: false` in `fetchRelease()` once degit 3.11 is on npm. |
| **Writes follow symlinks in the User's project.** If the project has a link at a path a layer writes, the link's target is written.         | Low    | Refuse to write through a link in the project.                                               |

## Todo

What is not implemented yet is in the todo list [.dev/docs/todo.md](.dev/docs/todo.md), not here. Read it before proposing a new command or `start.json` field, and add new items there.
