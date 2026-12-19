/*
 * The links of an importing feature (see "Imports" in docs/imports.md): its branch holds only its own side, e.g.
 * solid/cloudflare without the Worker's code, plus one committed symlink per imported file or folder, into the
 * worktree of the imported base next to its own, so the worktree runs as a full app:
 *
 *   .worktrees/solid/cloudflare/worker -> ../../cloudflare/base/src
 *
 * What is imported is listed in start.json, "import": { "from": "cloudflare/base", "paths": { "worker": "src" } },
 * which is all the User CLI reads (prepareLayer() in src/user/layer.ts); the links are for the Dev, and must say the
 * same. importLink() in src/shared/layer-config.ts says where a link must point. dev:link makes a link and its entry
 * together; dev:open, dev:new, dev:update, dev:check and the dev:link list compare them (linkProblems()).
 *
 * State-changing commands, as run by hand in .worktrees/<base>/<feature>:
 *
 *   ln -s ../../cloudflare/base/src worker                  # add "worker": "src" to "paths", then commit both
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { StartError } from "../shared/errors.ts";
import { git } from "../shared/git.ts";
import {
  importLink,
  importPath,
  LAYER_CONFIG,
  parseLayerConfig,
  withImportPaths,
  type ImportConfig,
  type ImportPath,
} from "../shared/layer-config.ts";
import { shellCommand } from "../shared/output.ts";
import { formatJson } from "./format-json.ts";
import { devRun } from "./run.ts";
import { logAdded, openWorktree, type Worktree } from "./worktrees.ts";

/** What dev:link did, for link.ts to print. */
export interface LinkResult {
  /** The imported base the link leads into, e.g. cloudflare/base. */
  layer: string;
  /** That base's worktree, the link's target. */
  target: Worktree;
  /** Whether "import" was just set in start.json. */
  importSet: boolean;
  /** Whether the link's entry in "paths" was just added or changed. */
  pathSet: boolean;
  /** The link: its path in the feature, the path it imports, where it points, and whether it was made just now. */
  link: { to: string; from: string; pointsTo: string; changed: boolean };
  /** Whether the base has nothing at `from`, so the link points to nothing. */
  dangling: boolean;
  /** What differs from what is committed, so the Dev commits it: the link, start.json, or both. */
  toCommit: string[];
}

/** A link of the feature into a worktree of the imported base: the import path it stands for, and where it leads. */
export interface Link extends ImportPath {
  /** The layer whose worktree it leads to: the imported base, or (wrongly) one of its features. */
  layer: string;
  target: string;
}

/** The import in the start.json of the worktree, so one not yet committed counts. */
function readImport(branch: string, worktree: string): ImportConfig | undefined {
  const file = join(worktree, LAYER_CONFIG);
  return parseLayerConfig(existsSync(file) ? readFileSync(file, "utf8") : undefined, branch).import;
}

/** The target of the symlink at path in the worktree; undefined if there is none (or something else is there). */
function linkAt(worktree: string, path: string): string | undefined {
  const stat = lstatSync(join(worktree, path), { throwIfNoEntry: false });
  return stat?.isSymbolicLink() ? readlinkSync(join(worktree, path)) : undefined;
}

/**
 * The links in the worktree, tracked or not, that lead into a worktree of `base` next to it
 * (.worktrees/<base>/<layer>/...), whatever their exact target. Ignored files (node_modules) are not looked at.
 */
function importLinks(worktree: string, base: string): Link[] {
  // As the branch name: the worktree's path under .worktrees, e.g. solid/cloudflare.
  const branch = relative(resolve(worktree, "..", ".."), worktree)
    .split(sep)
    .join("/");
  const paths = git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: worktree }).split("\0");
  const links: Link[] = [];
  for (const to of new Set(paths)) {
    const target = to === "" ? undefined : linkAt(worktree, to);
    const link = target === undefined ? undefined : linkInto(base, branch, to, target);
    if (link !== undefined) links.push(link);
  }
  return links;
}

/**
 * dev:link <base>/base/<from> <feature>[/<to>]: links `to` in the feature's worktree to `from` in the worktree of
 * <base>/base, which is added if missing. Sets "import": { "from": "<base>/base" } in its start.json if it imports
 * nothing yet. The Dev commits the link and start.json. Returns what it did.
 */
export function addImportLink(
  root: string,
  branch: string,
  worktree: string,
  source: { layer: string; path: string },
  to: string,
): LinkResult {
  const [base = "", layer = ""] = source.layer.split("/");
  if (layer !== "base") {
    throw new StartError(`${source.layer}: an import comes from a base; link ${base}/base/${source.path} instead`);
  }
  if (base === branch.split("/")[0]) throw new StartError(`${branch} cannot import its own base`);
  const where = `dev:link ${branch}`;
  const link: ImportPath = { from: importPath(source.path, where), to: importPath(to, where) };

  let config = readImport(branch, worktree);
  if (config !== undefined && config.base !== base) {
    throw new StartError(`${branch} imports ${config.base}/base already; a feature imports one base only`);
  }
  const file = join(worktree, link.to);
  if (linkAt(worktree, link.to) === undefined && lstatSync(file, { throwIfNoEntry: false }) !== undefined) {
    throw new StartError(`${branch} holds ${link.to} already; remove it first, as the import brings it`);
  }
  const others = config?.paths.filter(({ to: path }) => path !== link.to) ?? [];
  // Stops on two paths to one place, or a "json" file in "paths", before anything is changed.
  withImportPaths(config ?? { base, paths: [], json: new Map() }, [...others, link], branch);

  const target = openWorktree(root, `${base}/base`);
  const importSet = config === undefined;
  const pathSet = !config?.paths.some((entry) => entry.to === link.to && entry.from === link.from);
  if (importSet || pathSet) config = setImportPath(branch, worktree, base, link);
  const pointsTo = importLink(`${base}/base`, link);
  const changed = linkAt(worktree, link.to) !== pointsTo;
  if (changed) {
    if (lstatSync(file, { throwIfNoEntry: false }) !== undefined) rmSync(file);
    mkdirSync(dirname(file), { recursive: true });
    symlinkSync(pointsTo, file);
  }
  // A link hidden from git (git update-index --skip-worktree, as the old dev:link --with left it) is shown again.
  if (git(["ls-files", "-v", "--", link.to], { cwd: worktree }).startsWith("S ")) {
    git(["update-index", "--no-skip-worktree", "--", link.to], { cwd: worktree });
  }
  const dirty = (path: string) => git(["status", "--porcelain", "--", path], { cwd: worktree }) !== "";
  return {
    layer: `${base}/base`,
    target,
    importSet,
    pathSet,
    link: { to: link.to, from: link.from, pointsTo, changed },
    dangling: !existsSync(join(target.path, link.from)),
    toCommit: [...(dirty(link.to) ? ["the link"] : []), ...(dirty(LAYER_CONFIG) ? [LAYER_CONFIG] : [])],
  };
}

/**
 * Sets "<to>": "<from>" in "paths" of the import in the worktree's start.json (made if missing), and "from" if the
 * feature imports nothing yet; the rest is kept. The paths are written sorted.
 */
function setImportPath(branch: string, worktree: string, base: string, { from, to }: ImportPath): ImportConfig {
  const file = join(worktree, LAYER_CONFIG);
  const text = existsSync(file) ? readFileSync(file, "utf8") : "{}";
  const data = JSON.parse(text) as Record<string, unknown>;
  const { from: source = `${base}/base`, paths = {}, ...rest } = (data.import ?? {}) as Record<string, unknown>;
  const entries = Object.entries({ ...(paths as Record<string, unknown>), [to]: from });
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  data.import = { from: source, paths: Object.fromEntries(entries), ...rest };
  writeFileSync(file, `${formatJson(data, [text])}\n`);
  return readImport(branch, worktree)!;
}

/** Where a link leads, from the folder that holds the worktrees: <base>/<layer>/<path> for one into a worktree. */
function linkInto(base: string, branch: string, to: string, target: string): Link | undefined {
  const parts = posix.normalize(posix.join(branch, posix.dirname(to), target)).split("/");
  if (parts[0] !== base || parts.length < 3) return undefined;
  return { to, from: parts.slice(2).join("/"), layer: `${parts[0]}/${parts[1]}`, target };
}

/**
 * The links an importing feature has committed into the worktrees of the base it imports, read from the branch's
 * tree (mode 120000). Other links (within the layer) are left out.
 */
export function committedLinks(root: string, branch: string, base: string): Link[] {
  const links: Link[] = [];
  for (const line of git(["ls-tree", "-r", "-z", `refs/heads/${branch}`], { cwd: root }).split("\0")) {
    const [meta = "", to] = line.split("\t");
    const [mode, , blob] = meta.split(" ");
    if (mode !== "120000" || blob === undefined || to === undefined) continue;
    const link = linkInto(base, branch, to, git(["cat-file", "blob", blob], { cwd: root }));
    if (link !== undefined) links.push(link);
  }
  return links;
}

/** A difference between an import's "paths" and the links of the feature, with the dev:link that fixes it. */
export interface LinkProblem {
  /** The path in the feature. */
  to: string;
  /** What is wrong, e.g. "not linked as dev:link makes it". */
  problem: string;
  fix: string[];
}

/**
 * Where the links of an importing feature (into worktrees of the imported base) and its "paths" differ: a link not
 * as dev:link makes it, or to another path than "paths" says; a link at a path not in "paths"; a path without a
 * link. Each with the dev:link that makes link and entry agree. Sorted by path.
 */
export function linkProblems(branch: string, config: ImportConfig, links: Link[]): LinkProblem[] {
  const base = `${config.base}/base`;
  const problems: LinkProblem[] = [];
  for (const link of links) {
    const entry = config.paths.find(({ to }) => to === link.to);
    if (entry === undefined) {
      problems.push({
        to: link.to,
        problem: `linked, but not in "paths"`,
        fix: linkCommand(base, link.from, branch, link.to),
      });
    } else if (link.target !== importLink(base, entry)) {
      problems.push({
        to: link.to,
        problem: "not linked as dev:link makes it",
        fix: linkCommand(base, entry.from, branch, entry.to),
      });
    }
  }
  for (const entry of config.paths) {
    if (links.some(({ to }) => to === entry.to)) continue;
    problems.push({
      to: entry.to,
      problem: `in "paths", but not linked`,
      fix: linkCommand(base, entry.from, branch, entry.to),
    });
  }
  return problems.sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
}

/** The dev:link that links `to` of the feature to `from` of the base: npm run dev:link <base>/<from> <feature>/<to>. */
export function linkCommand(base: string, from: string, branch: string, to: string): string[] {
  return devRun("link", `${base}/${from}`, `${branch}/${to}`);
}

/** What inspectImports() found for a feature that imports a base. */
export interface ImportCheck {
  /** The imported base, e.g. cloudflare/base. */
  base: string;
  /** Its worktree, which the links lead into; undefined if it could not be added (see `error`). */
  worktree?: Worktree;
  /** Where the links in the worktree and "paths" in its start.json differ, each with the dev:link that fixes it. */
  wrong: LinkProblem[];
  /** Why the imported files cannot be linked: start.json unreadable, or the base's worktree not addable. */
  error?: string;
}

/**
 * For commands that open or change a worktree (dev:open, dev:new, dev:update): adds the worktree of the imported
 * base if it is missing, so the links lead somewhere, and finds where the links and "paths" differ. Undefined for a
 * layer that imports nothing. Never stops, never changes a link.
 */
export function inspectImports(root: string, branch: string, worktree: string): ImportCheck | undefined {
  let config: ImportConfig | undefined;
  try {
    config = readImport(branch, worktree);
  } catch (error) {
    if (!(error instanceof StartError)) throw error;
    return { base: "", wrong: [], error: error.message };
  }
  if (config === undefined) return undefined;
  const base = `${config.base}/base`;
  const check: ImportCheck = { base, wrong: linkProblems(branch, config, importLinks(worktree, config.base)) };
  try {
    check.worktree = openWorktree(root, base);
  } catch (error) {
    if (!(error instanceof StartError)) throw error;
    check.error = error.message;
  }
  return check;
}

/** inspectImports(), printed as lines of their own; for the commands not on output.ts yet. */
export function checkImports(root: string, branch: string, worktree: string): void {
  const check = inspectImports(root, branch, worktree);
  if (check === undefined) return;
  if (check.worktree !== undefined) logAdded(root, check.base, check.worktree);
  for (const { to, problem, fix } of check.wrong) {
    console.log(`Warning: ${to} of ${branch} ${problem}; run ${shellCommand(fix)}`);
  }
  if (check.error !== undefined) {
    console.log(`Warning: the imported files of ${branch} cannot be linked: ${check.error.replace(/\n/g, "; ")}`);
  }
}
