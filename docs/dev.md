# Dev commands in detail

Part of the docs of this repo; the overview and the rules are in [CLAUDE.md](../CLAUDE.md).

## Running a layer with Docker Compose

Compose files for running a base or feature while working on it live on `main`, in `compose/<base>/`, never in the layer's worktree. Each mounts its layer's worktree, so the layer stays free of Dev-only files and needs no `.startignore` entry for them.

- `npm run dev:new` makes them (`addCompose()` in `src/dev/commands/new.ts`), copying `compose/.skel` into `compose/<base>/` and filling in `__BASE__` and `__LAYER__`:
  - A base or mixin base gets `compose.base.yaml`, with the full service.
  - A feature gets `compose.<feature>.yaml` from `compose.feature.yaml`. Its service `extends` the base's (`base` in `compose.base.yaml`) and only replaces the mount (compose merges `volumes` by container path), so it follows later changes to `compose.base.yaml`. It also gets `compose.base.yaml` if that is missing (e.g. a base pulled from `origin`), so the `extends` works.
  - Other entries, such as the `.env` link, are copied as they are, links kept as links.
  - It never overwrites: what `compose/<base>/` already has is kept. The Dev adjusts the new file to the layer and commits it on `main`. Change `compose/.skel` to change what new layers get.
- One file per layer, named `compose.<layer>.yaml`. The `compose.*.yaml` name makes VS Code show its **Run All Services** button.
- No variables need to be set by hand: the worktree path is written in the file (`source: ../../.worktrees/<base>/<layer>`, `target: /app`).
- The mount is a `type: bind` with `create_host_path: false`, so starting a layer whose worktree is missing (e.g. after `dev:clean`) fails with "bind source path does not exist". The short form (`<path>:/app`) would make an empty folder owned by root there instead, which the Dev cannot remove and which blocks `dev:open`.
- Values that differ per Dev, such as `user: ${DOCKER_USER}`, come from the root `.env` (see `.env.example`). Compose reads `.env` only from the compose file's own folder, so each `compose/<base>/` has a committed symlink `.env -> ../../.env`, allowed by `!compose/*/.env` in `.gitignore`. Git stores only the link, never the root `.env`'s contents.
- Every file in `compose/<base>/` sets the same project `name: <base>`, and names its service after its layer (`base`, `tailwindcss`). So Docker shows all containers of a base in one group, as `<base>-<layer>-1`, and starting one layer does not replace another's container, which it would if two files had a service of the same name.
- Every file uses port 3000 by default, so only one layer runs at a time unless the Dev changes it.
- A feature that needs more (a database, ...) adds those services to its own file, named `<feature>-<service>` (`dexie-db`), as service names must differ between the files of a base.
- Run with the button, or `docker compose -f compose/solid/compose.base.yaml up`. The worktree must exist (`npm run dev:open <base>[/<feature>]`).
- The files are excluded from the npm package, which publishes only `dist/`.

## Checking layers

`npm run dev:check <base>` (`src/dev/commands/check.ts`) shows a Dev what Users would meet, before anything is pushed. It only reads the branches (committed changes, with `git archive`) and writes projects into `.test/check/<base>/`, wiped at the start and left for inspection. It exits with 1 if a rule is broken or anything conflicts.

1. **Rules**, for the base and every feature that is not legacy:
   - `start.json` is valid, and a feature has its base's `type`;
   - no `degit.json` at the root;
   - a mixin holds no `package.json`;
   - a feature is merged up to its base. One that is not is reported and left out of step 2, as its merges would use the wrong ancestor.
   - a [stacked feature](layers.md#stacked-features) is merged up to its parent, which is a feature here that passes these rules; no `parent` leads back to itself, and no mixin feature has one.
   - a [combination](layers.md#combinations) has a valid name (two different features, in alphabetical order), is not a mixin's, and is merged up to both its features, which are features here that pass these rules.
   - a feature that [imports](imports.md) another base is not a mixin's nor a base, imports a base here that is not its own nor a mixin, imports something, and links into it only as `dev:link` does, with valid paths.
2. **Conflicts**: each feature on its own, then every pair of features, is added to a new project with the User CLI from this repo, as `dev:create` does. A layer that stops with files to fix by hand is a conflict, listed with its files and the project's folder.
   - A base: `create <base> --with <a>,<b>`.
   - A mixin: `add <mixin>/<a>,<mixin>/<b>` to an empty project, and also `<a>,<a>`, as a mixin feature can be added twice.
   - A pair is tried in one order only, and not when one of the two already conflicts on its own.
   - A stacked feature is not paired with the features it is built on: alone, it already brings them.
   - A combination is not tried alone or paired: the pair of features it joins gets it, as Users do.
3. **Imports**: every feature that [imports](imports.md) a base, with each feature of that base (`create solid --with cloudflare,cloudflare/hono`, in `.test/check/<base>/solid.cloudflare+cloudflare.hono`): the base's own importers, and the features of other bases that import it (also alone), as a change to it reaches their Users at once.
4. **Warnings**, which do not change the exit code: a layer without a `description`, a feature (not a combination) with the one it inherited unchanged from its base or parent, and a section of the published catalog (`origin/catalog`, as last fetched) that differs from what `dev:catalog` writes from the local branches (see [Catalog](#catalog)).

What to do about a pair that conflicts: mark a list file `union` ([Merging lists](user-cli.md#merging-lists)), mark a JSON file `json`, change the base so the two features no longer edit the same lines (e.g. one file per feature in a folder the base loads), or, if none of these fits, make a [combination](layers.md#combinations) of the two and fix the conflict there.

## Catalog

The catalog, `CATALOG.md`, lists every base, feature and mixin, with what each is. It is generated by `npm run dev:catalog` (`src/dev/commands/catalog.ts`), never written by hand, so it cannot drift from the branches: they stay the only source. There are two copies, and neither is on `main`:

| Copy          | Where                                     | From                                                                                                  | Made by                                                  |
| ------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| The Dev's     | `.dev/CATALOG.md`, not committed          | Every `*/*` branch here: the local one, else `origin`'s as last fetched (nothing fetched); local tags | `npm run dev:catalog`, any time                          |
| The published | `README.md` alone on the `catalog` branch | The `*/*` branches and tags on `origin`, after `git fetch --prune origin`                             | The Catalog workflow on GitHub, run by hand (`--origin`) |

Where the content comes from:

| In the catalog                        | From                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------- |
| Bases, features, mixins, combinations | The `*/*` branches (see above)                                         |
| What each one is                      | `description` in the layer's [`start.json`](layers.md#layer-startjson) |
| Mixin, legacy, stacked, imports       | `type`, `legacy`, `parent` and `import` in the same file               |
| A combination's two features          | Its name (`src/shared/combination.ts`)                                 |
| Latest release                        | The tags `<base>/<layer>@<x.y.z>`; `-` if none                         |

- The Dev's copy shows work not pushed yet (layers, descriptions, tags), to look at before pushing. `.dev/` is ignored by `main`; it is the `dev` branch's worktree, whose own `.gitignore` lists `/CATALOG.md`. Without a `.dev/`, the command makes the folder. `--out <file>` writes elsewhere.
- `--origin` reads what Users get: `start.json` with `git show origin/<branch>:start.json`, the releases with `git ls-remote --tags`. A layer that is only local is not listed until it is pushed. It stops if there is no `origin`, or it cannot be fetched.
- A `start.json` that is not valid shows as its error in the layer's row.
- Layout: one section per base, then one per mixin, sorted by name. Each starts with the base's `description`, the command to start a project from it (or to add a mixin's feature) with the base's latest release, and, for a base that features of other bases import, those importers, then a table of its features: name (as Users write it in `--with`), description, notes (`on <parent>`, `imports <other>/base`, `legacy: <message>`), latest release. Combinations come last in their base's section, as "added by itself with `<a>` and `<b>`"; Users never name them. A mixin's base is not listed as a row, only its features, as Users only name those.
- The first line says it is generated, by which command, and not to edit it.
- Output is sorted and holds no date, so running it twice gives the same file and the diff shows only real changes. Tables are padded as Prettier pads them, so formatting the file changes nothing.
- A feature whose `description` is missing, or the one it inherited unchanged, shows "_No description._".
- On the `catalog` branch the file is `README.md`, so GitHub shows it when the branch is opened; elsewhere it is `CATALOG.md`. Its link to the project's README is absolute, as a relative one would lead to itself there.
- `dev:catalog` never commits. Only the Catalog workflow commits, on the `catalog` branch.
- `README.md` links to the published copy for Users (`https://github.com/libstash/start/blob/catalog/README.md`). It is not in the npm package.

`description`:

- One line, no Markdown other than inline code (an empty one, as `dev:new` writes it, counts as none), at most about 80 characters: what the layer adds, not how (`"Tailwind CSS 4 with its Vite plugin"`).
- Each layer sets its own. A feature inherits its base's (or parent's) `start.json`, so the Dev changes the line on the feature's branch after `dev:new`. `dev:check` warns about a layer that has none, or a feature that still has the one it inherited; it does not fail on it. A combination keeps the one of `<a>` it was made from, or sets its own; the catalog shows "`<a>` with `<b>`" unless it differs from both its features'.
- A base or parent that changes its `description` changes a line every feature built on it has changed too, so a plain `git merge` would conflict there on each **update**. `dev:update` and `dev:new` (for a combination, where `<a>` and `<b>` both set one) resolve a conflict in the `description` line of `start.json` by keeping the merging layer's own: the layer's `start.json` always gets the merge driver `src/dev/merge-driver.ts --layer-config`, which merges it as text, with theirs given ours' `description` line first when both sides changed it. Any other conflict in `start.json` is left to the Dev as usual.

Keep it current:

- After pushing a new layer, a `description` change, a legacy mark or a release: run the Catalog workflow (`.github/workflows/catalog.yml`; on GitHub, Actions → Catalog → Run workflow, or `gh workflow run catalog.yml`). It runs `node src/dev/index.ts catalog --origin --out <temp>`, puts the file on the `catalog` branch as `README.md` (made as an orphan branch the first time), and commits and pushes it as `github-actions[bot]` only if it changed. Nothing runs it on a push.
- `dev:check <base>` warns (does not fail) when the base's section of the published catalog, `origin/catalog` as last fetched, differs from the local branches: after pushing, run the workflow.
- `catalog` has no `/`, so no Dev command takes it for a layer. Never commit to it by hand; it is the workflow's.

Tests, c89 and c90 in `dev.test.ts`, on `cat/*` and `catm/*` layers of their own: the Dev's copy in `.dev/` with a branch not pushed; `--origin --out` for a base with features, a stacked feature, a combination, a legacy feature, a mixin, and releases, without what is only local; a second run gives the same file; `dev:check` warning about a missing or inherited `description`, and about a section of a published `catalog` branch that is out of date; `dev:new` joining two features that both set a `description`; `dev:update` keeping the feature's own `description` when the base changes its own, a feature that never set one getting the base's new one, and another clash in `start.json` still conflicting. Not tested: an importer in the catalog, and the Catalog workflow itself.

## Cleaning up

`npm run dev:clean` (`src/dev/commands/clean.ts`) removes what `dev:open` can bring back, and nothing else:

- **Worktrees** in `.worktrees` that have no uncommitted or untracked changes and no merge in progress. Ignored files (`node_modules`, a local `.env`) are not changes and go with the worktree. The repo root, worktrees elsewhere, and the worktree the command runs in are kept.
- **Branches** whose worktree (if any) is removed, and that `origin/<branch>` holds in full. It fetches `origin` first and stops if it cannot. A branch not on `origin`, or ahead of it, is the only copy and is kept; only its worktree goes.

- **`.test`** and **`dist`**, only without a name: the test runs, the `dev:create` and `dev:check` projects, and the build, made again when needed (`npm run build`, `npm pack`). Do not run it while tests are running.

Everything kept is listed with the reason. `main`, tags and `origin` are never touched. With `--dry-run` it only lists what it would do.
