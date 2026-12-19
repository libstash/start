/*
 * Writes the catalog: every base, feature and mixin, with what each is (see "Catalog" in docs/dev.md). Generated
 * from the branches, never written by hand, so it cannot drift from them.
 *
 * Usage:
 *   npm run dev:catalog                          write .dev/CATALOG.md from the local branches
 *   npm run dev:catalog -- --origin              ... from the branches on origin, as Users get them
 *   npm run dev:catalog -- [--origin] --out <file>   write <file> instead
 *
 * The Dev's copy goes to .dev/, which main ignores (the dev branch's own .gitignore keeps it out of that worktree).
 * The published catalog is the "catalog" branch, which the Catalog workflow (.github/workflows/catalog.yml)
 * makes with --origin and pushes, when run by hand on GitHub.
 *
 * Read-only for the repo and origin:
 *   local:     each <base>/<layer> branch, the local one if there is one, else origin's as last fetched; local tags
 *   --origin:  git fetch --quiet --prune origin; the branches on origin; git ls-remote --tags --refs origin
 *   git show <ref>:start.json   # each layer's description, type, parent, import, legacy
 *
 * The output is sorted and holds no date, so a second run from the same branches gives the same file.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { joinedFeatures } from "../../shared/combination.ts";
import { StartError } from "../../shared/errors.ts";
import { git, tryGit } from "../../shared/git.ts";
import { type LayerConfig } from "../../shared/layer-config.ts";
import { heading, ICON, next, rows, style, title } from "../../shared/output.ts";
import { formatVersion, latestVersion } from "../../shared/version.ts";
import { readLayerConfig } from "../layers.ts";
import { hasRemote, REMOTE, repoRoot } from "../repo.ts";
import { devRun } from "../run.ts";

const USAGE = "usage: npm run dev:catalog [-- [--origin] [--out <file>]]";

/** The file's name, in .dev/ and on the catalog branch. */
export const CATALOG = "CATALOG.md";

/** Its name on the catalog branch, which GitHub shows when the branch is opened. */
export const PUBLISHED = "README.md";

/** The branch the Catalog workflow publishes the catalog to. Not a layer: its name has no "/". */
export const CATALOG_BRANCH = "catalog";

const NO_DESCRIPTION = "_No description._";

/** The published catalog as plain Markdown, which AI agents read more reliably than GitHub's page of it. */
export const RAW_URL = "https://raw.githubusercontent.com/libstash/start/catalog/README.md";

/**
 * How an AI agent turns the catalog into an answer for a User who describes their project. Condensed: rules, no
 * background, as in a layer's notes.
 */
const FOR_AGENTS = [
  "## For AI agents",
  "To start a User's project: ask only about choices that depend on the answer; run nothing until the User " +
    "confirms the command.",
  [
    "1. No project details: list each base with its main features, and the mixins.",
    "2. Choose a base and its features together, by their first-column names; a needed feature can decide the " +
      "base. Never combine bases: another comes in only through a feature. Unless told otherwise, also choose " +
      "what a developer needs to develop, run and maintain the project. Follow each feature's notes. Never write " +
      "a combination (a name with `+`) or anything not in this catalog in any command, not even a draft.",
    "3. Go through every mixin feature by its full name; choose each that works with the base and features, even " +
      "if not asked for or maybe unused. Chosen ones go in `--with`, never a later `add`.",
    "4. Propose: the folder (full path): the current one if it is empty (check it; if the User said otherwise, " +
      "ask), else a new folder `<name>` in it; `npx @libstash/start create <base> [<name>] --with <feature>,...` " +
      "as written, with no `cd` or other command before it, without `<name>` for the empty current folder (the project takes its name); per chosen layer, what it adds " +
      "and why; at least one thing the project needs that this catalog lacks; that after it runs, conflicts are " +
      "fixed, `continue` is run until the run ends, then each note is done. Then, apart, each base, feature and " +
      "mixin feature not chosen, with why. Propose again after any change.",
    "5. Once confirmed, ask who runs it; if you cannot run commands, the User does.",
    "6. You: run it from the folder you proposed, or its parent for a new `<name>`. Every step its output gives " +
      "is yours, even when worded for the User: do each in order without asking, including the commands it prints " +
      "to go on (fix the conflicts, then run `continue` yourself, again until the run ends), then each note with " +
      "its check. Stop only for a choice that is the User's or a step you cannot do. Then say what you changed and " +
      "what is left.",
    "7. The User: give the command; once they paste its output, do its steps as in 6 and give each command left.",
  ].join("\n"),
].join("\n\n");

export default function catalogCommand(args: string[]): void {
  let origin = false;
  let out: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--origin") origin = true;
    else if (args[i] === "--out" && args[i + 1] !== undefined && out === undefined) out = args[++i];
    else throw new StartError(USAGE);
  }

  const root = repoRoot();
  let source: CatalogSource;
  if (origin) {
    if (!hasRemote(root)) throw new StartError(`no ${REMOTE} remote`);
    const fetched = tryGit(["fetch", "--quiet", "--prune", REMOTE], { cwd: root });
    if (!fetched.ok) throw new StartError(`cannot fetch from ${REMOTE}:\n${fetched.stderr}`);
    source = remoteSource(root);
  } else {
    source = localSource(root);
  }

  const path = out === undefined ? join(root, ".dev", CATALOG) : resolve(out);
  const text = renderCatalog(source);
  const shown = relative(process.cwd(), path) || path;
  const current = existsSync(path) && readFileSync(path, "utf8") === text;
  if (!current) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  console.log(catalogReport(source, origin, shown, current).join("\n"));
}

/**
 * What dev:catalog prints: the title, a row per base and mixin, the file, and what to fix.
 *
 *   📖 Catalog · 16 layer branches here
 *
 *      solid       base   9 features  1.2.0
 *      cloudflare  base   3 features  no release  ⚠️ 2 without description
 *      pwa         mixin  2 features  no release
 *
 *   ✅ Wrote .dev/CATALOG.md
 */
function catalogReport(source: CatalogSource, origin: boolean, shown: string, current: boolean): string[] {
  const count = source.branches.length;
  const where = origin ? `on ${REMOTE}` : "here";
  const lines = ["", title(ICON.catalog, "Catalog", `${count} layer branch${count === 1 ? "" : "es"} ${where}`), ""];

  const { bases, mixins } = groups(source);
  const cells: string[][] = [];
  const lacking: string[] = [];
  for (const [kind, names] of [
    ["base", bases],
    ["mixin", mixins],
  ] as const) {
    for (const name of names) {
      const { features, undescribed, invalid } = sectionStats(source, name);
      const version = latestVersion(source.releases.get(`${name}/base`) ?? []);
      const notes = [
        ...(undescribed > 0 ? [`${undescribed} without description`] : []),
        ...(invalid > 0 ? [`${invalid} with a start.json not valid`] : []),
      ];
      if (notes.length > 0) lacking.push(name);
      cells.push([
        name,
        kind,
        `${features} feature${features === 1 ? "" : "s"}`,
        version === undefined ? style.dim("no release") : formatVersion(version),
        ...(notes.length > 0 ? [style.yellow(`${ICON.warn} ${notes.join(", ")}`)] : []),
      ]);
    }
  }
  if (cells.length === 0) cells.push([style.dim("no bases or mixins yet")]);
  lines.push(...rows(cells), "");

  lines.push(heading(ICON.ok, current ? `${shown} is up to date` : `Wrote ${shown}`), "");
  if (lacking.length > 0) {
    const commands = lacking.map((name) => devRun("check", name));
    lines.push(next("Set the `description` in their start.json. To list them, run:", ...commands), "");
  }
  return lines;
}

/** How many features a base or mixin has, and of its layers, how many lack a description or a valid start.json. */
function sectionStats(source: CatalogSource, name: string): { features: number; undescribed: number; invalid: number } {
  const baseBranch = `${name}/base`;
  const baseConfig = source.config(baseBranch);
  const mixin = typeof baseConfig !== "string" && baseConfig.type === "mixin";
  const features = source.branches
    .filter((branch) => branch.startsWith(`${name}/`) && branch !== baseBranch)
    .map((branch) => branch.slice(name.length + 1));
  let undescribed = typeof baseConfig !== "string" && baseConfig.description === undefined ? 1 : 0;
  let invalid = typeof baseConfig === "string" ? 1 : 0;
  for (const feature of features) {
    if (typeof source.config(`${name}/${feature}`) === "string") invalid++;
    else if (featureRow(source, name, mixin, feature)[1] === NO_DESCRIPTION) undescribed++;
  }
  return { features: features.length, undescribed, invalid };
}

/** What the catalog is made from: the layer branches, their start.json, and their releases. */
export interface CatalogSource {
  /** Every layer branch, <base>/<layer>, sorted. */
  branches: string[];
  /** A layer's settings, or the message why its start.json is not valid. */
  config(branch: string): LayerConfig | string;
  /** The release versions of each branch, e.g. solid/tailwindcss → ["1.2.0", "1.2.1"]. */
  releases: Map<string, string[]>;
}

/** The branches on origin as last fetched, and the tags on origin. */
function remoteSource(root: string): CatalogSource {
  const prefix = `refs/remotes/${REMOTE}/`;
  const branches = layerBranches(
    git(["for-each-ref", "--format=%(refname)", prefix], { cwd: root })
      .split("\n")
      .map((ref) => ref.slice(prefix.length)),
  );
  const listed = tryGit(["ls-remote", "--tags", "--refs", REMOTE], { cwd: root });
  if (!listed.ok) throw new StartError(`cannot list the tags on ${REMOTE}:\n${listed.stderr}`);
  const tags = listed.stdout.split("\n").map((line) => line.split("\t")[1] ?? "");
  return makeSource(branches, tags, (branch) => readLayerConfig(root, branch, `${prefix}${branch}`));
}

/**
 * What is here: every layer branch, the local one if there is one, else origin's as last fetched (nothing is
 * fetched); and the local tags. For the Dev's copy, and for dev:check, which checks what is about to be pushed.
 */
export function localSource(root: string): CatalogSource {
  const list = (prefix: string) =>
    layerBranches(
      git(["for-each-ref", "--format=%(refname)", prefix], { cwd: root })
        .split("\n")
        .map((ref) => ref.slice(prefix.length)),
    );
  const local = new Set(list("refs/heads/"));
  const remote = `refs/remotes/${REMOTE}/`;
  const branches = [...new Set([...local, ...list(remote)])].sort();
  const tags = git(["for-each-ref", "--format=%(refname)", "refs/tags/"], { cwd: root }).split("\n");
  return makeSource(branches, tags, (branch) =>
    readLayerConfig(root, branch, local.has(branch) ? `refs/heads/${branch}` : `${remote}${branch}`),
  );
}

/** Only <base>/<layer> names: main, wip and origin/HEAD are not layers. */
function layerBranches(names: string[]): string[] {
  return names.filter((name) => name.split("/").length === 2 && name !== "HEAD").sort();
}

function makeSource(branches: string[], tagRefs: string[], read: (branch: string) => LayerConfig): CatalogSource {
  const releases = new Map<string, string[]>();
  for (const ref of tagRefs) {
    const match = /^refs\/tags\/([^/]+\/[^/@]+)@(.+)$/.exec(ref);
    if (match === null) continue;
    const list = releases.get(match[1]!) ?? [];
    list.push(match[2]!);
    releases.set(match[1]!, list);
  }
  const cache = new Map<string, LayerConfig | string>();
  const config = (branch: string) => {
    let value = cache.get(branch);
    if (value === undefined) {
      try {
        value = read(branch);
      } catch (error) {
        if (!(error instanceof StartError)) throw error;
        value = error.message;
      }
      cache.set(branch, value);
    }
    return value;
  };
  return { branches, config, releases };
}

/** The bases and mixins that have a <name>/base branch, sorted. */
function groups(source: CatalogSource): { bases: string[]; mixins: string[] } {
  const bases: string[] = [];
  const mixins: string[] = [];
  for (const branch of source.branches) {
    const [name, layer] = branch.split("/") as [string, string];
    if (layer !== "base") continue;
    const config = source.config(branch);
    (typeof config !== "string" && config.type === "mixin" ? mixins : bases).push(name);
  }
  return { bases, mixins };
}

/** The whole of CATALOG.md. */
export function renderCatalog(source: CatalogSource): string {
  const { bases, mixins } = groups(source);
  const parts = [
    "<!-- Generated by `npm run dev:catalog` from the layer branches. Do not edit by hand. -->",
    "# Catalog",
    "What you can start a project from, and add to one. Start a project with " +
      "`npx @libstash/start create <base> --with <feature>,...`, or add to one with " +
      "`npx @libstash/start add <feature>,...`. Each comes from the tip of its branch unless you give a version: " +
      "see the [README](https://github.com/libstash/start#readme).",
    "With an AI agent, describe your project (or leave that out to see what is available) and give it this " +
      "catalog as plain Markdown:",
    ["```", "I am building a homepage.", `Start a new project using ${RAW_URL}`, "```"].join("\n"),
    FOR_AGENTS,
    "## Bases",
    ...(bases.length > 0 ? bases.map((base) => renderSection(source, base)) : ["None yet."]),
    "## Mixins",
    "A mixin can be added to a project of any base, by the full name of its feature.",
    ...(mixins.length > 0 ? mixins.map((mixin) => renderSection(source, mixin)) : ["None yet."]),
  ];
  return parts.join("\n\n") + "\n";
}

/** One base's or mixin's section, from its ### heading to before the next heading. */
export function renderSection(source: CatalogSource, name: string): string {
  const baseBranch = `${name}/base`;
  const baseConfig = source.config(baseBranch);
  const mixin = typeof baseConfig !== "string" && baseConfig.type === "mixin";
  const lines: string[] = [`### ${name}`, ""];
  lines.push(typeof baseConfig === "string" ? `_${baseConfig}_` : (baseConfig.description ?? NO_DESCRIPTION));
  lines.push("");

  if (mixin) {
    lines.push(`Add to any project: \`npx @libstash/start add ${name}/<feature>\`.`);
  } else {
    const release = latest(source, baseBranch);
    lines.push(
      `Start a project: \`npx @libstash/start create ${name}\`. ` +
        (release === "-" ? "No release yet: the tip of its branch is used." : `Latest release: ${release}.`),
    );
  }
  if (typeof baseConfig !== "string" && baseConfig.legacy !== undefined) {
    lines.push("", `**Legacy**, no longer maintained${baseConfig.legacy ? `: ${baseConfig.legacy}` : "."}`);
  }
  const importers = source.branches.filter((branch) => {
    const config = source.config(branch);
    return !branch.startsWith(`${name}/`) && typeof config !== "string" && config.import?.base === name;
  });
  if (importers.length > 0) {
    lines.push(
      "",
      `Imported by ${importers.map((branch) => `\`${branch}\``).join(", ")}: a project with that feature can ` +
        `add the features below too, as \`${name}/<feature>\`.`,
    );
  }

  const features = source.branches
    .filter((branch) => branch.startsWith(`${name}/`) && branch !== baseBranch)
    .map((branch) => branch.slice(name.length + 1));
  // Combinations last: Users never name them.
  const ordered = [
    ...features.filter((feature) => joinedFeatures(feature) === undefined),
    ...features.filter((feature) => joinedFeatures(feature) !== undefined),
  ];
  lines.push("");
  if (ordered.length === 0) {
    lines.push("No features yet.");
  } else {
    const rows = ordered.map((feature) => featureRow(source, name, mixin, feature));
    lines.push(...table(["Feature", "Description", "Notes", "Release"], rows));
  }
  return lines.join("\n");
}

/** A feature's row: its name as Users write it, its description, notes, and its latest release. */
function featureRow(source: CatalogSource, name: string, mixin: boolean, feature: string): string[] {
  const branch = `${name}/${feature}`;
  const config = source.config(branch);
  const label = `\`${mixin ? branch : feature}\``;
  if (typeof config === "string") return [label, "", config, latest(source, branch)];

  const describe = (layer: string): string | undefined => {
    const other = source.config(`${name}/${layer}`);
    return typeof other === "string" ? undefined : other.description;
  };
  const notes: string[] = [];
  let description: string;
  const joined = joinedFeatures(feature);
  if (joined !== undefined) {
    const [a, b] = joined;
    // It inherits the description of the feature it was made from; only one of its own counts.
    const own = config.description !== undefined && ![describe(a), describe(b)].includes(config.description);
    description = own ? config.description! : `\`${a}\` with \`${b}\``;
    notes.push(`added by itself with \`${a}\` and \`${b}\`: never name it`);
  } else {
    const builtOn = config.parent ?? "base";
    const inherited = config.description === undefined || config.description === describe(builtOn);
    description = inherited ? NO_DESCRIPTION : config.description!;
    if (config.parent !== undefined) notes.push(`needs \`${config.parent}\`: name both`);
    if (config.import !== undefined) {
      const other = config.import.base;
      notes.push(`brings in the \`${other}\` base: its features can then be added as \`${other}/<feature>\``);
    }
  }
  if (config.legacy !== undefined) notes.push(`legacy${config.legacy ? `: ${config.legacy}` : ""}`);
  return [label, description, notes.join("; "), latest(source, branch)];
}

/** The latest release of a branch, in backticks, or "-". */
function latest(source: CatalogSource, branch: string): string {
  const version = latestVersion(source.releases.get(branch) ?? []);
  return version === undefined ? "-" : `\`${formatVersion(version)}\``;
}

/** A Markdown table, padded as Prettier pads one, so formatting the file changes nothing. */
function table(header: string[], rows: string[][]): string[] {
  const cells = [header, ...rows].map((row) => row.map((cell) => cell.replaceAll("|", "\\|")));
  const widths = header.map((_, i) => Math.max(3, ...cells.map((row) => row[i]!.length)));
  const line = (row: string[]) => `| ${row.map((cell, i) => cell.padEnd(widths[i]!)).join(" | ")} |`;
  return [line(cells[0]!), line(widths.map((width) => "-".repeat(width))), ...cells.slice(1).map(line)];
}

/** The section of a base or mixin in the text of CATALOG.md, as renderSection() writes it; undefined if missing. */
export function sectionIn(text: string, name: string): string | undefined {
  const lines = text.split("\n");
  const start = lines.indexOf(`### ${name}`);
  if (start === -1) return undefined;
  let end = lines.findIndex((line, i) => i > start && line.startsWith("#"));
  if (end === -1) end = lines.length;
  return lines.slice(start, end).join("\n").trimEnd();
}
