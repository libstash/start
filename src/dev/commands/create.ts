/*
 * Tries the User CLI (npm create @libstash/start) against this repo's local branches, before pushing.
 *
 * Usage, the same as npm create @libstash/start but without <dir> and --repo:
 *   npm run dev:create <base> -- [--with <feature>,<feature>,...] [<create options>]
 *
 * e.g. npm run dev:create kosio1 -- --with tailwindcss
 *
 * Runs src/create.ts with --repo set to this repo, into a new folder .test/<datetime> at the repo root.
 * As with npm create @libstash/start, flags must come after --, or npm keeps them for itself. Features may also be given as
 * plain words (npm run dev:create kosio1 tailwindcss), which needs no --.
 * Only committed changes are used: branches are read with git archive, not from the worktrees.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { StartError } from "../../shared/errors.ts";
import { DEV_CONTINUE_ENV } from "../../user/invocation.ts";
import { vscodeLink } from "../vscode.ts";
import { repoRoot } from "../repo.ts";

const USAGE = "usage: npm run dev:create <base> -- [--with <feature>,<feature>,...] [<create options>]";

export default function createCommand(args: string[]): void {
  // Same flags as npm create @libstash/start. Only --with is read here; the other options are passed through as given.
  const { tokens } = parseArgs({
    args,
    strict: false,
    allowPositionals: true,
    tokens: true,
    options: { with: { type: "string", multiple: true } },
  });
  const positionals: string[] = [];
  const features: string[] = [];
  const options: string[] = [];
  for (const token of tokens) {
    if (token.kind === "positional") positionals.push(token.value);
    else if (token.kind === "option" && token.name === "with") features.push(token.value ?? "");
    else if (token.kind === "option") options.push(token.rawName, ...(token.value === undefined ? [] : [token.value]));
  }
  // Without --, npm keeps --with for itself and passes only its value on, so extra words are features too.
  const [base, ...rest] = positionals;
  features.push(...rest);
  if (base === undefined) throw new StartError(USAGE);
  if (features.some((f) => f === "")) throw new StartError(`--with needs a value\n\n${USAGE}`);

  const root = repoRoot();
  const dir = join(projectsDir(root), newProjectName());
  const withArgs = features.length > 0 ? ["--with", features.join(",")] : [];
  const shown = relative(process.cwd(), dir);

  // A layer that stops with conflicts prints how to go on: with dev:continue, not npx @libstash/start continue.
  const result = spawnSync(
    process.execPath,
    [join(root, "src", "create.ts"), base, dir, "--repo", root, ...withArgs, ...options],
    { stdio: "inherit", env: { ...process.env, [DEV_CONTINUE_ENV]: `npm run dev:continue ${shown}` } },
  );
  if (result.error) throw new StartError(`cannot run create: ${result.error.message}`);
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    // A layer that stopped with conflicts leaves the project there to fix; any other failure leaves no folder.
    if (existsSync(dir)) console.log(`Open in VSCode (Ctrl+click): ${vscodeLink(dir)}`);
    return;
  }
  console.log(`\nCreated in ${shown}`);
  console.log(`Open in VSCode (Ctrl+click): ${vscodeLink(dir)}`);
}

/** Local date and time, safe as a folder name and sorted by age, e.g. 2026-11-10_14-30-05. */
/** The folder of the dev:create projects, at the repo root; dev:continue looks for them there. */
export function projectsDir(root: string): string {
  return join(root, ".test");
}

/** A new project's folder name: the local date and time, e.g. 2026-11-16_03-57-55. Must match PROJECT_NAME. */
export function newProjectName(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

/** The names newProjectName() makes, so dev:continue tells the projects apart from other folders in .test. */
export const PROJECT_NAME = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/;
