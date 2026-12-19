# User CLI

Part of the docs of this repo; the overview and the rules are in [CLAUDE.md](../CLAUDE.md).

The User CLI has three commands:

- `npx @libstash/start create <base> [<dir>] [--with <feature>,<mixin>/<feature>,...]` starts a new project from a base plus chosen features and mixins, e.g. `npx @libstash/start create solid --with tailwindcss,pwa,docker/node`.
- `npx @libstash/start add <feature>[,<mixin>/<feature>,...]` adds features and mixins to the User's current project. A mixin feature can be added again, e.g. `npx @libstash/start add docker/node` for one more Node service. A feature of the base that is already in the project is skipped ("already in the project"), whatever version is given.
- `npx @libstash/start continue [--abort]` goes on after a layer stopped the run with conflicts, or takes that layer out again. See [Conflicts: stop and continue](#conflicts-stop-and-continue).

Upgrading layers is **not in scope**: the CLI never moves a project's base or features to a newer tip or release. `npx @libstash/start add tailwindcss@1.3.0` on a project that already has `solid/tailwindcss@1.2.0` is skipped like any other feature already in the project, and the manifest keeps `1.2.0`.

`npm create @libstash/start <base> [<dir>] -- [--with ...]` is the same as `npx @libstash/start create`, with a `--` (see below). Code: `src/create.ts` and `src/start.ts` are thin entry points; the commands are `src/user/create.ts`, `src/user/add.ts` and `src/user/continue.ts`, and all apply features through `Session.prepareLayers()` and `Session.applyLayers()` in `src/user/apply.ts`, so `--with x` and a later `add x` behave the same. Every layer is downloaded and checked first (`prepareLayers()`), before the project is written to (`applyLayers()`): a wrong name, a missing release or a failed download leaves the project as it was, and `create` leaves no folder.

Every command first checks that git can be run (`requireGit()` in `src/shared/git.ts`, called from `run()` in `src/user/cli.ts` and from `src/dev/index.ts`), so a missing git stops it before anything is written. The User CLI needs any git; the Dev commands need git 2.38 or later, for `git merge-tree --write-tree` in `dev:update`.

`npx @libstash/start create` with `--with` is the main path: in the vast majority of cases, Users pick their features when they start the project, or add them right after, before writing any code of their own. `npx @libstash/start add` on a project the User has already changed is the less common case.

The docs for Users show `npx @libstash/start create`. `npm create @libstash/start` needs a `--` before the CLI's flags, as npm 7 and later keep flags such as `--with` for themselves: `npm create @libstash/start solid -- --with tailwindcss,pwa,favicon`. Show that form only where `npm create` itself is the topic (the README of `@libstash/create-start`).

## npm packages

The User CLI is published to npm as two packages:

| Package                  | Source                           | Bin            | Run as                       |
| ------------------------ | -------------------------------- | -------------- | ---------------------------- |
| `@libstash/start`        | this repo's root (`dist/`)       | `start`        | `npx @libstash/start ...`    |
| `@libstash/create-start` | `packages/create-start/index.js` | `create-start` | `npm create @libstash/start` |

- npm maps `npm create @libstash/start` (= `npm init @libstash/start`) to the package `@libstash/create-start`, never to `@libstash/start` itself, so the second package is needed. It holds no code of its own: it imports `@libstash/start/create` (`src/create.ts`), the only entry in `@libstash/start`'s `exports`.
- `@libstash/start` has the single bin `start`, so `npx @libstash/start` runs it. Users must always write the scope: a bare `npx start` is a different package on npm.
- The command names shown in usage and error messages come from `START` and `CREATE` in `src/user/config.ts`.
- Errors (`run()` in `src/user/cli.ts`, `error()` in `src/shared/output.ts`) are a `❌` line in bold red, set off by one empty line from what was printed before, with what to do next under it when there is something: a `👉` line with the commands on lines of their own, and other ways at the left edge with their icon (`↩️ Or take it out:`). A `StartError` carries them (`next`); the Dev commands print theirs the same way.
  - A usage error (no base, no features, an unknown option or command) says what is missing and gives the `--help` to run, not the whole usage. The list of commands is `npx @libstash/start help`, as `npx` takes a `--help` right after the package name for itself. `--help` prints the usage, its first line bold and the section names dim.
  - degit's warnings while downloading are `⚠️` lines, and its `--verbose` messages dim lines.
- `npm pack` / `npm publish` build `dist/` first (`prepare`, which npm also runs when installing from git, e.g. `npx github:...`). The package holds only the User CLI (`dist/start.js`, `dist/create.js`, `dist/shared/`, `dist/user/`); the Dev commands (`dist/dev/`) are left out by `files`.
- Both packages are scoped and public (`publishConfig.access`). Publish `@libstash/start` first, then `@libstash/create-start` from its folder (`npm publish ./packages/create-start`). Keep their versions the same: `@libstash/create-start` depends on the exact version of `@libstash/start`.
- A run whose code is not one of these packages says so on its first line, with where the code comes from (`scriptOrigin()` in `src/user/invocation.ts`, printed by `run()` in `src/user/cli.ts`): `🛠️ Local scripts` for a checkout of the repo (it has a `.git`: `node src/start.ts`, `dev:create`, `dev:check`, the tests), with its folder and branch; `🌐 Public repo` for `npx github:libstash/start[#<ref>]`; `🔒 Private repo` for `npx` with another GitHub repo, e.g. the Dev repo; `📦 Not the npm package` for anything else `npx` was given (a tarball, a folder). The npm packages, and an install of them, print nothing.
- Try both before publishing: `npm pack` each into a new folder, `npm install` both tarballs there, then run `npx @libstash/start` and `npm create @libstash/start` in that folder (npm uses the local install before the registry).

Both work the same way:

- By default they download the base and features from the **tip of their branches**. Only a layer the User gives a version (`solid@1.2.0`, `tailwindcss@1.2.3`) comes from its **release tag** (see [Versioning](versioning.md#versioning)). They merge them into the User's folder with the CLI.
- The User's project gets **no git history** from this repo; it never shares commits with the branches. So the User-side merge cannot use `git merge` or `git rebase`; it works on file contents only, one file at a time, with `git merge-file` (or `git apply` for [patched files](#patching-files)).

## `npx @libstash/start create`

1. Check that the target folder is empty (or does not exist yet). If it is not empty, stop with an error, unless `--force` is given.
2. Extract the base release into the folder, with `start-app` replaced by the project name (see [The project name](#the-project-name)).
3. Add each entry from `--with` in turn, in the order given, the same way as `npx @libstash/start add` (see [Merging a feature](#merging-a-feature) and [Merging a mixin](#merging-a-mixin)). An entry that leaves conflicts stops the run there (see [Conflicts: stop and continue](#conflicts-stop-and-continue)).

| `--with` entry      | Means                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------- |
| `<feature>`         | A feature of the project's base. `<base>/<feature>` means the same. Given twice, the second is dropped. |
| `<mixin>/<feature>` | A mixin feature. Given twice, it is added twice, e.g. `--with docker/node,docker/node`.                 |
| `<mixin>/base`      | Not allowed: a mixin base is added with its first feature.                                              |
| `<entry>@<version>` | That release of the feature or mixin feature, e.g. `tailwindcss@1.2.3`, `docker/node@1.0.0`.            |

The base can be given with a version too: `npx @libstash/start create solid@1.2.0`. See [Versioning](versioning.md#versioning) for what the versions mean.

### The project name

Layers write the placeholder **`start-app`** wherever the app's name goes: `name` in `package.json`, `<title>`, `wrangler.toml`, Docker service names. Every layer the CLI downloads (the base, each feature, its ancestor, combinations, imported bases) has it replaced by the project name, right after `.startignore` applies (`src/user/app-name.ts`, called from `Session.fetch()` in `src/user/apply.ts`).

- The name: `--name <name>` on `create`, else the project folder's name, lowercased, with every run of other characters made a `-` (`My_Shop` -> `my-shop`; `create solid` without a `<dir>` takes the current folder's). It must match `^[a-z0-9]+(-[a-z0-9]+)*$`; a `--name` that does not, or a folder name that gives nothing, stops before anything is written.
- It is kept as `name` in the project's `start.json`, so `add` and `continue` replace with the same name. A manifest without `name` (projects made before it) gets no replacement.
- **Why every download, not only the project:** the ancestor and the feature get the same name as the project, so the diff from base to feature is exactly what it was, and a feature that changes a line next to the name merges cleanly. Replaced in the project only, every such line would conflict.
- Only the whole word (`my-start-app` and `start-app2` stay), only in file contents (not in file names), and never in a file with a NUL byte (taken as binary).
- This is not a template: the CLI replaces one fixed word by a name checked against a strict pattern, and no code from a layer runs (see the Security model in [CLAUDE.md](../CLAUDE.md#security-model)).

## Download

Download and extraction are done by the [degit](https://github.com/Rich-Harris/degit) package, used as a library. degit only puts a release's files into a folder; everything after that (`.startignore`, comparing, merging or skipping file by file, `start.json`) is done by this CLI.

- Call degit only from one wrapper, `fetchRelease()` in `src/user/fetch.ts`, so it can be upgraded or replaced in one place.
- Each release (base, ancestor, feature) is extracted into its own new, empty temp folder, never into the User's project. Never pass degit's `force` option.
- Layers come from `--repo` (`user/repo`, an `https://` or `git@` URL, or a local folder), else the `START_REPO` environment variable, else `DEFAULT_REPO` (`libstash/start`) in `src/user/config.ts` (`sourceFrom()` in `src/user/cli.ts`).
- The CLI passes through `--mode=tar|git`, `--offline` (degit's `cache` option: only its cache of tarballs, never the network) and `--verbose`.
- The base is always downloaded first, into its own temp folder like every other release. After `.startignore` is applied, the base waits there too: every requested feature (and the base it was built on) is downloaded and checked first, and only then is the base copied into the project folder and each feature applied on top, one at a time.
- The **ancestor** of a feature is the base it was built on (`ancestorOf()` in `src/user/apply.ts`):
  - a branch tip: the tip of its base. This is correct only while the feature is merged up to its base, which `dev:update` and `dev:cascade` keep true. If a feature is behind its base, files the base changed since then would be written back to the feature's older version without a conflict.
  - a release `x.y.z`: the base release `x.y.0`, which [`dev:release`](versioning.md#releasing) guarantees it was built on.

Alternative for private repos, `--mode=git`:

- This does **not** use degit's own git mode, which is deprecated and broken for tags: it clones the default branch with `--depth 1`, then checks out the tag's commit, which is missing unless the tag is the tip of the default branch.
- Instead the wrapper does it itself with the User's `git`: `git init`, `git fetch --depth 1 <repo> <ref>`, `git checkout FETCH_HEAD`, then delete `.git`. This gives the same files as the tarball.
- It uses the User's own git credentials (SSH keys or credential helper), so it works where the tarball URL would need a token.
- Downloads in this mode are not cached.
- A `user/repo` shorthand is fetched over SSH (`git@github.com:user/repo`); give an `https://` URL to use a credential helper instead.
- Without `--mode=git`, degit also falls back to an SSH clone by itself when the repo is given as an SSH URL and the tarball download fails.

`degit.json` is not used, but degit runs one it finds after extracting, before `.startignore` is applied. So **a base or feature must never contain a `degit.json` at its root** (see [Security model](../CLAUDE.md#security-model)).

## Merging a feature

A feature (tip or release) is a full snapshot: its base plus the feature's changes. Every file merge uses three versions:

| Version      | Source                                                                                                                                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ours**     | The file currently in the project folder. With `npx @libstash/start add`, this may include the User's own edits. With `npx @libstash/start create`, it is the base release plus the features added so far. |
| **ancestor** | The file in the base the feature was built on (see [Download](#download)).                                                                                                                                 |
| **theirs**   | The file in the feature release.                                                                                                                                                                           |

The ancestor does not depend on which base release the User started from: a feature built on another base than the project's still brings only its own changes. The CLI warns when the two differ and goes on, as the User chose it; the merge may then need more care.

Steps for adding a feature:

1. Download the feature and the base it was built on.
2. Apply `.startignore` to both, so files meant only for Devs never count as changes.
3. Go through only the files that differ between **ancestor** and **theirs**. Files the feature does not touch are left as the User has them.
4. Handle each file according to the table below. Text files changed on both sides are merged with:
   ```
   git merge-file -p --diff3 -L "your project" -L "<base>/base@<version>" -L "<base>/<feature>@<version>" ours ancestor theirs
   ```
   The labels are the layers as the manifest writes them: `@<version>` only for a release (`solid/base` for a tip). A [stacked feature](layers.md#stacked-features)'s ancestor is its parent (`solid/tailwindcss`), a [combination](layers.md#combinations)'s the other feature it joins, and a mixin base added to a project is merged against `empty`.
   It needs git installed, but no repository. The exit code is the number of conflicts; conflicts are written into the file as conflict markers, as `git merge` does.
5. Record the feature and its version in the project's manifest (`start.json`), in the order applied (`src/user/manifest.ts`):

   ```json
   {
     "name": "my-shop",
     "layers": ["solid/base", "solid/tailwindcss", "solid/pwa@1.2.3"],
     "mixins": ["docker/node", "docker/node", "docker/python"]
   }
   ```

   `name` is the [project name](#the-project-name). While a layer waits for its conflicts to be fixed, the manifest also has `pending` (see [Conflicts: stop and continue](#conflicts-stop-and-continue)).

   `layers` starts with the project's base, followed by its features, each [combination](layers.md#combinations) right after the feature it was added with. `mixins` (left out when there are none) lists the mixin features, once for every time one was added. Mixin bases are not listed: a mixin's base is in the project when any of its features is. A layer without a version came from the tip of its branch; `<layer>@<version>` from that release, also when the CLI chose the version (the latest `x.y.z` of a feature on a base release `x.y.0`).

The CLI never installs dependencies; the User runs the install themselves.

| ancestor → theirs | ours                     | Action                                        |
| ----------------- | ------------------------ | --------------------------------------------- |
| unchanged         | anything                 | Skip.                                         |
| added             | missing                  | Write theirs.                                 |
| added             | same as theirs           | Skip.                                         |
| added             | different                | `git merge-file` with an empty ancestor.      |
| modified          | same as ancestor         | Write theirs.                                 |
| modified          | same as theirs           | Skip.                                         |
| modified          | changed by the User      | `git merge-file`.                             |
| modified          | missing                  | Write theirs.                                 |
| deleted           | same as ancestor         | Delete.                                       |
| deleted           | changed by the User      | Conflict: keep the file and warn.             |
| deleted           | missing                  | Skip.                                         |
| binary, changed   | not the same as ancestor | Conflict: write theirs as `<file>.start-new`. |

Special files:

- No file is handled specially because of its name. A file that should be merged as JSON, such as `package.json`, is marked `"strategy": "json"` by the layer (see [Merging JSON](#merging-json)); without it, it is merged as text like any other file.
- **Line endings**: layers use LF. A project file that uses CRLF throughout (e.g. checked out on Windows with `core.autocrlf`) is compared and merged as LF and written back with CRLF, so line endings alone never count as a change by the User. Files new to the project come as the layer has them.
- **A file that becomes a folder**, or a folder that becomes a file: the feature's deletions are handled first, so the path is free when the new file is written. If the project still has something in the way (a folder holding the User's own files, or a file where a folder is needed), nothing is overwritten and the file is a conflict.
- **Symlinks** never reach the project: `prepareLayer()` replaces each one with a copy of the file or folder it points to, before anything is compared. Only links within the layer are followed; a link to outside it (it would copy a file from the User's machine), to nothing, or to a folder that itself holds a link to a folder (loops) stops with an error. A link that `.startignore` leaves out is only removed, and so is a link at a path an importing feature's `import` lists in `"paths"`, without being read (see [Imports](imports.md)).

Safety:

- `npx @libstash/start add` checks nothing about git: the project need not be a repo, and may have uncommitted changes. When and how to use the tool is the User's decision; to see the changes first, there is `--dry-run`, and git, if the User uses it, to review and undo them.
- `--dry-run` lists the action for each file without writing anything. The merges run on copies of the project's files in a temp folder (`Session.shadow()` in `src/user/apply.ts`), so with several layers each one is shown against what the layers before it would leave, exactly as in the real run.
- Errors of the file system (a folder that cannot be written to, a file where a folder is needed) are printed as messages, like every other expected error.

## Conflicts: stop and continue

A layer that leaves files to fix by hand **stops the run**: the layers after it are not added. So every conflict is between the project and one layer only, in files without markers left by an earlier layer. This holds for `create --with` and `add` alike (`Session.applyLayers()` in `src/user/apply.ts`, `src/user/pending.ts`).

Files to fix by hand are those the [merge table](#merging-a-feature) calls a conflict: conflict markers, a `<file>.rej`, a `<file>.start-new`, a deleted file the User changed, or a file or folder in the way.

The manifest lists **every layer of a run from its start**: `create` and `add` write `start.json` with all the layers about to be added before the first one is added. `pending` is not there unless a layer stops the run.

When a run stops:

- The layer **is** in the project, with its conflicts.
- The manifest gets `pending`, an object with:
  - `layers`: the layers of the run that are not done, each of them also in `layers` or `mixins`. The first is the layer with the conflicts (followed by its [combination](layers.md#combinations), if it was added as one); the others are not added yet, in the order they will be added.
  - `files`: the files of that first layer to fix by hand.
  ```json
  {
    "layers": ["solid/base", "solid/tailwindcss", "solid/pwa", "solid/env"],
    "mixins": ["docker/node"],
    "pending": { "layers": ["solid/pwa", "solid/env", "docker/node"], "files": ["vite.config.js"] }
  }
  ```
- The command prints where it stopped (the files to fix are in the rows of the layer just above it, as `conflict`, `keep` or `start-new`) and how to go on, and exits with 1 (`npm create` with 0, as npm reports any other code as its own failure, with an `npm error ... command failed` block and a log under these steps; `.start-pending/` tells the stop): the `continue` that keeps the layer and adds the rest under one 👉, then the other ways, each with its icon and its value on the line under it: 🤖 the line to tell an AI agent, and ↩️ the `continue --abort` that takes the layer out again. From `dev:create` and `dev:continue`, a 📂 entry with the `vscode://` link to the project comes first (they set `START_DEV_OPEN`); `create` and `continue` also print it last when they finish. They are printed as the run was started (`rerun()` in `src/user/invocation.ts`), with the `--repo`, `--mode` and `--offline` it was given, as these are not stored:
  - from `npx <spec>`, with the same spec, e.g. `npx github:libstash/start#main continue`. npx records the spec in `_npx.packages` of the `package.json` in its cache folder (`npxSpec()`). `npm create @libstash/start[@<version>]` becomes `npx @libstash/start[@<version>]`.
  - from `dev:create` or `dev:continue`, as `npm run dev:continue <dir>` (they set `START_DEV_CONTINUE`).
  - otherwise (a local install, `node src/start.ts`), `npx @libstash/start`.
- It also writes `.start-pending/CONFLICTS.md` (`src/user/guide.ts`), a guide for the User or an AI agent: the project's layers, the layer that stopped and the ones not added yet, the files to fix (pointing to `pending.files`), how to fix each kind of conflict (the diff3 markers with their labels, `.rej`, `.start-new`, a deleted file, something in the way), what not to touch, and the two commands. Nothing reads it back; it goes with `.start-pending/`. Not in a dry run. If it cannot be written, the run warns and stops as usual.
- `add` refuses to run while a layer is pending.

**A layer is never left half added.** Before each layer is added, the project's files it may change are copied to `.start-pending/` at the project's root (`Backup` in `pending.ts`), with the names of that layer and the ones after it (`backup.json`). So whatever happens while it is added, its changes can be taken out again:

| What happens while a layer is added                        | Result                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| It goes in without conflicts                               | The backup is replaced by the next layer's, and removed after the last one.                                                                                                                                                                                                                 |
| It leaves conflicts                                        | The run stops, as above. `continue --abort` takes the layer out.                                                                                                                                                                                                                            |
| It fails (a file that cannot be written, a full disk, ...) | The files it has changed so far are put back at once, and it and the layers after it are removed from the manifest. The command says so and exits with 1. If the files cannot be put back either, `.start-pending/` stays, as when the process is killed.                                   |
| The process is killed (Ctrl+C, a closed terminal)          | Nothing can run then: the manifest lists the layers without `pending`, and `.start-pending/` is still there. `add` and `continue` refuse to go on and say why; `continue --abort` puts the files back and removes that layer and the ones after it (`interruptedLayers()` in `pending.ts`). |

`npx @libstash/start continue`, in the project's folder (`src/user/continue.ts`):

1. Checks that every file in `pending.files` is fixed: no `<<<<<<< your project` line, no `<file>.rej`, no `<file>.start-new`. Otherwise it lists what is left and stops.
2. Downloads and checks the layers of `pending.layers` after the first, then removes `pending` and `.start-pending/`.
3. Adds them as `add` does. One of them may stop the run again, with a new `pending`.
4. With only the one layer in `pending.layers` (the last layer of the run conflicted), it only checks and removes `pending`.
5. It takes the same `--repo`, `--mode`, `--offline` and `--verbose` as the run that stopped; they are not stored.

`npx @libstash/start continue --abort` takes the pending layer out again:

1. The project's files are put back from `.start-pending/` as they were before the layer: files it added are deleted (with its `.rej` and `.start-new` files), the others get their old content. For a mixin feature that brought its mixin base, the base's files go too.
2. `pending` is removed from the manifest, and every layer in `pending.layers` is removed from `layers` and `mixins`: the layer with the conflicts and the ones not added yet. The layers before it stay.
3. The removed layers are not in the project, and can be added later with `add`, one by one or together; the command prints that `add` line.

With `--dry-run`, `add` stops at the same layer and lists the layers it did not reach.

## Merging lists

Two features that each add a line at the same place of a list, e.g. at the end of `.gitignore`, conflict every time in a line-based merge. A file marked `"strategy": "union"` in the layer's [`start.json`](layers.md#layer-startjson) is merged with `git merge-file --union` instead: where the two sides conflict, the lines of both are kept, the project's first.

- Only where the merge table would run `git merge-file` (changed on both sides); all other rows are unchanged.
- It never reports a conflict. So it is only for flat lists where every line stands alone and the order does not matter: `.gitignore`, `.dockerignore`, `.env.example`.
- **Never for code.** Lines kept from both sides can be wrong together: in a test, two features changing nearby lines of a `vite.config.js` gave a file with two `export default` blocks, and no conflict.
- The base marks it, so every feature inherits it:
  ```json
  { "files": { ".gitignore": { "strategy": "union" } } }
  ```

## Patching files

A three-way merge cannot add the same change twice: once the project has a feature's change, ours and theirs agree and `git merge-file` has nothing to do. A file whose change should be added again each time the layer is added, such as a service in `compose.yaml`, is marked `"strategy": "patch"` in the layer's [`start.json`](layers.md#layer-startjson). Any base, feature or mixin can do this.

For a text file marked `patch` that the layer **modifies** (and the project has), the merge table's "modified" rows are all replaced by `git apply` (`applyPatch()` in `src/user/merge.ts`), whatever ours holds: the diff from ancestor to theirs is applied to ours, also when ours is still the ancestor, and also when ours already has that change.

- A hunk may be placed wherever its context lines are found, even if they moved (`git apply -C0`).
- If it can only be placed by dropping context lines (`git apply` reports "Context reduced"), nothing is guessed: the hunks that do not fit as they are go to `<file>.rej`, and the file is reported as a conflict.
- Files the layer adds or deletes, binary files, and files missing in the project follow the merge table as usual.

## Merging JSON

Two features adding neighbouring lines to a JSON file, e.g. dependencies in `package.json`, conflict every time in a line-based merge. A file marked `"strategy": "json"` in the layer's [`start.json`](layers.md#layer-startjson) is merged as JSON instead (`mergeJson()` in `src/user/merge.ts`).

- Only where the merge table would run `git merge-file` (changed on both sides); all other rows are unchanged.
- A three-way merge of the parsed values, key by key and recursively. Arrays and other values are taken whole. The project's key order and indentation are kept; keys new in the layer go at the end.
- If both sides changed the same value differently, or a side is not valid JSON, it falls back to `git merge-file`, which shows the conflicting lines.
- The Dev sets the strategy: a base with a `package.json` marks it in its own `start.json`, so every feature inherits it:
  ```json
  { "files": { "package.json": { "strategy": "json" } } }
  ```

## Merging a mixin

Adding `<mixin>/<feature>`:

1. If no feature of the mixin is in the project yet, add the mixin base first (the one the feature was built on: its tip, or `<mixin>/base@x.y.0` for `<mixin>/<feature>@x.y.z`), with an empty ancestor: its files are written where the project has none. A file the project already has is **kept** (skip: "kept the project's file"), not merged.
2. Add the feature, with that mixin base as ancestor, as in [Merging a feature](#merging-a-feature) (and [Patching files](#patching-files) for files it marks `patch`).
3. Add the feature to `mixins` in the manifest, also if it is already there.

## Notes

A layer's [notes](layers.md#notes) tell the User what the project may still need, e.g. `--host` for Vite in `docker/node`. They are text only: the CLI prints and records them, never acts on them.

1. Once the layers of a run are prepared, and before the project is touched, the CLI reads the notes of every layer the project will have: from the run's downloads, and for the layers it has already, their `start.json` alone (`fetchLayerConfig()` in `src/user/fetch.ts`), in parallel:

   | Source                                         | How                                                                                                                      |
   | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
   | GitHub, tar mode (the default)                 | `https://raw.githubusercontent.com/<user>/<repo>/refs/heads/<layer>/start.json`, a release `refs/tags/<layer>@x.y.z/...` |
   | A local repo (`--repo <folder>`)               | `git show <ref>:start.json`                                                                                              |
   | `--mode git`, other sites than GitHub, offline | the layer's download, as for a layer added (offline: degit's cache only)                                                 |

   A layer without `start.json` has no notes. One that cannot be read gives one ⚠️ line, and the run goes on without its notes. GitHub's raw files are cached for a few minutes, so a note pushed just now may show a little later.

2. `{current}` in a note is replaced by the name of the layer it was read from (see [Notes](layers.md#notes)), so an inherited copy is a note of its own.
3. A note **applies** when its layer and its `with` are in the project once the run is done (versions aside; a mixin's base and an imported base count), or it has no `with`; a note `with` its own layer when that layer is there twice.
4. A note is credited (`from`) to the first layer in the project that has its text: the base, then its features in order (a parent before the features built on it), imported bases, mixin bases, mixins. A note every feature inherits from the base is the base's.
5. The notes that apply and whose text is not in the manifest yet are recorded in its `notes`, with the layers of the run, before the first is added.
6. Once a `create`, `add` or `continue` is done, under its `✅ Done`, **all** the project's notes are printed, not only the new ones, grouped by layer, with the prompt for an AI agent. A run that stops with conflicts prints none: the notes are for after the conflicts are fixed, so the `continue` that finishes the run prints them. A dry run prints them as they would be and records nothing.

```json
"notes": [
  { "from": "solid/base", "with": "docker/node", "text": "Add `-- --host` to `npm run dev` in compose.yaml …", "files": ["compose.yaml"], "check": "…" }
]
```

- Each text is recorded once per project. A rewritten text is new. All of them are printed again at the end of each run, as the project's to-do list.
- Nothing records whether a note was applied: an agent can tell by its `check`.
- When layers are taken out again (`continue --abort`, a failed layer), the notes of those layers, or about them, go too. An imported base's notes stay, as the manifest does not list it.
- The text, files and check are printed without control characters, so a layer cannot send escape codes to the terminal.
