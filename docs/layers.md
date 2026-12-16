# Layers

Part of the docs of this repo; the overview and the rules are in [CLAUDE.md](../CLAUDE.md).

## Bases

A **base** is a slim starter project. Each base starts as an empty orphan branch, with no history shared with `main` or other bases.

- Branch name: `<base>/base`, e.g. `solid/base`.
- Created as an orphan branch with one init commit named `<base>: init`, then given its worktree. The init commit holds a basic [layer `start.json`](#layer-startjson) (an empty `description`, `package.json` marked `json`, `.gitignore` `union`; `BASE_CONFIG` in `src/dev/commands/new.ts`) and an empty [`.startignore`](#startignore), for the Dev to fill in: write the `description`, and change the strategies if the base has no such files. `npm run dev:new` builds the commit first, so a failure (e.g. no git identity) leaves no branch or worktree behind:
  ```
  commit=$(git commit-tree "$tree" -m "solid: init")   # $tree: start.json and .startignore
  git branch solid/base "$commit"
  git worktree add .worktrees/solid/base solid/base
  ```

## Features

A **feature** is a slim layer added on top of a base. Each feature branch is created from its base's branch and contains only the changes for that feature.

- Branch name: `<base>/<feature>`, e.g. `solid/tailwindcss`.
- `base` is reserved and cannot be used as a feature name.
- Created from the latest tip of its base, together with its worktree. No init commit. The start point is `origin/solid/base` when the base is only on `origin`; `--no-track` keeps the new branch from tracking it:
  ```
  git worktree add --no-track -b solid/tailwindcss .worktrees/solid/tailwindcss solid/base
  ```
- `git diff solid/base...solid/tailwindcss` (three dots) shows only the feature's own changes.

## Mixins

A **mixin** is a base and features that can be added to a project of **any** base, not only their own, e.g. a Docker setup: `docker/base` holds what every Docker setup needs, and `docker/node` adds a Node service to it.

- Branches, worktrees, **update** and **cascade** work exactly as for a base and its features: `<mixin>/base` and `<mixin>/<feature>`.
- A mixin base is marked by `{ "type": "mixin" }` in its [layer `start.json`](#layer-startjson). Its features inherit the file. Created with `npm run dev:new <mixin> --mixin`, which puts `{ "type": "mixin", "description": "" }` in the init commit's `start.json` instead of the base's strategies.
- Mixins and bases share one namespace: a mixin cannot have the name of a base.
- A mixin cannot start a project.
- Users only ever name mixin features (`docker/node`). The mixin base comes with the first feature of that mixin added to a project, and is not recorded in the project's manifest.
- A mixin feature can be added to the same project **more than once**. By default this changes nothing: the project already has the feature's changes. Files the mixin marks with the [`patch` strategy](user-cli.md#patching-files) get the change again each time, e.g. one more Node service in `compose.yaml`. Clashes this causes (two services both named `node`) are left for the User to fix.
- A mixin's files are added to projects it knows nothing about, so it should stick to files projects do not usually have (`compose.yaml`, `Dockerfile`, `.dockerignore`). A mixin must never contain a `package.json`.

How a mixin is applied (see [Merging a mixin](user-cli.md#merging-a-mixin)) shapes how it must be written:

- The mixin base's files are a **frame** for its features. A file the project already has is kept, and the features are merged into the project's file instead, so the frame's lines must be ones such a file usually has anyway (e.g. `services:` in `compose.yaml`).
- A file a mixin feature should repeat is marked `"strategy": "patch"`, usually in the mixin base's `start.json`, so every feature inherits it.
- A feature should only **add** lines to a `patch` file, next to lines that stay the same (e.g. a service under `services:`). It must not replace lines of the frame: a base with `services: {}` that a feature turns into `services:` plus a service cannot be patched a second time, as `services: {}` is gone after the first.
- Files a mixin feature adds (e.g. `node.Dockerfile`) are written once; adding the feature again keeps them.

## Stacked features

A **stacked feature** is a feature built on another feature of the same base instead of on the base, e.g. `solid/motion` (tailwindcss-motion), which needs `solid/tailwindcss`. The feature it is built on is its **parent**.

- Its branch is made from the parent's tip, and its [layer `start.json`](#layer-startjson) names the parent: `{ "parent": "tailwindcss" }`. Created with `npm run dev:new solid/motion -- --on tailwindcss`, which commits that file as `solid/motion: on solid/tailwindcss`.
- `git diff solid/tailwindcss...solid/motion` shows only the feature's own changes: the ancestor rule with the parent in the base's place.
- One parent only, of the same base. A parent can be stacked itself (`deep` on `motion` on `tailwindcss`). Not for mixin features.
- A feature made from a stacked feature inherits its `start.json`, so it must set `parent` itself; `dev:new --on` does.
- **Users** name only the feature: `--with motion` or `add motion` adds `solid/tailwindcss` first when the project does not have it, then `solid/motion` with the parent's tip as ancestor (`prepareLayers()` in `src/user/apply.ts`). Both are in the manifest. The parent given too, before or after, changes nothing.
- **update** and **cascade** follow the parent (see below); `dev:check` checks it (see [Checking layers](dev.md#checking-layers)).

## Combinations

A **combination** joins two features of the same base, for what only makes sense when a project has both, e.g. `solid/prettier+tailwindcss`: the Tailwind plugin for Prettier, which neither `solid/prettier` nor `solid/tailwindcss` can add alone. It can also hold the Dev's fix for lines the two would otherwise conflict on.

- Branch name: `<base>/<a>+<b>`, the two features in alphabetical order (`src/shared/combination.ts`). The name is all that says what it joins: nothing in `start.json`, and no list of combinations anywhere. A `parent` it inherits from a stacked feature it joins is ignored.
- Created with `npm run dev:new solid/prettier+tailwindcss`: a branch from the tip of `solid/prettier`, with `solid/tailwindcss` merged in (`git merge --no-ff`). Conflicts are left for the Dev to resolve; then the Dev adds the code for the two together, and commits.
- `git diff solid/prettier solid/prettier+tailwindcss` is `solid/tailwindcss`'s changes plus the combination's own; `git diff solid/tailwindcss solid/prettier+tailwindcss` the same the other way round.
- Two features only. Both must be features of a base, not mixin features; either may be stacked. Nothing can be built on a combination (`--on` takes no `+`).
- **Users** never name one (`--with a+b` stops with an error). The CLI adds it by itself (`Session.combine()` in `src/user/apply.ts`): when a feature is added to a project that has, or gets earlier in the same run, the other feature of a combination, the feature is added **as the combination**, with the other feature's tip as ancestor. So `--with prettier,tailwindcss`, `--with tailwindcss,prettier` and `add tailwindcss` to a project with `prettier` all give the same files, the User's own edits merged in as usual.
  - The diff from the other feature to the combination is the feature itself, plus what the combination adds, plus the Dev's fixes: so a pair with a combination does not conflict where the two features would.
  - The CLI lists the base's combinations once per run, only when the project has a feature to join (`listCombinations()` in `src/user/fetch.ts`: `git ls-remote --heads`, or `git for-each-ref` for a local `--repo`). Offline, or if the listing fails, it warns and adds none.
  - The manifest lists the combination right after the feature: `"layers": ["solid/base", "solid/prettier", "solid/tailwindcss", "solid/prettier+tailwindcss"]`. In `pending.layers` too: the step that stopped is the feature with its combination, and `continue --abort` takes both out.
  - Tips only: none for a project started from a base release, a feature given with a version, or when the other feature in the project is a release (it warns).
  - One combination per feature added: if `tailwindcss` has combinations with two features the project has, the first by name is used, and the CLI warns about the others.
- **update** merges both features into it, one after the other; **cascade** updates combinations last, and only those whose two features were updated and committed (see [Updating features](#updating-features)). `dev:check` checks them (see [Checking layers](dev.md#checking-layers)). Combinations have no releases yet.
- Keep them rare, as each is one more branch to keep merged up: only for pairs that need code of their own, or that `dev:check` shows conflicting and that cannot be fixed by changing the base. Where one feature can find out at run time whether the other is there (a config file that is code), that is cheaper.

## Updating features

A feature shares its base's history, so it can be brought up to date after the base changes. Both of the following run `git merge <base>/base` in a feature's worktree:

- **update** (`npm run dev:update <base>/<feature>`): one feature pulls in the latest changes from its base.
- **cascade** (`npm run dev:cascade <base>`): the base sends its changes to every feature built on it, i.e. it runs an **update** for every local `<base>/<feature>` branch that is not legacy (`src/dev/commands/cascade.ts`, on `updateFeature()` in `update.ts`).
  - A [stacked feature](#stacked-features) runs `git merge <base>/<parent>` instead, so it gets the base's changes through its parent. **cascade** updates parents first; a feature whose parent was not updated and committed (conflicts, `--no-commit`, skipped) is not updated either, and is reported.
  - A [combination](#combinations) runs `git merge <base>/<a>`, then `git merge <base>/<b>`, each only if needed. If the first leaves conflicts or is not committed (`--no-commit`), the second is left for the next **update**. **cascade** updates combinations after every other feature, and only when both their features were updated and committed.
  - A feature that cannot be updated (no worktree, uncommitted changes, a merge in progress) is reported and skipped; the others are still updated. Conflicts are left in that feature's worktree, and the cascade goes on.
  - It prints one line per feature as it goes, then only the features that need the Dev, grouped, the most urgent last (only on `origin`, staged, not updated, conflicts with their files and worktree link), and what to run next, naming what is left ("Fix the 2 conflicts"). It exits with 1 if any could not be updated. **update** prints its dry run and merge, the conflicts, and what to do next, in the same style (`src/shared/output.ts`).
  - Features that are only on `origin` (as last fetched) are listed, not updated: pull them with `npm run dev:open` first.

In both cases:

- Files the layers' [`start.json`](#layer-startjson) mark `json` or `union` are merged as the User CLI merges them, so Dev and User side agree: `json` key by key, with `src/dev/merge-driver.ts` (a git merge driver on `mergeJson()` from `src/user/merge.ts`), `union` with git's own union driver. A base that bumps a dependency and a feature that adds one on the next line of `package.json` then merge without a conflict; both changing the same value still conflicts, with the usual markers. The files of both the feature and the branch merged in count. Only for that merge (`withMergeConfig()` in `update.ts`: `-c core.attributesFile=<temp file>` and `-c merge.start-json.driver=...`; `merge.start-json.recursive=binary`, so with two merge bases whose own merge clashes, the ancestor is one of them, never a file with conflict markers): nothing goes into the repo's config or is committed, and the dry run (`git merge-tree`) uses the same. `merge` and `patch` files merge as git always does.
- Lockfiles have no strategy, so a base whose lockfile changed conflicts in every feature that changed its own. Resolve with the base's (`git checkout --theirs package-lock.json`), then `npm install`.
- `git merge` never rewrites history, so no force-push is needed, other worktrees and clones stay valid, and release tags keep pointing at commits on the branch.
- **History is never rewritten** on any base or feature branch: no `git rebase`, no `git commit --amend` of pushed commits, no force-push.
- Conflicts are not aborted: the merge is left in progress for the Dev to resolve, then `git commit` (or `git merge --abort` to undo).

## The app's name

Write **`start-app`** wherever the app's name goes (`name` in `package.json`, `<title>`, `wrangler.toml`, compose service names). It is a valid name as it stands, so the layer runs as it is, and the User CLI replaces it in every layer with the User's project name (see [The project name](user-cli.md#the-project-name)). Only the whole word is replaced, in file contents, not file names. Never use it for anything that must keep its name.

## `.startignore`

A base or feature can contain files that only Devs need while working on it. (Docker Compose files for running a layer do not go here, but in [`compose/` on `main`](dev.md#running-a-layer-with-docker-compose).) These files are committed to the branch like any other file, but are never given to Users.

- The file `.startignore` sits at the root of a base or feature and lists the paths to leave out.
- It uses `.gitignore` syntax: one pattern per line, `#` for comments, `dir/` for directories, globs such as `compose.*.yaml`, and `!` to negate a pattern.
- Patterns are relative to the root of the layer.
- `.startignore` always leaves itself out as well; it never needs to list itself.
- A feature adds its own entries to the `.startignore` it inherits from its base. Base updates bring theirs in through the usual **update**.
- Lockfiles (`package-lock.json` etc.) get no special handling in the merge. A layer that should not give its lockfile to Users lists it here.
- Keep patterns narrow. Anything that matches is dropped without warning, so a broad pattern such as `*.yaml` can remove files Users need.

Example:

```
# Dev-only files, never given to Users
compose.yaml
compose.*.yaml
.dev/
```

The User CLI applies `.startignore` to the release tarballs it downloads, before merging (see [User CLI](user-cli.md)).

## Layer `start.json`

A base or feature can have an optional `start.json` at its root with settings for the layer itself. The User CLI reads it when it prepares a downloaded layer (`parseLayerConfig()` in `src/shared/layer-config.ts`, from `prepareLayer()` in `src/user/layer.ts`), then removes it together with the `.startignore` files.

- It is never given to Users, whatever `.startignore` says; not even a `!` pattern brings it back. Only the root file counts: a `start.json` in a subfolder is an ordinary file.
- It has the same name as the User project's [manifest](user-cli.md#merging-a-feature) but is a different file. The manifest is written by the CLI and never comes from a layer.
- Every field is optional, and a missing file means the defaults. Unknown fields are ignored, so layers can use fields that newer CLI versions add.
- A feature inherits it from its base, through the branch history and the usual **update**. A feature must not change `type`, but can add its own entries to `files`, mark itself `legacy`, and should set its own `description`.
- When a layer is added to a project, its own `start.json` (theirs) decides how its files are handled.

| Field                   | Values                                               | Meaning                                                                                                                                                                                                    |
| ----------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`                  | `"base"` (default), `"mixin"`                        | `mixin`: a layer that can be added to a project of any base, e.g. `docker/base` with `docker/node`. Cannot start a project.                                                                                |
| `files`                 | `{ "<path>": { <options> } }`                        | Options for single files. Paths are relative to the layer's root, with forward slashes, no globs.                                                                                                          |
| `files.<path>.strategy` | `"merge"` (default), `"patch"`, `"json"`, `"union"`  | How a text file the layer modifies is brought into the project. See [Patching files](user-cli.md#patching-files), [Merging JSON](user-cli.md#merging-json) and [Merging lists](user-cli.md#merging-lists). |
| `legacy`                | `true`, `"<message>"`                                | The layer is no longer maintained. See [Legacy layers](#legacy-layers).                                                                                                                                    |
| `parent`                | `"<feature>"`                                        | The feature of the same base this one is built on. See [Stacked features](#stacked-features).                                                                                                              |
| `import`                | `{ "from", "json" }`                                 | Files of another base this feature brings into projects. See [Imports](imports.md).                                                                                                                        |
| `description`           | `"<one line>"`                                       | What the layer is, for the [catalog](dev.md#catalog). Each layer sets its own.                                                                                                                             |
| `notes`                 | `{ "<name>": { "with", "text", "files", "check" } }` | What a project with the layer may still need, told to the User. See [Notes](#notes).                                                                                                                       |

Unknown options are ignored, like unknown fields. Example, at the root of `docker/base`:

```json
{
  "type": "mixin",
  "files": {
    "compose.yaml": { "strategy": "patch" }
  }
}
```

## Notes

Layers stay generic and close to the original templates: `docker/node` runs `npm run dev` on port 3000 whatever the base. What a project may still need (Vite's `--host`, another port, a second `node` service renamed) is told to the User as a **note** in the layer's `start.json`, never changed in the layer's files. The User CLI prints the notes that apply, and records them in the project's [manifest](user-cli.md#notes); nothing runs, and no file changes.

```json
"notes": {
  "vite-host": {
    "with": "docker/node",
    "text": "Add `-- --host` to `npm run dev` in compose.yaml to make Vite reachable from outside the container.",
    "files": ["compose.yaml"],
    "check": "`docker compose up`, then http://localhost:3000 shows the app."
  }
}
```

| Field   | Required | Meaning                                                                                                                                                                                                                                                                                                                                                    |
| ------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| key     | yes      | The note's own name (lowercase letters, digits, hyphens). Features add keys next to the ones they inherit, and never change those, so `dev:update` merges them cleanly.                                                                                                                                                                                    |
| `text`  | yes      | What to change, where, and why in a few words. As condensed as possible: just enough for an AI agent to make the fix, usually one or two sentences; it must stand alone.                                                                                                                                                                                   |
| `with`  | no       | The other layer the note is about: `<base>/base`, `<base>/<feature>` or `<mixin>/<feature>`, no version. Without it, the note is shown whenever the layer is added. Naming the layer itself means "added again": shown when the project has it twice; write `"{current}"` for that in a base, so each feature that inherits the note gets it about itself. |
| `files` | no       | The project files to change; only shown.                                                                                                                                                                                                                                                                                                                   |
| `check` | no       | How to tell the change worked: one concrete step an agent can run or look at, and what it should show. As condensed as possible.                                                                                                                                                                                                                           |

- **Each note is written once, in one layer**: the one it is mostly about, which holds the knowledge (the `--host` note in `solid/base`, as Vite is the base's; the Worker inspector note in `solid/cloudflare`). The other layer needs nothing: on every run the CLI reads the notes of all the project's layers, so the order they are added in does not matter.
- **`{current}`** in any field of a note is replaced by the name of the layer the note is read from, before anything else. A note in `docker/base` with `"with": "{current}"` and "Rename the second service that `{current}` added to compose.yaml" is, in `docker/node`'s inherited copy, about `docker/node` added again; in `docker/base`'s own copy it never shows, as a mixin base is there once. It is one fixed word replaced by a checked layer name, not a template language.
- Features inherit their base's notes through the usual **update**. The CLI credits a note to the first layer in the project that has its text (the base before its features), so an inherited note is shown once, as the base's.
- `start.json` is merged by `src/dev/merge-driver.ts`: when either side added or changed notes and the text merge conflicts, it merges the file key by key, so a base adding a note needs no fix in a feature that added a note, an `import` or a `parent` at the same place. The merged file keeps its style (`{ "strategy": "json" }` stays on one line). A note both changed differently still conflicts.
- `dev:check` warns about a note whose `with` names no branch here, as it would never be shown.

## Legacy layers

A layer that is no longer maintained is marked in its [`start.json`](#layer-startjson): `"legacy": "use solid/tailwind4 instead"`, or `"legacy": true` without a message. It is committed like any other change; no release is needed, as Users get the tips by default.

- A feature inherits the mark from its base through the usual **update**, so a legacy base makes its features legacy.
- **Users:** the CLI prints `⚠️ <layer> is legacy, no longer maintained: <message>` and goes on. Releases made before the mark do not carry it.
- **Devs:** a base release skips legacy features; a legacy feature can still be released on its own. `dev:cascade` skips them. `dev:new` refuses new features on a legacy base.
- The branch and its tags are kept; history is never rewritten. Its worktree can be removed.
- To undo, remove the field.
