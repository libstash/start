/*
 * Without a name: makes sure every layer branch has a worktree, and lists them. With one: prints the vscode:// link
 * to that layer's worktree, first making sure it exists.
 *
 * Usage:
 *   npm run dev:open                    the worktree of every layer branch, local or on origin
 *   npm run dev:open <base>             the worktree of <base>/base
 *   npm run dev:open <base>/<feature>   the worktree of <base>/<feature>
 *
 * Steps:
 *   1. The branch already has a worktree: print its link.
 *   2. The branch exists locally: add its worktree at .worktrees/<base>/<feature>.
 *   3. Otherwise, if the repo has an origin remote: fetch the branch from it and add a worktree
 *      with a local branch that tracks origin/<base>/<feature>.
 *   4. Otherwise fail.
 *   5. A feature that imports another base (see "Imports" in docs/imports.md) also gets the worktree of that base, which
 *      its links lead to, added as in 2 and 3 if missing; links that do not match the import are reported (fix
 *      them with dev:link).
 *
 * Without a name: fetches origin (if the repo has it; a failed fetch only warns, and the branches as last fetched are used),
 * then does 1 to 3 for every branch named <base>/<layer>, local or on origin, in name order. A branch that fails
 * is reported and the others go on; the command then exits with 1. No vscode:// links and no import checks: run
 * dev:open <base>[/<feature>] for one layer's.
 *
 * State-changing commands: see worktrees.ts, and without a name:
 *   git fetch --quiet --prune origin
 */
import { StartError } from "../../shared/errors.ts";
import { git, tryGit } from "../../shared/git.ts";
import { columnWidths, heading, ICON, indent, next, plural, row, rows, style, title } from "../../shared/output.ts";
import { inspectImports, type ImportCheck } from "../imports.ts";
import { branchIcon, parseLayerName } from "../layers.ts";
import { hasRemote, REMOTE, repoRoot } from "../repo.ts";
import { devRun } from "../run.ts";
import { folderLink, vscodeAnchor } from "../vscode.ts";
import { openWorktree, worktreeAction, type Worktree } from "../worktrees.ts";

const USAGE = "usage: npm run dev:open [<base>[/<feature>]]";

export default function openCommand(args: string[]): void {
  const [name] = args;
  if (args.length > 1 || name?.startsWith("-")) throw new StartError(USAGE);
  if (name === undefined) {
    if (openAll(repoRoot())) process.exitCode = 1;
    return;
  }
  const { branch } = parseLayerName(name, USAGE);

  const root = repoRoot();
  const worktree = openWorktree(root, branch);
  const imports = inspectImports(root, branch, worktree.path);
  console.log(openReport(root, branch, worktree, imports).join("\n"));
}

/** worktreeAction(), with the path a link that opens the worktree in a new VS Code window (Ctrl+click). */
function action(root: string, worktree: Worktree): string {
  return worktreeAction(root, worktree, (where) => folderLink(worktree.path, where));
}

/**
 * What dev:open prints: the title, a row per worktree (the layer's, and the imported base's), the links that are
 * not as committed, and the vscode:// link.
 *
 *   📂 Open solid/cloudflare · imports cloudflare/base
 *
 *      ✅ solid/cloudflare  .worktrees/solid/cloudflare
 *      ⬇️ cloudflare/base   pulled from origin into .worktrees/cloudflare/base
 *
 *   👉 Ctrl+click to open it in VS Code:
 *      vscode://file/.../.worktrees/solid/cloudflare?windowId=_blank
 */
export function openReport(root: string, branch: string, worktree: Worktree, imports?: ImportCheck): string[] {
  const detail = imports?.base ? `imports ${imports.base}` : undefined;
  const lines = ["", title(ICON.open, `Open ${branch}`, detail), ""];

  const cell = (wt: Worktree) => (wt.added === "origin" ? ICON.remote : ICON.ok);
  const cells = [[cell(worktree), branch, action(root, worktree)]];
  if (imports?.worktree !== undefined) {
    cells.push([cell(imports.worktree), imports.base, action(root, imports.worktree)]);
  }
  lines.push(...rows(cells), "", ...importFindings(branch, imports));
  lines.push(next("Ctrl+click to open it in VS Code:"), ...indent([vscodeAnchor(worktree.path)]));
  return [...lines, ""];
}

/**
 * What inspectImports() found wrong with a layer's import, as groups with the command that fixes them, each followed
 * by an empty line; none when all is well. For dev:open and dev:new.
 */
export function importFindings(branch: string, imports: ImportCheck | undefined): string[] {
  const lines: string[] = [];
  if (imports !== undefined) {
    const links = imports.wrong.map(({ to }) => [`${branch}:${to}`, "not linked as dev:link makes it"]);
    if (links.length > 0) {
      lines.push(heading(ICON.warn, "Links", links.length, "yellow"), "", ...rows(links), "");
      const them = links.length === 1 ? "it" : "them";
      lines.push(next(`To fix ${them}, run, then commit:`, ...imports.wrong.map(({ fix }) => fix)), "");
    }
    if (imports.error !== undefined) {
      const [first = "", ...rest] = imports.error.split("\n");
      lines.push(heading(ICON.warn, "The imported files cannot be linked", undefined, "yellow"), "");
      lines.push(...indent([first, ...rest.map((line) => style.dim(line))]), "");
    }
  }
  return lines;
}

/** A layer branch: <base>/<layer>, one slash, as parseLayerName() takes it. */
const LAYER_BRANCH = /^[^/]+\/[^/]+$/;

/** The layer branches, local and on origin (as last fetched), without duplicates, in name order. */
function layerBranches(root: string): string[] {
  const refs = (pattern: string, strip: number) =>
    git(["for-each-ref", `--format=%(refname:lstrip=${strip})`, pattern], { cwd: root })
      .split("\n")
      .filter((branch) => LAYER_BRANCH.test(branch));
  return [...new Set([...refs("refs/heads/", 2), ...refs(`refs/remotes/${REMOTE}/`, 3)])].sort();
}

/**
 * dev:open without a name: the worktree of every layer branch, as dev:open adds one. Prints a row per layer as it is done,
 * then the ones not opened, with why. Returns whether any was not opened.
 *
 *   📂 Open all · 3 layers
 *
 *      🏠 solid/base         .worktrees/solid/base
 *      🧩 solid/pwa          added in .worktrees/solid/pwa
 *      ⬇️ solid/tailwindcss  pulled from origin into .worktrees/solid/tailwindcss
 *
 * Each row has the layer's icon as create lists it (branchIcon()), or ⬇️ when it was just pulled from origin.
 *
 *   👉 For the vscode:// link of one, run:
 *      npm run dev:open <base>[/<feature>]
 */
export function openAll(root: string): boolean {
  const notes: string[] = [];
  if (hasRemote(root)) {
    const fetched = tryGit(["fetch", "--quiet", "--prune", REMOTE], { cwd: root });
    if (!fetched.ok) {
      const first = fetched.stderr.trim().split("\n")[0] ?? "";
      notes.push(heading(ICON.warn, `Cannot fetch from ${REMOTE}; its branches as last fetched`, undefined, "yellow"));
      notes.push(...indent([style.dim(first)]), "");
    }
  }
  const branches = layerBranches(root);
  console.log(["", title(ICON.open, "Open all", plural(branches.length, "layer")), "", ...notes].join("\n"));

  // One row per layer, printed as it is done; the name column fits every name.
  const widths = columnWidths(branches.map((branch) => [ICON.ok, branch, ""]));
  const failures: string[][] = [];
  for (const branch of branches) {
    try {
      const worktree = openWorktree(root, branch);
      const icon = worktree.added === "origin" ? ICON.remote : branchIcon(root, branch);
      console.log(row([icon, branch, action(root, worktree)], widths));
    } catch (error) {
      if (!(error instanceof StartError)) throw error;
      const [first = "", ...rest] = error.message.split("\n");
      console.log(row([ICON.fail, branch, style.red(first)], widths));
      failures.push([branchIcon(root, branch), branch, [first, ...rest].join("; ")]);
    }
  }

  const lines = branches.length > 0 ? [""] : [];
  if (failures.length > 0) {
    lines.push(heading(ICON.fail, "Not opened", failures.length, "red"), "", ...rows(failures), "");
  }
  if (branches.length === 0) lines.push(next("No layer branches yet. Make one with:", "npm run dev:new <base>"));
  else lines.push(next("For the vscode:// link of one, run:", "npm run dev:open <base>[/<feature>]"));
  console.log([...lines, ""].join("\n"));
  return failures.length > 0;
}
