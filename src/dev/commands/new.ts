/*
 * Creates a base or a feature, each as a branch with its own worktree, and its compose file on main.
 *
 * Usage:
 *   npm run dev:new <base>              a base: orphan branch <base>/base, whose init commit holds a basic
 *                                       start.json (BASE_CONFIG) and an empty .startignore
 *   npm run dev:new <mixin> --mixin     a mixin base: the same, with start.json { "type": "mixin" }
 *   npm run dev:new <base>/<feature>    a feature: branch <base>/<feature> from <base>/base (also for mixins)
 *   npm run dev:new <base>/<feature> --on <parent>
 *                                       a stacked feature: branch from <base>/<parent>, with one commit that sets
 *                                       "parent" in start.json (not for mixins)
 *   npm run dev:new <base>/<a>+<b>      a combination of two features, named in alphabetical order: branch from
 *                                       <base>/<a>, with <base>/<b> merged in (not for mixins). Conflicts are left
 *                                       for the Dev to resolve.
 *
 * State-changing commands, as run by hand from the repo root:
 *
 *   # base: start.json as BASE_CONFIG (mixin: MIXIN_CONFIG) and an empty .startignore
 *   config=$(printf '%s' "$BASE_CONFIG" | git hash-object -w --stdin)
 *   empty=$(git hash-object -w --stdin </dev/null)
 *   tree=$(printf '100644 blob %s\tstart.json\n100644 blob %s\t.startignore\n' "$config" "$empty" | git mktree)
 *   commit=$(git commit-tree "$tree" -m "<base>: init")
 *   git branch <base>/base "$commit"
 *   git worktree add .worktrees/<base>/base <base>/base
 *
 *   # feature (start point is origin/<base>/base when the base exists only on the remote)
 *   git worktree add -b <base>/<feature> .worktrees/<base>/<feature> <base>/base
 *
 *   # stacked feature: the same from <base>/<parent>, then in the new worktree
 *   #   set "parent": "<parent>" in start.json
 *   git add start.json
 *   git commit -m "<base>/<feature>: on <base>/<parent>"
 *
 *   # combination: the same from <base>/<a>, then in the new worktree
 *   git merge --no-ff -m "<base>/<a>+<b>: join <base>/<a> and <base>/<b>" <base>/<b>
 *
 * Then, for both, it copies compose/.skel into compose/<base>/ on main (see addCompose()).
 */
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { combinationProblem, JOIN, joinedFeatures, looksLikeCombination } from "../../shared/combination.ts";
import { StartError } from "../../shared/errors.ts";
import { git, tryGit } from "../../shared/git.ts";
import { LAYER_CONFIG as CONFIG_FILE, parseLayerConfig } from "../../shared/layer-config.ts";
import { NAME } from "../../shared/name.ts";
import {
  heading,
  ICON,
  indent,
  labelled,
  next,
  plural,
  rows,
  shellCommand,
  style,
  title,
} from "../../shared/output.ts";
import { inspectImports } from "../imports.ts";
import { branchIcon } from "../layers.ts";
import { localOrRemote, refExists, REMOTE, repoRoot } from "../repo.ts";
import { vscodeAnchor } from "../vscode.ts";
import { worktreeAction } from "../worktrees.ts";
import { importFindings } from "./open.ts";
import { withMergeConfig } from "./update.ts";

/**
 * The layer's start.json in a new base's init commit (see "Layer start.json" in docs/layers.md): an empty description
 * for the Dev to fill in, package.json merged as JSON and .gitignore as a list, which nearly every base has, so its
 * features inherit both.
 */
const BASE_CONFIG =
  JSON.stringify(
    { description: "", files: { "package.json": { strategy: "json" }, ".gitignore": { strategy: "union" } } },
    null,
    2,
  ) + "\n";

/** The same for a mixin base: no package.json strategy, as a mixin never holds one. */
const MIXIN_CONFIG = JSON.stringify({ type: "mixin", description: "" }, null, 2) + "\n";

const USAGE = "usage: npm run dev:new <base> [--mixin] | <base>/<feature> [--on <parent>] | <base>/<a>+<b>";

export default function newCommand(args: string[]): void {
  // Without --, npm keeps --mixin for itself and passes it on only as npm_config_mixin.
  const mixin = args.includes("--mixin") || process.env.npm_config_mixin === "true";
  // --on <parent>, or --on=<parent>; without --, npm passes it on only as npm_config_on.
  let parent = process.env.npm_config_on || undefined;
  const names: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--mixin") continue;
    if (arg === "--on") parent = args[++i] ?? "";
    else if (arg.startsWith("--on=")) parent = arg.slice("--on=".length);
    else names.push(arg);
  }
  if (names.length !== 1 || names[0]!.startsWith("-")) throw new StartError(USAGE);
  const [base, feature = "base", ...rest] = names[0]!.split("/");
  if (rest.length > 0 || base === undefined) throw new StartError(`invalid name "${names[0]}"\n${USAGE}`);
  if (mixin && feature !== "base") {
    throw new StartError(`--mixin is only for a mixin base; a feature inherits its type from its base\n${USAGE}`);
  }
  if (parent !== undefined && feature === "base") {
    throw new StartError(`--on is only for a feature: the feature of the same base it is built on\n${USAGE}`);
  }
  if (parent === "base" || parent === feature) {
    throw new StartError(
      `--on ${parent}: name another feature of ${base}; every feature is built on the base\n${USAGE}`,
    );
  }
  const joined = looksLikeCombination(feature) ? joinedFeatures(feature) : undefined;
  if (looksLikeCombination(feature)) {
    if (joined === undefined) throw new StartError(`invalid name "${feature}": ${combinationProblem(feature)}`);
    if (parent !== undefined) {
      throw new StartError(`--on is not for a combination: it is built on the two features it joins\n${USAGE}`);
    }
  }
  for (const name of [base, ...(joined ?? [feature]), ...(parent === undefined ? [] : [parent])]) {
    if (!NAME.test(name)) {
      throw new StartError(
        `invalid name "${name}": use lowercase letters, digits and single hyphens, starting with a letter`,
      );
    }
  }

  const root = repoRoot();
  const branch = `${base}/${feature}`;
  const worktree = join(root, ".worktrees", base, feature);
  /** For a combination: how merging the second feature went. */
  let merge: Merge | undefined;
  /** For a stacked feature: why start.json could not be committed, if it could not. */
  let stackError: string | undefined;

  if (refExists(root, `refs/heads/${branch}`)) throw new StartError(`branch ${branch} already exists`);
  if (refExists(root, `refs/remotes/${REMOTE}/${branch}`))
    throw new StartError(`branch ${branch} already exists on origin`);
  if (existsSync(worktree)) throw new StartError(`folder ${relative(root, worktree)} already exists`);

  if (feature === "base") {
    // Build the init commit first, so a failure (e.g. no git identity) leaves no branch or worktree behind.
    // A basic start.json and an empty .startignore, for the Dev to fill in.
    const blob = (input: string) => git(["hash-object", "-w", "--stdin"], { cwd: root, input });
    const entries =
      `100644 blob ${blob(mixin ? MIXIN_CONFIG : BASE_CONFIG)}\t${CONFIG_FILE}\n` +
      `100644 blob ${blob("")}\t.startignore\n`;
    const tree = git(["mktree"], { cwd: root, input: entries });
    const commit = git(["commit-tree", tree, "-m", `${base}: init`], { cwd: root });
    git(["branch", branch, commit], { cwd: root });
    git(["worktree", "add", worktree, branch], { cwd: root });
  } else {
    const find = (layer: string) => localOrRemote(root, `${base}/${layer}`);
    const baseRef = find("base");
    if (baseRef === undefined)
      throw new StartError(`base ${base}/base not found; create it with: npm run dev:new ${base}`);
    // A stacked feature starts from its parent, which holds the base; a combination from the first it joins.
    const on = parent ?? joined?.[0] ?? "base";
    const start = find(on);
    if (start === undefined) {
      throw new StartError(`${base}/${on} not found; create it with: npm run dev:new ${base}/${on}`);
    }
    const file = tryGit(["show", `${start}:${CONFIG_FILE}`], { cwd: root });
    const config = parseLayerConfig(file.ok ? file.stdout : undefined, `${base}/${on}`);
    if (config.legacy !== undefined) {
      throw new StartError(
        `${base}/${on} is legacy${config.legacy ? ` (${config.legacy})` : ""}; no new features are added to it`,
      );
    }
    if (parent !== undefined && config.type === "mixin") {
      throw new StartError(`${base} is a mixin; --on is only for features of a base`);
    }
    let second: string | undefined;
    if (joined !== undefined) {
      if (config.type === "mixin")
        throw new StartError(`${base} is a mixin; combinations are only for features of a base`);
      second = find(joined[1]);
      if (second === undefined) {
        throw new StartError(`${base}/${joined[1]} not found; create it with: npm run dev:new ${base}/${joined[1]}`);
      }
      const other = tryGit(["show", `${second}:${CONFIG_FILE}`], { cwd: root });
      const otherConfig = parseLayerConfig(other.ok ? other.stdout : undefined, `${base}/${joined[1]}`);
      if (otherConfig.legacy !== undefined) {
        throw new StartError(`${base}/${joined[1]} is legacy; no combination is made with it`);
      }
    }
    git(["worktree", "add", "--no-track", "-b", branch, worktree, start], { cwd: root });
    if (second !== undefined) merge = mergeSecond(root, worktree, branch, `${base}/${joined![0]}`, second);
    if (parent !== undefined) {
      // The parent's start.json, with "parent" set: the User CLI and the Dev commands read it from there.
      const data = file.ok ? (JSON.parse(file.stdout) as Record<string, unknown>) : {};
      writeFileSync(join(worktree, CONFIG_FILE), JSON.stringify({ ...data, parent }, null, 2) + "\n");
      git(["add", CONFIG_FILE], { cwd: worktree });
      const commit = tryGit(["commit", "--quiet", "-m", `${branch}: on ${base}/${parent}`], { cwd: worktree });
      if (!commit.ok) stackError = commit.stderr || commit.stdout;
    }
  }

  // A stacked feature or a combination inherits the import of the feature it is made from.
  const imports = feature === "base" ? undefined : inspectImports(root, branch, worktree);
  let compose: string[] = [];
  let composeError: string | undefined;
  try {
    compose = addCompose(root, base, feature);
  } catch (error) {
    composeError = `could not copy compose/.skel into compose/${base}: ${(error as Error).message}`;
  }

  const detail = mixin
    ? "mixin"
    : parent !== undefined
      ? `on ${base}/${parent}`
      : joined !== undefined
        ? `joins ${joined.map((f) => `${base}/${f}`).join(" and ")}`
        : undefined;
  const lines = ["", title(ICON.new, `New ${branch}`, detail), ""];
  const dim = (cells: string[]) => cells.map((cell, i) => (i < 2 ? cell : style.dim(cell)));
  const made = [dim([branchIcon(root, branch), branch, "branch, worktree", relative(root, worktree)])];
  if (imports?.worktree?.added !== undefined) {
    const icon = imports.worktree.added === "origin" ? ICON.remote : ICON.ok;
    made.push(dim([icon, imports.base, "worktree", worktreeAction(root, imports.worktree)]));
  }
  if (merge !== undefined && merge.error === undefined) {
    const conflicts = merge.conflicts.length;
    const how = conflicts === 0 ? "no conflicts" : `${plural(conflicts, "conflict")}, left for you to resolve`;
    made.push(dim([conflicts === 0 ? ICON.ok : ICON.fail, merge.second, "merged", how]));
  }
  if (parent !== undefined && stackError === undefined) {
    made.push(dim([ICON.ok, CONFIG_FILE, "committed", `"parent": "${parent}"`]));
  }
  made.push(...compose.map((file) => dim([ICON.file, file, "file", "added on main"])));
  lines.push(...rows(made), "");

  if (merge !== undefined && merge.conflicts.length > 0) {
    lines.push(heading(ICON.fail, "Conflicts", merge.conflicts.length, "red"), "", ...indent(merge.conflicts), "");
  }
  const warnings = [
    ...(merge?.error === undefined ? [] : [`could not merge ${merge.second}; merge it by hand:\n${merge.error}`]),
    ...(stackError === undefined ? [] : [`could not commit ${CONFIG_FILE}; commit it by hand:\n${stackError}`]),
    ...(composeError === undefined ? [] : [composeError]),
  ];
  if (warnings.length > 0) {
    lines.push(heading(ICON.warn, "Warnings", warnings.length, "yellow"), "");
    for (const warning of warnings) {
      const [first = "", ...rest] = warning.trim().split("\n");
      lines.push(...indent([first, ...rest.map((line) => style.dim(line))]));
    }
    lines.push("");
  }
  lines.push(...importFindings(branch, imports));

  const step =
    feature === "base"
      ? "Scaffold the starter app, then commit."
      : joined !== undefined
        ? `${merge !== undefined && merge.conflicts.length > 0 ? "Resolve the conflicts, add" : "Add"} the code for the two together, then commit.`
        : "Develop the feature, then commit.";
  lines.push(next(`${step} Ctrl+click to open it in VS Code:`), ...indent([vscodeAnchor(worktree)]));
  const file = compose.find((path) => path.endsWith(`/compose.${feature}.yaml`));
  if (file !== undefined) {
    const run = shellCommand(["docker", "compose", "-f", file, "up"]);
    lines.push(
      "",
      ...labelled([[ICON.compose, "Adjust it to the layer, commit it on main, and run it:", style.bold(run)]]),
    );
  }
  console.log([...lines, ""].join("\n"));
}

/** How merging a combination's second feature went: the files left with conflicts, or why it failed otherwise. */
interface Merge {
  second: string;
  conflicts: string[];
  error?: string;
}

/**
 * For a new combination: merges the second feature it joins into the worktree, made from the first. Conflicts are
 * left in the worktree for the Dev to resolve. Returns how it went. Files are merged as
 * dev:update merges them (withMergeConfig()): json and union files as the User CLI does, and start.json keeping the
 * first feature's description where the two differ.
 */
function mergeSecond(root: string, worktree: string, branch: string, first: string, secondRef: string): Merge {
  const second = secondRef.replace(/^refs\/(heads|remotes)\//, "");
  const merge = withMergeConfig(root, branch, secondRef, (config) =>
    tryGit([...config, "merge", "--no-ff", "-m", `${branch}: join ${first} and ${second}`, secondRef], {
      cwd: worktree,
    }),
  );
  if (merge.ok) return { second, conflicts: [] };
  const conflicts = git(["diff", "--name-only", "--diff-filter=U"], { cwd: worktree }).split("\n").filter(Boolean);
  if (conflicts.length === 0) return { second, conflicts, error: merge.stderr || merge.stdout };
  return { second, conflicts };
}

/**
 * Copies compose/.skel into compose/<base>/ for a new layer, as files on main for the Dev to commit
 * (see "Running a layer with Docker Compose" in docs/dev.md):
 * - compose.base.yaml (the base's full service) stays compose.base.yaml.
 * - For a feature, compose.feature.yaml (which extends the base's service) becomes compose.<feature>.yaml.
 *   A base gets no feature file. A feature gets compose.base.yaml too if it is missing, so its extends works.
 * - In both templates, __BASE__ and __LAYER__ are filled in (__LAYER__ is "base" in compose.base.yaml).
 * - Every other entry (the .env symlink) is copied as is, links kept as links.
 * Never overwrites: entries already in compose/<base>/ are kept. Returns the paths added, relative to root.
 */
function addCompose(root: string, base: string, layer: string): string[] {
  const skel = join(root, "compose", ".skel");
  if (!existsSync(skel)) return [];
  const dir = join(root, "compose", base);
  mkdirSync(dir, { recursive: true });
  const added: string[] = [];
  for (const entry of readdirSync(skel)) {
    // The layer each template is for; undefined for entries that are copied as they are.
    const templateLayer = entry === "compose.base.yaml" ? "base" : entry === "compose.feature.yaml" ? layer : undefined;
    if (templateLayer === "base" && entry === "compose.feature.yaml") continue; // a base gets no feature file
    const from = join(skel, entry);
    const to = join(dir, templateLayer === undefined ? entry : `compose.${templateLayer}.yaml`);
    if (present(to)) continue;
    if (templateLayer !== undefined) {
      // Compose service names cannot hold a "+": a combination's service is <a>_<b>.
      const service = templateLayer.replaceAll(JOIN, "_");
      const text = readFileSync(from, "utf8")
        .replace(/^( +)__LAYER__:$/gm, `$1${service}:`)
        .replaceAll("__LAYER__-<service>", `${service}-<service>`);
      writeFileSync(to, text.replaceAll("__BASE__", base).replaceAll("__LAYER__", templateLayer));
    } else if (lstatSync(from).isSymbolicLink()) {
      // Recreated, not copied: cpSync fails on a link to nothing, e.g. before the Dev has made the root .env.
      symlinkSync(readlinkSync(from), to);
    } else {
      cpSync(from, to, { recursive: true });
    }
    added.push(relative(root, to));
  }
  return added;
}

/** Whether a path exists; unlike existsSync, also true for a symlink to nothing (e.g. .env before it is made). */
function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}
