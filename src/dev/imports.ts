/*
 * The links of an importing feature (see "Imports" in docs/imports.md): its branch holds only its own side, e.g.
 * solid/worker without the Worker's code, plus one committed symlink per imported file or folder, into the worktree
 * of the imported base next to its own, so the worktree runs as a full app:
 *
 *   .worktrees/solid/worker/worker -> ../../cloudflare/base/src
 *
 * The links are the list of what is imported; start.json's "import" only names the base ("from") and the keys of
 * JSON files ("json"). The User CLI turns each link into the imported files (prepareLayer() in src/user/layer.ts);
 * importLink() in src/shared/layer-config.ts says where a link must point. dev:link makes them; dev:check checks
 * them.
 *
 * State-changing commands, as run by hand in .worktrees/<base>/<feature>:
 *
 *   ln -s ../../cloudflare/base/src worker                  # then commit it, with start.json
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
  readImportLink,
  withImportPaths,
  type ImportConfig,
  type ImportPath,
} from "../shared/layer-config.ts";
import { shellCommand } from "../shared/output.ts";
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
  /** The link: its path in the feature, the path it imports, where it points, and whether it was made just now. */
  link: { to: string; from: string; pointsTo: string; changed: boolean };
  /** Whether the base has nothing at `from`, so the link points to nothing. */
  dangling: boolean;
  /** Whether the link (or start.json) differs from what is committed, so the Dev commits it. */
  toCommit: boolean;
}

/** A link of the worktree into a worktree of the imported base: the import path it stands for, and where it leads. */
interface Link extends ImportPath {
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
  const worktrees = resolve(worktree, "..", "..");
  const paths = git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: worktree }).split("\0");
  const links: Link[] = [];
  for (const to of new Set(paths)) {
    const target = to === "" ? undefined : linkAt(worktree, to);
    if (target === undefined) continue;
    const parts = relative(worktrees, resolve(worktree, dirname(to), target)).split(sep);
    if (parts[0] !== base || parts.length < 3) continue;
    links.push({ to, from: parts.slice(2).join("/"), layer: `${parts[0]}/${parts[1]}`, target });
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
  const others = config === undefined ? [] : importLinks(worktree, base).filter(({ to: path }) => path !== link.to);

  const target = openWorktree(root, `${base}/base`);
  const importSet = config === undefined;
  if (config === undefined) config = addImport(branch, worktree, base);
  withImportPaths(config, [...others, link], branch); // stops on two links to one place, or a "json" file linked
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
  return {
    layer: `${base}/base`,
    target,
    importSet,
    link: { to: link.to, from: link.from, pointsTo, changed },
    dangling: !existsSync(join(target.path, link.from)),
    toCommit: git(["status", "--porcelain", "--", link.to, LAYER_CONFIG], { cwd: worktree }) !== "",
  };
}

/** Adds "import": { "from": "<base>/base" } to the worktree's start.json (made if missing), keeping the rest. */
function addImport(branch: string, worktree: string, base: string): ImportConfig {
  const file = join(worktree, LAYER_CONFIG);
  const data = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : {};
  data.import = { from: `${base}/base` };
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  return readImport(branch, worktree)!;
}

/** A link committed on a branch, as dev:link lists it. */
export interface CommittedLink {
  /** Its path in the feature. */
  to: string;
  /** What it imports from the base, when it is as dev:link makes it. */
  from?: string;
  /** Its target as committed. */
  target: string;
  /** For a link not as dev:link makes it: the dev:link that makes it so, when its target shows what it imports. */
  fix?: string[];
}

/**
 * The links an importing feature has committed into the worktrees of the base it imports, read from the branch as
 * the User CLI reads them (mode 120000 in its tree). Other links (within the layer) are left out.
 */
export function committedLinks(root: string, branch: string, base: string): CommittedLink[] {
  const links: CommittedLink[] = [];
  for (const line of git(["ls-tree", "-r", "-z", `refs/heads/${branch}`], { cwd: root }).split("\0")) {
    const [meta = "", to] = line.split("\t");
    const [mode, , blob] = meta.split(" ");
    if (mode !== "120000" || blob === undefined || to === undefined) continue;
    const target = git(["cat-file", "blob", blob], { cwd: root });
    // Where it leads, from .worktrees: <base>/<layer>/<path> for a link into a worktree of the base.
    const parts = posix.normalize(posix.join(branch, posix.dirname(to), target)).split("/");
    if (parts[0] !== base || parts.length < 3) continue;
    const from = parts.slice(2).join("/");
    let entry: ImportPath | undefined;
    try {
      entry = readImportLink(base, to, target, branch);
    } catch (error) {
      if (!(error instanceof StartError)) throw error;
    }
    links.push(
      entry !== undefined
        ? { to, from: entry.from, target }
        : { to, target, fix: linkCommand(`${base}/base`, from, branch, to) },
    );
  }
  return links;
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
  /** Links that lead into the base in another way than dev:link makes them, each with the dev:link that fixes it. */
  wrong: { to: string; fix: string[] }[];
  /** Why the imported files cannot be linked: start.json unreadable, or the base's worktree not addable. */
  error?: string;
}

/**
 * For commands that open or change a worktree (dev:open, dev:new, dev:update): adds the worktree of the imported
 * base if it is missing, so the links lead somewhere, and finds the links that lead there in another way than
 * dev:link makes them. Undefined for a layer that imports nothing. Never stops, never changes a link.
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
  const check: ImportCheck = { base, wrong: [] };
  check.wrong = importLinks(worktree, config.base)
    .filter((link) => link.target !== importLink(base, link))
    .map(({ to, from }) => ({ to, fix: linkCommand(base, from, branch, to) }));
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
  for (const { to, fix } of check.wrong) {
    console.log(`Warning: ${to} of ${branch} not linked as dev:link makes it; run ${shellCommand(fix)}`);
  }
  if (check.error !== undefined) {
    console.log(`Warning: the imported files of ${branch} cannot be linked: ${check.error.replace(/\n/g, "; ")}`);
  }
}
