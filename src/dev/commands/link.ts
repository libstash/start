/*
 * The committed links of a feature that imports another base (see "Imports" in docs/imports.md): each imported file or
 * folder is a symlink into the worktree of the imported base, and the links are the list of what is imported.
 *
 * Usage:
 *   npm run dev:link <base>/<feature> <other>/base/<path> [<to>]
 *       link <to> (default: <path>) to <path> of <other>/base, e.g. dev:link solid/worker cloudflare/base/src worker
 *       makes worker -> ../../cloudflare/base/src; sets "import": { "from": "<other>/base" } in start.json if the
 *       feature imports nothing yet. Commit the link (and start.json) on the feature.
 *   npm run dev:link <base>/<feature>
 *       point every link at <other>/base again, as committed (fixes one that leads there in another way).
 *   npm run dev:link <base>/<feature> -- --with <other>/<feature>
 *       point them at a feature of the imported base instead, hidden from git; undo with the form above.
 *
 * To stop importing a path, remove its link and commit (git rm <to>).
 *
 * The worktrees involved are added if missing (from the local branch, or pulled from origin).
 *
 * State-changing commands: see imports.ts and worktrees.ts.
 */
import { StartError } from "../../shared/errors.ts";
import { addImportLink, relinkImports } from "../imports.ts";
import { parseLayerName } from "../layers.ts";
import { repoRoot } from "../repo.ts";
import { ensureWorktree } from "../worktrees.ts";

const USAGE =
  "usage: npm run dev:link <base>/<feature> [<other>/base/<path> [<to>]] | <base>/<feature> -- --with <other>/<feature>";

export default function linkCommand(args: string[]): void {
  // --with <layer>, or --with=<layer>; without --, npm passes it on only as npm_config_with.
  let source = process.env.npm_config_with || undefined;
  const names: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--with") source = args[++i] ?? "";
    else if (arg.startsWith("--with=")) source = arg.slice("--with=".length);
    else names.push(arg);
  }
  const [name, path, to, ...rest] = names;
  if (name === undefined || rest.length > 0 || names.some((n) => n.startsWith("-")) || source === "") {
    throw new StartError(USAGE);
  }
  if (source !== undefined && path !== undefined) throw new StartError(`--with takes no path\n${USAGE}`);
  const { branch, feature } = parseLayerName(name, USAGE);
  if (feature === "base") throw new StartError(`only a feature can import; ${branch} is a base\n${USAGE}`);
  if (source !== undefined) parseLayerName(source, USAGE);

  const root = repoRoot();
  const worktree = ensureWorktree(root, branch);
  if (path !== undefined) addImportLink(root, branch, worktree, path, to);
  else relinkImports(root, branch, worktree, source);
}
