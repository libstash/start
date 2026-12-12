/*
 * Prints the vscode:// link to a layer's worktree, first making sure the worktree exists.
 *
 * Usage:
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
 * State-changing commands: see worktrees.ts.
 */
import { StartError } from "../../shared/errors.ts";
import { checkImports } from "../imports.ts";
import { parseLayerName } from "../layers.ts";
import { repoRoot } from "../repo.ts";
import { vscodeLink } from "../vscode.ts";
import { ensureWorktree } from "../worktrees.ts";

const USAGE = "usage: npm run dev:open <base> | <base>/<feature>";

export default function openCommand(args: string[]): void {
  const [name] = args;
  if (name === undefined || args.length !== 1 || name.startsWith("-")) throw new StartError(USAGE);
  const { branch } = parseLayerName(name, USAGE);

  const root = repoRoot();
  const worktree = ensureWorktree(root, branch);
  checkImports(root, branch, worktree);
  console.log(`Open ${branch} in VSCode (Ctrl+click): ${vscodeLink(worktree)}`);
}
