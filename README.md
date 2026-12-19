# @libstash/start

Start a new project from a slim **base** and add the **features** you need, now or later.

- **Base**: a minimal starter app, e.g. `solid`.
- **Feature**: an add-on for that base, e.g. `tailwindcss`, `pwa`.
- **Mixin**: an add-on for any base, e.g. `docker/node`. Can be added more than once.

What there is: see the [catalog](https://github.com/libstash/start/blob/catalog/README.md).

With an AI agent, describe your project (or leave that out to see what is available) and give it the catalog as plain Markdown:

```
Given my project details: ...
Start a new project using https://raw.githubusercontent.com/libstash/start/catalog/README.md
```

It proposes the command to confirm or change, then asks whether to run it (and fix conflicts and notes) or leave that to you.

Requires Node 22+ and git.

## Start a project

```sh
npx @libstash/start create <base> [<dir>] --with <feature>,<mixin>/<feature>
```

```sh
npx @libstash/start create solid --with tailwindcss,pwa,docker/node
```

## Add features later

Run in your project's folder:

```sh
npx @libstash/start add <feature>,<mixin>/<feature>
```

```sh
npx @libstash/start add pwa,docker/node
```

Features are merged into your files like a `git merge`. Use `--dry-run` to see what would change first.

## Conflicts

If a feature conflicts with your files, the command stops and lists the files to fix. Fix them, then add the remaining features:

```sh
npx @libstash/start continue
```

Or take the feature out again, restoring your files:

```sh
npx @libstash/start continue --abort
```

### Fixing conflicts with an AI agent

The command also writes `.start-pending/CONFLICTS.md`, which explains the project, the files to fix and how to fix each kind of conflict. Give an AI coding agent in your project's folder this prompt, then run `continue` yourself:

```text
Fix the conflicts as .start-pending/CONFLICTS.md describes.
```

## Versions

By default you get the latest of everything. Add `@<version>` to use a release:

```sh
npx @libstash/start create solid@1.2.0 --with tailwindcss
```

Features without a version then come from their latest release of `1.2`. Features already in a project are never upgraded.

## Notes

- Bases and features are downloaded with [degit](https://github.com/Rich-Harris/degit) under the hood; the merging into your project is done by this CLI.
- Dependencies are not installed: run your package manager afterwards.
- `start.json` in your project records the base and features used.
- Private repo: `--repo <user/repo> --mode git` uses your own git credentials.
- `--help` on any command lists all options.

## License

The CLI and Dev tools on `main` are [MIT](LICENSE.md).

The base, feature and mixin branches are [0BSD](https://opensource.org/license/0bsd): you can use what they add to your project without credit or notice, under any terms.

Some layers include code from other projects, such as a framework's starter files. That code keeps the license of the project it comes from, and 0BSD covers only what the layers add to it.
