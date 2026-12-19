/*
 * The committed links of a feature that imports another base (see "Imports" in docs/imports.md): each imported file or
 * folder is a symlink into the worktree of the imported base, and has its entry in "paths" of the import in
 * start.json, which is what the User CLI reads.
 *
 * Usage, in the order of ln -s <target> <link>:
 *   npm run dev:link <source>/base/<path> <destination>/<feature>[/<path>]
 *       link <path> of the feature to <path> of <other>/base, e.g. dev:link cloudflare/base/src solid/cloudflare/worker
 *       makes worker -> ../../cloudflare/base/src. Without a path on the feature's side, or with a folder there, the
 *       link goes in it under the name of what it imports, as with ln -s. Sets "<path>": "<path>" in "paths" of the
 *       import in start.json, and "from": "<other>/base" if the feature imports nothing yet. Commit the link and
 *       start.json on the feature. Run again to fix a link, or its entry, that says something else.
 *   npm run dev:link [<base>[/<feature>]]
 *       list the imported paths of the importing features (of that base, or that one feature), as committed, and
 *       where their links and "paths" differ, with the dev:link that fixes each.
 *
 * Either side may also be written <layer>:<path>, as the list shows it. To stop importing a path, remove its link
 * and its entry in "paths", and commit (git rm <path>). The worktrees involved are added if missing (from the local
 * branch, or pulled from origin).
 *
 * State-changing commands: see imports.ts and worktrees.ts.
 */
import { lstatSync } from "node:fs";
import { join, posix } from "node:path";
import { StartError } from "../../shared/errors.ts";
import { git } from "../../shared/git.ts";
import { LAYER_CONFIG, type ImportConfig } from "../../shared/layer-config.ts";
import { NAME } from "../../shared/name.ts";
import { heading, ICON, labelled, next, rows, style, title } from "../../shared/output.ts";
import { addImportLink, committedLinks, linkProblems, type LinkResult } from "../imports.ts";
import { readLayerConfig } from "../layers.ts";
import { repoRoot } from "../repo.ts";
import { devRun } from "../run.ts";
import { vscodeAnchor } from "../vscode.ts";
import { openWorktree, worktreeAction, type Worktree } from "../worktrees.ts";

const USAGE = "usage: npm run dev:link <source>/base/<path> <destination>/<feature>[/<path>] | [<base>[/<feature>]]";

export default function linkCommand(args: string[]): void {
  if (args.length > 2 || args.some((arg) => arg.startsWith("-"))) throw new StartError(USAGE);
  const root = repoRoot();
  if (args.length < 2) {
    console.log(listReport(root, args[0]).join("\n"));
    return;
  }

  const source = side(args[0]!);
  const target = side(args[1]!);
  if (source.path === "") {
    throw new StartError(`${args[0]}: give the path to import, e.g. ${source.layer}/src\n${USAGE}`);
  }
  if (target.layer.endsWith("/base")) throw new StartError(`only a feature can import; ${target.layer} is a base`);
  const branch = target.layer;
  const worktree = openWorktree(root, branch);
  // As ln -s: into the feature's root, or into a folder there, under the name of what it imports.
  const into = target.path === "" || isFolder(join(worktree.path, target.path));
  const to = into ? posix.join(target.path, posix.basename(source.path)) : target.path;
  const result = addImportLink(root, branch, worktree.path, source, to);
  console.log(linkReport(root, branch, worktree, result).join("\n"));
}

/** Whether path is a folder (not a link to one); false for anything else, or a path that cannot be. */
function isFolder(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false; // missing, or under a file (ENOTDIR): addImportLink() checks the path
  }
}

/** A side of a link: <base>/<layer>/<path> or <base>/<layer>:<path>; the path may be empty. */
function side(arg: string): { layer: string; path: string } {
  const colon = arg.indexOf(":");
  const [layer, path] =
    colon === -1
      ? [arg.split("/").slice(0, 2).join("/"), arg.split("/").slice(2).join("/")]
      : [arg.slice(0, colon), arg.slice(colon + 1)];
  const [base = "", name = ""] = layer.split("/");
  if (!NAME.test(base) || name === "" || !/^[a-z0-9+-]+$/.test(name)) {
    throw new StartError(`invalid "${arg}": give it as <base>/<layer>/<path>\n${USAGE}`);
  }
  return { layer, path: path.replace(/\/+$/, "") };
}

/**
 * What dev:link prints after making a link: the worktrees it added, the start.json change, the link as
 * <layer>:<path> at both ends, and what to do next.
 *
 *   🔗 Link demo/api · to demoapi/base
 *
 *      🔗 demo/api:server  →  demoapi/base:src  linked
 *
 *   👉 Commit the link on demo/api.
 *
 *      📂 Open in VS Code:
 *         vscode://…/.worktrees/demo/api
 */
function linkReport(root: string, branch: string, worktree: Worktree, result: LinkResult): string[] {
  const lines = ["", title(ICON.link, `Link ${branch}`, `to ${result.layer}`), ""];
  const dim = (cells: string[]) => cells.map((cell, i) => (i < 2 ? cell : style.dim(cell)));
  const before: string[][] = [];
  const added = (layer: string, wt: Worktree) => {
    if (wt.added === undefined) return;
    before.push(dim([wt.added === "origin" ? ICON.remote : ICON.ok, layer, worktreeAction(root, wt)]));
  };
  added(branch, worktree);
  added(result.layer, result.target);
  if (result.importSet) {
    before.push(dim([ICON.ok, `${branch}:${LAYER_CONFIG}`, `"import": { "from": "${result.layer}" } set`]));
  }
  if (result.pathSet) {
    const entry = `"paths": { "${result.link.to}": "${result.link.from}" }`;
    before.push(dim([ICON.ok, `${branch}:${LAYER_CONFIG}`, `${entry} set`]));
  }
  if (before.length > 0) lines.push(...rows(before), "");

  const { link } = result;
  const status = style.dim(link.changed ? "linked" : "as it was");
  lines.push(...rows([[ICON.link, `${branch}:${link.to}`, "→", `${result.layer}:${link.from}`, status]]), "");
  if (result.dangling) {
    lines.push(
      heading(ICON.warn, `${result.layer} has no ${link.from}: the link points to nothing`, undefined, "yellow"),
      "",
    );
  }

  if (result.toCommit.length > 0) {
    lines.push(next(`Commit ${result.toCommit.join(" and ")} on ${branch}.`));
  } else {
    lines.push(next("Nothing to change: the link is as committed."));
  }
  const open = labelled([[ICON.open, "Open in VS Code:", vscodeAnchor(worktree.path)]]);
  return [...lines, "", ...open, ""];
}

/**
 * What dev:link prints without a link to make: the imported paths of the importing features (all, a base's, or
 * one), as committed, and where the committed links and "paths" differ, with the dev:link that fixes each.
 *
 *   🔗 Links of demo
 *
 *      🔗 demo/api:server  →  demoapi/base:src
 *
 *   👉 To add a link, run:
 *      npm run dev:link <source>/base/<path> <destination>/<feature>[/<path>]
 */
function listReport(root: string, name: string | undefined): string[] {
  const [base, feature, ...rest] = name?.split("/") ?? [];
  if (name !== undefined && (!base || !NAME.test(base) || feature === "" || rest.length > 0)) {
    throw new StartError(`invalid name "${name}"\n${USAGE}`);
  }
  const pattern =
    name === undefined ? "refs/heads/" : feature === undefined ? `refs/heads/${base}/` : `refs/heads/${name}`;
  const branches = git(["for-each-ref", "--format=%(refname:short)", pattern], { cwd: root })
    .split("\n")
    .filter((branch) => branch.includes("/") && !branch.endsWith("/base"))
    .sort();

  const lines = ["", title(ICON.link, name === undefined ? "Links" : `Links of ${name}`), ""];
  const cells: string[][] = [];
  const wrong: string[][] = [];
  const fixes: string[][] = [];
  const problems: string[][] = [];
  for (const branch of branches) {
    let config: ImportConfig | undefined;
    try {
      config = readLayerConfig(root, branch).import;
    } catch (error) {
      if (!(error instanceof StartError)) throw error;
      problems.push([branch, `its ${LAYER_CONFIG} is not valid`]);
      continue;
    }
    if (config === undefined) continue;
    if (config.paths.length === 0 && config.json.size === 0) {
      problems.push([branch, `imports nothing from ${config.base}/base: no "paths", no "json"`]);
    }
    const found = linkProblems(branch, config, committedLinks(root, branch, config.base));
    for (const { from, to } of config.paths) {
      if (!found.some((problem) => problem.to === to)) {
        cells.push([ICON.link, `${branch}:${to}`, "→", `${config.base}/base:${from}`]);
      }
    }
    for (const { to, problem, fix } of found) {
      wrong.push([`${branch}:${to}`, style.dim(problem)]);
      fixes.push(fix);
    }
  }

  if (cells.length === 0 && wrong.length === 0 && problems.length === 0) {
    const where = name === undefined ? "No feature" : feature === undefined ? `No feature of ${base}` : name;
    lines.push(...rows([[ICON.skip, `${where} imports a base`]]), "");
  }
  if (cells.length > 0) lines.push(...rows(cells), "");
  if (problems.length > 0) {
    lines.push(heading(ICON.warn, "Imports of nothing", problems.length, "yellow"), "", ...rows(problems), "");
  }
  if (wrong.length > 0) {
    lines.push(heading(ICON.warn, "Links and paths differ", wrong.length, "yellow"), "", ...rows(wrong), "");
    lines.push(next(`To fix ${wrong.length === 1 ? "it" : "them"}, run, then commit:`, ...fixes), "");
  }
  lines.push(
    next("To add a link, run:", `${devRun("link").join(" ")} <source>/base/<path> <destination>/<feature>[/<path>]`),
  );
  return [...lines, ""];
}
