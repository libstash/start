# Changelog

Changes to the `@libstash/start` CLI, newest first.

Bases and features are in the [catalog](https://github.com/libstash/start/blob/catalog/README.md).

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
