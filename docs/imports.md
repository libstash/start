# Imports

Part of the docs of this repo; the overview and the rules are in [CLAUDE.md](../CLAUDE.md).

Code: `import` in `src/shared/layer-config.ts`; for Users, `prepareImport()`, `prepareImported()` and `view()` in `src/user/apply.ts`; for Devs, `dev:link` (`src/dev/commands/link.ts`, `src/dev/imports.ts`), and `importProblem()` and `checkImports()` in `src/dev/commands/check.ts`. Not built: the compose mount (by hand, see below), and the open points at the end.

An **import** lets a feature of one base bring in files of another base, and then that base's features, at User CLI time. The first use is a Cloudflare Worker backend for Solid:

- `cloudflare/base` is a standalone base: a Worker project of its own, runnable with `wrangler dev`, from which Users can also start backend-only projects. `cloudflare/hono` is its feature that adds Hono. Their code lives in `src/`, as in any project; the import moves it to `worker/`, so it never clashes with a frontend's `src/`.
- `solid/cloudflare` is a feature of `solid/base`. Its branch holds only the Solid side (the Cloudflare Vite plugin in `vite.config.ts`, its own `package.json` entries). Its layer `start.json` names the base it imports from, the paths it imports, and the JSON keys:
  ```json
  {
    "import": {
      "from": "cloudflare/base",
      "paths": { ".dev.vars.example": ".dev.vars.example", "worker": "src" },
      "json": { "package.json": ["dependencies", "devDependencies"] }
    }
  }
  ```
  - `from`: the base layer of another base (`<other>/base`). Not a mixin.
  - **`paths` is the list of imported paths**, and all the User CLI reads: each key is where the files go in the project (`to`), its value the file or folder of the source (`from`, a folder with everything under it). A key different from its value renames it (`worker` for `src`). The paths also limit, and rename, every feature of the other base added later (see below).
  - For the Dev, the branch also holds **one committed symlink per entry of `paths`**, at its `to`, into the worktree of `cloudflare/base` next to its own in `.worktrees/`, so the worktree runs as a full app (see [below](#working-on-an-importing-feature)). `dev:link` makes the link and its entry together:
    ```
    worker            -> ../../cloudflare/base/src
    .dev.vars.example -> ../../cloudflare/base/.dev.vars.example
    ```
    The User CLI never reads them: a download may not even have them (degit's tarball, the default for Users, drops links to outside the layer), and `paths` alone works on any download, on Windows, and reads plainly on GitHub.
  - A rename moves files only; their content is not rewritten. A file that refers to a renamed path (`"main": "src/index.ts"` in `wrangler.jsonc`) is then wrong in the project: such a file is not imported but held by the importing feature itself (`solid/cloudflare` with its own `wrangler.jsonc`, `"main": "worker/index.ts"`), or the source keeps such references out of the files it shares (imports between files of the renamed folder are relative, and stay right).
  - `json`: JSON files of which only the listed top-level keys are imported, e.g. the dependencies of `package.json`, but not its `name` or `scripts`, which the two bases set differently.
  - `solid/cloudflare` holds its own `wrangler.jsonc` (`"main": "worker/index.ts"`) instead of importing `cloudflare/base`'s, whose `"main": "src/index.ts"` would be wrong after the rename.
- An importing feature is named after the base it imports (`solid/cloudflare`), not after what it adds (`worker`): the next backend gets its name the same way (`solid/node` for `node/base`), and `worker` would also read as a web or service worker.
- There is no `solid/hono`. A User who wants Hono adds the other base's feature by its full name: `npx @libstash/start create solid --with cloudflare,cloudflare/hono`, or `npx @libstash/start add cloudflare/hono` to a project that has `solid/cloudflare`. So each backend feature exists once, on the other base, whichever frontend imports it.

How the User CLI adds an importing feature, in one step: one backup, one entry in `pending.layers`, and a conflict in either part stops the run as for any layer (see [Conflicts: stop and continue](user-cli.md#conflicts-stop-and-continue)):

1. The source is downloaded and checked in `prepareLayers()` with the other layers, before the project is touched. `.startignore` applies to it as usual.
   - In the importing feature, `prepareLayer()` (`src/user/layer.ts`) takes the import's paths from `start.json`, and removes a link at any of them without reading it: the import brings the files in its place. A link into `cloudflare/base` at a path not in `paths` stops the run (`dev:check` finds it first). Any other link follows the usual rules for [symlinks](user-cli.md#merging-a-feature): copied if within the layer, an error if outside it. A file of the layer at or under a path of `paths` stops the run too: the import brings that path.
2. The feature itself is merged as usual, with its base (or parent) as ancestor.
3. The source is then merged into the project like a feature, limited to the linked paths, each at its link's path: the usual [merge table](user-cli.md#merging-a-feature), with the strategies of the source's own `start.json` (`json` for `package.json`, so the imported dependencies join the project's key by key). Not copied: a file the User changed is merged three-way.
   - The ancestor is none: an empty ancestor, as for a mixin base.
   - For a `json` entry, ancestor and theirs are cut down to the listed keys before the merge, so the project's other keys stay as they are. A file listed under `json` is always merged as JSON, whatever its strategy. If the JSON merge conflicts, there is no text fallback (a text merge of the project's whole file against the cut-down ones would be garbage): the file is left as it is and the imported keys are written to `<file>.start-new`, a conflict as for a binary file.
   - Labels in conflict markers: the source (`cloudflare/base`) for theirs, `empty` for the ancestor.

Adding a feature of the imported base (`cloudflare/hono`) to a project of another base:

- The CLI tells it from a mixin feature by the downloaded layer's `type`: `<x>/<y>` with `x` not the project's base is a mixin feature if its `start.json` says `"type": "mixin"`, and a feature of an imported base otherwise.
- The project must get the import first: it has a feature that imports `cloudflare/base` (`solid/cloudflare`), or gets one in the same run. In a run, the importing feature is added first whatever the order given, as a stacked feature's parent is. Otherwise the CLI stops with an error saying it needs a feature of the project's base that imports `cloudflare/base` (it does not list them: that would need every branch of the base read).
- It is merged like a feature, with `cloudflare/base` (or its parent, for a stacked feature of `cloudflare`) as ancestor, so only Hono's own changes come in, limited to the linked paths and `json` keys of the import and renamed as the links say (`src/api.ts` to `worker/api.ts`), with the strategies of its own `start.json`.
- Like a feature of the project's base, and unlike a mixin feature, it is added once: given again, it is skipped ("already in the project").
- A [stacked feature](layers.md#stacked-features) of `cloudflare` brings its parent first, as on its own base.
- The `paths` and `json` come from the importing feature, read again from its tip on each `add`.

Manifest: the features of an imported base go into `layers`, after the importing feature that brought their base: `"layers": ["solid/base", "solid/cloudflare", "cloudflare/hono"]`. Being in `layers` is what makes them "already in the project". The import itself (`cloudflare/base`) is not listed: it comes with the importing feature, as a mixin base comes with its first feature. In `pending.layers`, a feature of an imported base is a step of its own, which `continue --abort` takes out as any other.

## Working on an importing feature

`solid/cloudflare`'s branch holds only the Solid side, yet its worktree runs as a full app, worker included, as each imported path is a committed link into the source's worktree. The links and `paths` say the same thing twice: `paths` for Users, the links for the Dev. `dev:link` (`src/dev/commands/link.ts`, `src/dev/imports.ts`) makes both, and the Dev commands compare them (`linkProblems()`):

- **`npm run dev:link cloudflare/base/src solid/cloudflare/worker`** makes `worker -> ../../cloudflare/base/src` in the feature's worktree, in the order of `ln -s <target> <link>`, and sets `"worker": "src"` in `paths` (sorted); a link in a subfolder gets one more `../` per level (`importLink()`). Each side is a layer (`<base>/<layer>`, always two parts) followed by a path, or written `<layer>:<path>` as the list shows it (`cloudflare/base:src solid/cloudflare:worker`). As with `ln -s`, without a path on the feature's side, or with a folder there, the link goes in it under the name of what it imports: `dev:link cloudflare/base/.dev.vars.example solid/cloudflare` makes `.dev.vars.example`. It adds the worktree of `cloudflare/base` if it is missing, and sets `"from": "cloudflare/base"` too if the feature imports nothing yet. The Dev commits the link and `start.json`. Run again, it fixes a link that leads into the base another way (`../../cloudflare/base/./src`) or a path missing from `paths`, and shows a link hidden from git (`--skip-worktree`) again.
  - It stops on: a path of another layer than `<base>/base`, another base than the one the feature imports, its own base, a base as the importing side, a path the CLI may not write to, a path inside another one of `paths` or the other way round, a path also under `json`, and a file or folder the feature holds at that path.
- **`npm run dev:link [<base>[/<feature>]]`** lists the imported paths of the importing features (all, a base's, or one), each as `solid/cloudflare:worker → cloudflare/base:src`, read from the branches as committed, so a feature without a worktree is listed too and nothing is added. It also lists an importer that imports nothing, and where links and `paths` differ (a link not as `dev:link` makes it, a link not in `paths`, a path without a link), with the `dev:link` that fixes each. `dev:open`, `dev:new` and `dev:update` warn about the same in the worktree, uncommitted changes included.
- To stop importing a path, the Dev removes its link and its entry in `paths`, and commits (`git rm worker`).
- The links and `start.json` are committed like any file, so a stacked feature or a combination inherits them with the `import`.
- To try an importing feature with a feature of the imported base, run them as Users get them: `npm run dev:create solid -- --with cloudflare,cloudflare/hono`.
- `dev:open`, `dev:new` and `dev:update` add the worktree of `cloudflare/base` if it is missing, so the links lead somewhere, and warn where links and `paths` differ, with the `dev:link` that fixes each; they never change them.
- `dev:check` reads `paths` and the links from the branch, and rejects an importer whose links and `paths` differ, whose `paths` break the rules below, or that has no `paths` and no `json` (it imports nothing).
- An edit through a link is an edit in `cloudflare/base`'s worktree: worker code is written, run with the Solid app, and committed on `cloudflare/base`, its only home. `git worktree remove` (`dev:clear`) removes the links, never what they point to.
- The linked code resolves its packages from where it really is, `cloudflare/base`'s worktree, so that worktree needs its own `npm install`. `solid/cloudflare`'s `package.json` holds only what the Solid side needs (`@cloudflare/vite-plugin`, `wrangler`).
- `compose/solid/compose.cloudflare.yaml` also mounts the source's worktree (by hand: `dev:new` makes the file before the feature has an import), at the path the relative links lead to inside the container: the link `../../cloudflare/base/src` at `/app/worker` resolves to `/cloudflare/base/src`, so `.worktrees/cloudflare/base` is mounted at `/cloudflare/base`.
- `json` entries are not linked: the worktree has the feature's own `package.json`, without the imported keys.
- The branch seen anywhere but next to the source's worktree (on GitHub, in a plain clone) shows the links as broken; `paths` in `start.json` says the same in plain text. On a checkout with `core.symlinks=false` (Windows without symlink rights), git writes them as small text files, and the worktree does not run. Neither matters to Users, who only need `paths`.
- No submodule: it would pin a commit that has to be bumped on every change, clone the repo once more into each worktree, and still need a link for a rename.

Rules:

- Each imported path is an entry of `paths` and a link in the importing feature, which holds nothing else there (git cannot hold files under a link, and the CLI stops on a file at or under a path of `paths`).
- No path of `paths` lies inside another one, and no two lead to the same place.
- Options in the source's `start.json` (`files.<path>.strategy`) are looked up by the source path, before the rename.
- Only one feature of a project's base can import a given other base; two importers of `cloudflare/base` in one project would bring it twice. The CLI stops with an error that names the importer already in the project (or earlier in the run).
- An `import` identical to the parent's (`from`, `paths` and `json`) is inherited, not a new import: a feature stacked on `solid/cloudflare`, or a combination with it, gets `solid/cloudflare`'s `start.json` and links through its history. The CLI ignores it, and `dev:check` accepts it. A different `import` on such a feature is a second importer.
- A path is in `paths` or in `json`, not both.
- The source's `.startignore` applies before the paths are taken: a path it leaves out is not imported. The importer's own `.startignore` can leave a path of `paths` out, which then imports nothing.
- The keys and values of `paths` and the keys of `json` are checked, as they decide where the CLI writes: relative, with forward slashes, no `..`, no empty part, and never `.git`, `start.json`, `.startignore` or anything under `.start-pending/`. A layer that breaks this stops the run in `prepareLayers()`, before the project is touched; `dev:link` and `dev:check` apply the same checks. See [Security model](../CLAUDE.md#security-model).
- Everything a feature of the other base changes outside the paths and the `json` keys (its own `scripts`, a `README.md`) is left out. Its Dev keeps what a frontend needs inside those paths.
- Tips only, as for combinations: the import, and every feature of the imported base, takes the tip. An importing feature added as a release (`solid@1.2.0 --with cloudflare`, `cloudflare@1.2.3`) still imports the tip of `from`, and the CLI warns that the import is not a release.

Tests (`buildImports()` in `test/layers.ts`, as `buildStacked()` and `buildCombinations()`):

- Layers: a second base `imp/base` (code in `src/`, its own `package.json` and config), its feature `imp/extra` (changes `src/`, adds a dependency); `ib/base` with `ib/worker`, which imports `imp/base` with a rename and a `json` entry, `ib/sub` stacked on it, and `ib/other`, which imports `imp/base` in another way, both importers with their links and `paths` committed by `dev:link` (`ib/other`'s `import` set by it); and a mixin `imx/svc`.
- User CLI, c80–c85 in `user.test.ts`: `create` with the importer (files renamed, only the listed keys in `package.json`, other files of `imp/base` left out); `--with worker,imp/extra` in both orders; `add imp/extra` to a project, then again (skipped); `imp/extra` without an importer, or with a version (error); a User's edit in `worker/` merged three-way; a `json` conflict (`.start-new`) with `continue` and `continue --abort`; an inherited `import` not counted twice, a different one stopping; a mixin feature still taken as one; a release importing the tip (warning); the importer without its links (as a tarball drops them) and with a link elsewhere at a listed path, both importing the same; a link into the imported base not in `paths`, a file at a path of `paths`, a path out of the base, into `.start-pending/`, or two to one place (error).
- Dev, c86–c88 in `dev.test.ts`: `dev:link` on a committed link changes nothing, `paths` as `dev:link` writes them, the list (all, a base's, one feature's, a stacked feature inheriting the links, a base with no importers), an edit through a link lands in the source's worktree, a link into a folder taking its name as with `ln -s`, every reason to refuse a link, a link that leads into the base another way (`dev:open` warns with the fix, making it again fixes it), a path without a link and a link without a path (`dev:open` and the list); a stacked feature inheriting the links, `dev:new` adding the source's worktree, `dev:clear` leaving the source alone; `dev:check` of both bases runs the importers with the imported features, and rejects an importer that imports nothing, has a link not in `paths`, or imports a mixin.

Open:

- **Releases**: importing a release instead of the tip. `solid/cloudflare@1.2.3` would have to name the version of `cloudflare/base` it goes with, as for releases of stacked features; and `cloudflare/hono@x.y.z` needs `cloudflare/base@x.y.0` imported. Then the manifest would also have to record the imported version.
- **Checks**: `dev:check` could warn when a package the imported code uses is missing from the imported `json` keys.
- **Not tested**: the links inside Docker, and Vite with the linked code (it resolves the links to the source's worktree, outside the project's root, which `server.fs.allow` may refuse for files the browser loads).
