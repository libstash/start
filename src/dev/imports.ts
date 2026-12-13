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
 * dev:link --with <other>/<feature> points the links at that feature's worktree instead, to work on the two
 * together, and hides the change from git with --skip-worktree, so it is never committed; dev:link without --with
 * puts them back. dev:update refuses to merge while they point elsewhere.
 *
 * State-changing commands, as run by hand in .worktrees/<base>/<feature>:
 *
 *   ln -s ../../cloudflare/base/src worker                  # then commit it, with start.json
 *   ln -sfn ../../cloudflare/hono/src worker && git update-index --skip-worktree worker      # --with
 *   ln -sfn ../../cloudflare/base/src worker && git update-index --no-skip-worktree worker   # and back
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
import { dirname, join, relative, resolve, sep } from "node:path";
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
import { NAME } from "../shared/name.ts";
import { ensureWorktree } from "./worktrees.ts";

/** A link of the worktree into a worktree of the imported base: the import path it stands for, and where it leads. */
interface Link extends ImportPath {
  /** The layer whose worktree it leads to: the imported base, or one of its features after --with. */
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

/** The paths git is told to ignore changes to in the worktree (dev:link --with). */
export function linkedElsewhere(worktree: string): string[] {
  return git(["ls-files", "-v", "-z"], { cwd: worktree })
    .split("\0")
    .filter((line) => line.startsWith("S "))
    .map((line) => line.slice(2));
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
 * dev:link <feature> <base>/base/<path> [<to>]: links `to` (default: the same path) in the feature's worktree to
 * <path> in the worktree of <base>/base, which is added if missing. Sets "import": { "from": "<base>/base" } in its
 * start.json if it imports nothing yet. The Dev commits the link and start.json.
 */
export function addImportLink(root: string, branch: string, worktree: string, source: string, to?: string): void {
  const [base = "", layer = "", ...rest] = source.split("/");
  if (!NAME.test(base) || rest.length === 0) {
    throw new StartError(
      `"${source}": give the path in the imported base as <base>/base/<path>, e.g. cloudflare/base/src`,
    );
  }
  if (layer !== "base") {
    throw new StartError(
      `"${source}": an import comes from a base, ${base}/base; to work on a feature of it, ` +
        `run npm run dev:link ${branch} -- --with ${base}/${layer}`,
    );
  }
  if (base === branch.split("/")[0]) throw new StartError(`${branch} cannot import its own base`);
  const where = `dev:link ${branch}`;
  const link: ImportPath = { from: importPath(rest.join("/"), where), to: importPath(to ?? rest.join("/"), where) };

  let config = readImport(branch, worktree);
  if (config !== undefined && config.base !== base) {
    throw new StartError(`${branch} imports ${config.base}/base already; a feature imports one base only`);
  }
  if (linkedElsewhere(worktree).length > 0) {
    throw new StartError(`the links of ${branch} point elsewhere (--with); run npm run dev:link ${branch} first`);
  }
  const file = join(worktree, link.to);
  if (linkAt(worktree, link.to) === undefined && lstatSync(file, { throwIfNoEntry: false }) !== undefined) {
    throw new StartError(`${branch} holds ${link.to} already; remove it first, as the import brings it`);
  }
  const others = config === undefined ? [] : importLinks(worktree, base).filter(({ to: path }) => path !== link.to);

  const target = ensureWorktree(root, `${base}/base`);
  if (config === undefined) {
    config = addImport(branch, worktree, base);
    console.log(`Set "import": { "from": "${base}/base" } in ${LAYER_CONFIG}`);
  }
  withImportPaths(config, [...others, link], branch); // stops on two links to one place, or a "json" file linked
  if (!existsSync(join(target, link.from))) {
    console.log(`Warning: ${base}/base has no ${link.from}; the link ${link.to} points to nothing`);
  }
  if (lstatSync(file, { throwIfNoEntry: false }) !== undefined) rmSync(file);
  mkdirSync(dirname(file), { recursive: true });
  const pointsTo = importLink(`${base}/base`, link);
  symlinkSync(pointsTo, file);
  console.log(`Linked ${link.to} -> ${pointsTo}`);
  console.log(`Commit it on ${branch}`);
}

/** Adds "import": { "from": "<base>/base" } to the worktree's start.json (made if missing), keeping the rest. */
function addImport(branch: string, worktree: string, base: string): ImportConfig {
  const file = join(worktree, LAYER_CONFIG);
  const data = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : {};
  data.import = { from: `${base}/base` };
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  return readImport(branch, worktree)!;
}

/**
 * dev:link <feature> [--with <other>/<feature>]: points every link of the feature's import at the worktree of the
 * imported base, as committed, or with `source` (e.g. cloudflare/hono) at that feature's, hidden from git. Fixes a
 * link that leads there in another way. The worktree it points to is added if missing.
 */
export function relinkImports(root: string, branch: string, worktree: string, source?: string): void {
  const config = readImport(branch, worktree);
  if (config === undefined) {
    throw new StartError(
      `${branch} imports no base; add a link with npm run dev:link ${branch} <base>/base/<path> [<path>]`,
    );
  }
  const base = `${config.base}/base`;
  const layer = source ?? base;
  if (layer.split("/")[0] !== config.base || layer.split("/").length !== 2) {
    throw new StartError(`${branch} imports ${base}; --with takes a feature of ${config.base}, not ${layer}`);
  }
  const links = importLinks(worktree, config.base);
  if (links.length === 0) {
    console.log(`${branch} has no links into ${config.base}; add one with npm run dev:link ${branch} ${base}/<path>`);
    return;
  }
  const hidden = new Set(linkedElsewhere(worktree));
  if (source !== undefined) {
    // Only links as committed can be hidden from git: a new or changed one would be committed pointing elsewhere.
    const loose = links.filter((link) => {
      const expected = importLink(base, link);
      return !hidden.has(link.to) && (indexedLink(worktree, link.to) !== expected || link.target !== expected);
    });
    if (loose.length > 0) {
      throw new StartError(
        `--with needs the links of ${branch} committed as they are (${loose.map(({ to }) => to).join(", ")}): ` +
          `run npm run dev:link ${branch}, commit them, then try again`,
      );
    }
  }

  const target = ensureWorktree(root, layer);
  let changed = 0;
  for (const link of links) {
    const pointsTo = importLink(layer, link);
    if (!existsSync(join(target, link.from))) {
      console.log(`Warning: ${layer} has no ${link.from}; the link ${link.to} points to nothing`);
    }
    if (link.target !== pointsTo) {
      rmSync(join(worktree, link.to));
      symlinkSync(pointsTo, join(worktree, link.to));
      console.log(`Linked ${link.to} -> ${pointsTo}`);
      changed++;
    }
    if (source !== undefined && !hidden.has(link.to)) {
      git(["update-index", "--skip-worktree", "--", link.to], { cwd: worktree });
    } else if (source === undefined && hidden.has(link.to)) {
      git(["update-index", "--no-skip-worktree", "--", link.to], { cwd: worktree });
    }
  }
  if (changed === 0) console.log(`The links of ${branch} already point to ${layer}`);
  if (source !== undefined) {
    console.log(`Hidden from git; run npm run dev:link ${branch} to point them to ${base} again`);
  } else if (git(["status", "--porcelain", "--", ...links.map(({ to }) => to)], { cwd: worktree }) !== "") {
    console.log(`Commit the links on ${branch}`);
  }
}

/** The target of the link at path as the index has it; undefined if the index holds no link there. */
function indexedLink(worktree: string, path: string): string | undefined {
  const [mode, blob] = git(["ls-files", "-s", "--", path], { cwd: worktree }).split(/\s+/);
  if (mode !== "120000" || blob === undefined) return undefined;
  return git(["cat-file", "blob", blob], { cwd: worktree });
}

/**
 * For commands that open or change a worktree (dev:open, dev:new, dev:update): adds the worktree of the imported
 * base if it is missing, so the links lead somewhere, and warns about links that lead there in another way than
 * dev:link makes them. Only warns, never stops.
 */
export function checkImports(root: string, branch: string, worktree: string): void {
  try {
    const config = readImport(branch, worktree);
    if (config === undefined) return;
    const base = `${config.base}/base`;
    ensureWorktree(root, base);
    const hidden = linkedElsewhere(worktree);
    if (hidden.length > 0) console.log(`Note: ${hidden.join(", ")} point elsewhere (dev:link --with)`);
    const wrong = importLinks(worktree, config.base).filter(
      (link) => !hidden.includes(link.to) && link.target !== importLink(base, link),
    );
    if (wrong.length > 0) {
      console.log(
        `Warning: ${wrong.map(({ to }) => to).join(", ")} of ${branch} not linked as dev:link makes them; ` +
          `run npm run dev:link ${branch}`,
      );
    }
  } catch (error) {
    if (!(error instanceof StartError)) throw error;
    console.log(`Warning: the imported files of ${branch} cannot be linked: ${error.message}`);
  }
}
