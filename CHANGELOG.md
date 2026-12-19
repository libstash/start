# Changelog

Changes to the `@libstash/start` CLI, newest first.

Bases and features are in the [catalog](https://github.com/libstash/start/blob/catalog/README.md).

## v0.3.1

### Changed

- When an AI agent starts your project from the catalog, it sets it up in the current folder if that folder is
  empty, gives the `npx @libstash/start create` command exactly as you run it, and says what is left to do after it
  runs: fixing conflicts, `continue`, then the notes.

## v0.3.0

### New

- Let an AI agent start your project: describe it and give the agent the catalog, and it proposes the
  `npx @libstash/start create` command for you to confirm, then runs it or leaves it to you. The prompt is in the
  README.

### Fixed

- `npx @libstash/start create solid --with cloudflare` now brings all the files of the Cloudflare base, such as
  `worker/`, which were missing.

## v0.2.1

### Changed

- Once `create`, `add` or `continue` is done, it shows all the notes on what your project still needs, not only the
  new ones, with the prompt for an AI agent.

### Fixed

- `npm create @libstash/start` no longer reports an npm error when features clash and the run stops for you to fix
  the conflicts.

## v0.2.0

### New

- `npx @libstash/start help` lists the commands. `-h` and `--help` work too, and `<command> --help` still shows the
  help for one command.
- Your project gets its name everywhere it shows up, such as `package.json` and the page title: the folder's name, or
  your own with `npx @libstash/start create solid my-app --name shop`. Features you add later use it too.
- Notes on what your project still needs with the features you picked, such as `--host` for Vite when you add
  `docker/node`. They are shown after `create` and `add`, kept in `start.json`, and come with a ready prompt to let an
  AI agent apply them.

### Changed

- `create`, `add` and `continue` are easier to read: a short title, one line per layer, the files of each layer in
  neat rows, and what to do next at the end.
- Errors say what to do next, with the commands to run on their own lines, ready to copy.
- A command typed wrong gets a short note on what is missing, instead of the whole usage.
- A layer with conflicts is shown as "Added … with conflicts", and files say "1 conflict" or "2 conflicts".
- Run from GitHub or a local copy rather than npm, the CLI says where its code comes from.
- Download warnings show up as ⚠️ lines.

## v0.1.1

### Changed

- When features clash, the two ways to go on are easier to read: each command sits under a short label that says
  what it does, keep the feature and add the rest, or take it out again.

## v0.1.0

**Start your next project with a single command.** Pick a slim base, add the features you want, and start coding:

```sh
npx @libstash/start create solid my-app --with tailwindcss,motion,lucide,docker/node
```

**Need more later?** Add features to the project you already have, in one line:

```sh
npx @libstash/start add pwa,favicon
```

**When features clash,** the CLI stops and shows what to fix, with a guide your AI agent can
follow. Then go on, or change your mind:

```sh
npx @libstash/start continue
npx @libstash/start continue --abort
```

All it needs is Node 22+ and git.
