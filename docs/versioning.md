# Versioning and releasing

Part of the docs of this repo; the overview and the rules are in [CLAUDE.md](../CLAUDE.md).

## Versioning

**The default is the tip of the branch.** A layer given without a version is downloaded from the tip of its branch, never from its latest release: `npx @libstash/start create solid --with tailwindcss` gets the latest of everything. The only exception is a feature of the project's base when the base itself was given with a version: it gets the feature's latest release of that `x.y` (see below). Releases are git tags, used only when the User names a version: for going back in time, to try a feature as it worked in an earlier release or to rebuild an older project.

Because Users get the tips, whatever is pushed to `origin` reaches them right away, released or not:

- Push a base only together with its features, after `dev:cascade` has merged every one of them up to it, in one `git push --atomic origin <base>/base <base>/<feature>...`. A base tip that its features have not been merged up to gives those features the wrong ancestor (see [Download](user-cli.md#download)).
- Push a feature only when it is merged up to the base tip on `origin`.

- A release is a **lightweight** tag `<base>/<layer>@<x.y.z>`, the same form as in the project's manifest: `solid/base@1.2.0`, `solid/tailwindcss@1.2.3`. Lightweight, because degit resolves an annotated tag to the tag object instead of its commit.
- Versions belong to a base (or mixin) and its features together:

| Change              | Release                                | Tags                                                      |
| ------------------- | -------------------------------------- | --------------------------------------------------------- |
| to the base         | **minor** (or **major** when breaking) | the base and every feature that is not legacy, at `x.y.0` |
| to one feature only | **patch**                              | only that feature, at `x.y.(z+1)`                         |

- The base never gets a patch release. So a feature release `x.y.z` is always built on the base release `x.y.0`, and the User CLI finds its ancestor from the version alone (`baseRelease()` in `src/shared/version.ts`).
- Patch numbers are kept per feature: `solid/tailwindcss@1.2.5` and `solid/pwa@1.2.0` can both be the latest of `1.2`.
- Major is for base changes that features cannot follow blindly, such as a framework's major version.
- The npm packages (`@libstash/start`, `@libstash/create-start`) have versions of their own, unrelated to these.

What Users write, and what they get:

| User writes                            | Base               | Feature                   | Feature's ancestor |
| -------------------------------------- | ------------------ | ------------------------- | ------------------ |
| `solid --with tailwindcss`             | `solid/base` tip   | `solid/tailwindcss` tip   | `solid/base` tip   |
| `solid@1.2.0 --with tailwindcss`       | `solid/base@1.2.0` | `solid/tailwindcss@1.2.5` | `solid/base@1.2.0` |
| `solid@1.2.0 --with tailwindcss@1.2.3` | `solid/base@1.2.0` | `solid/tailwindcss@1.2.3` | `solid/base@1.2.0` |
| `solid --with tailwindcss@1.1.4`       | `solid/base` tip   | `solid/tailwindcss@1.1.4` | `solid/base@1.1.0` |

- A feature of the project's base given without a version goes with the base: the tip with the tip; with a base release `x.y.0`, the feature's **latest release `x.y.z`** (`solid/tailwindcss@1.2.5` in the second row, if that is the latest of `1.2`). `npx @libstash/start add` reads the base's version from the manifest.
  - The CLI lists the feature's tags with `git ls-remote --tags` (`listReleases()` in `src/user/fetch.ts`; `git tag` for a local repo). Prereleases are left out.
  - The feature must have a release of that `x.y`, or the CLI stops with an error. A feature that was legacy at a base release has none.
  - With `--offline` the tags of a remote repo cannot be listed, so the CLI warns and takes `x.y.0`. A local `--repo` folder is still read with `git tag`.
  - The manifest records the version the CLI chose, e.g. `solid/tailwindcss@1.2.5`.
- Mixin features have versions of their own; without one, they come from the tip.
- [Combinations](layers.md#combinations) have no releases: they are only added between tips.

## Releasing

`npm run dev:release` (`src/dev/commands/release.ts`) only prepares a release locally: it checks that everything is committed and that the release is not empty, then creates the tags. **It never pushes.** The Dev reviews the result and runs the command it prints, which pushes the branches and their tags together, all or nothing:

```
git push --atomic origin <branch>... <tag>...
```

Or drops the tags instead, with the `git tag -d <tag>...` it also prints.

Release a base (or mixin) with its features, after changing the base:

```
npm run dev:cascade solid              # dev:update for every feature that is not legacy; fix conflicts
npm run dev:release solid              # minor: solid/base@1.3.0 and every feature @1.3.0
npm run dev:release solid major        # or major: @2.0.0
git push --atomic origin solid/base solid/tailwindcss ... solid/base@1.3.0 solid/tailwindcss@1.3.0 ...
```

Release one feature, after changing it:

```
npm run dev:release solid/tailwindcss   # solid/tailwindcss@1.3.1
git push --atomic origin solid/tailwindcss solid/tailwindcss@1.3.1
```

Before tagging, it checks, and stops with what to do otherwise:

- If `origin` exists, its tags are fetched first (read-only), so the next number counts releases already published. Without it, or offline, only the local tags count.
- The worktrees of the branches to release hold no uncommitted changes and no merge in progress.
- **Base release:** the base changed since its last release, and every feature that is not legacy is merged up to the base. Legacy and [stacked](layers.md#stacked-features) features, and [combinations](layers.md#combinations), are skipped. The first release is `1.0.0`.
  - Every feature of the base on `origin` must also be here: a feature that is only on `origin` (never pulled, or removed here by `dev:clean`) would get no tag, and Users of the release could not add it. It stops and names them; pull each with `npm run dev:open`. Legacy and stacked features are left out of this check, as a base release skips them anyway. It asks `origin` with `git ls-remote`; if `origin` cannot be reached, it warns and goes on.
- **Feature release:** the base has a release, the feature is merged up to the latest one, and holds **no later base commits**. A feature that was updated with unreleased base changes cannot be released alone: release the base first. The feature changed since its last release.

Then it creates the tags and prints them, each with the commit it points to. Tags are never moved or deleted once pushed; a fix is a new release.
