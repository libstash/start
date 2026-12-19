/*
 * Goes on with a dev:create project that stopped at a layer with conflicts: npx @libstash/start continue, run in
 * that project's folder against this repo's local branches.
 *
 * Usage:
 *   npm run dev:continue [<dir>] [-- --abort] [<continue options>]
 *
 * e.g. npm run dev:continue .test/2026-11-16_03-57-55
 *
 * <dir> is the project's folder, as dev:create printed it: a path, or only its name in .test (2026-11-16_03-57-55).
 * Without it, the newest project in .test that has a layer waiting is used.
 * Runs src/start.ts continue with --repo set to this repo, as dev:create runs src/start.ts create. Only committed
 * changes are used. --abort may also be given without --: npm then keeps it, and passes it on as npm_config_abort.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { StartError } from "../../shared/errors.ts";
import { DEV_CONTINUE_ENV, DEV_OPEN_ENV } from "../../user/invocation.ts";
import { MANIFEST } from "../../user/manifest.ts";
import { PENDING_DIR } from "../../user/pending.ts";
import { repoRoot } from "../repo.ts";
import { vscodeAnchor } from "../vscode.ts";
import { PROJECT_NAME, projectsDir } from "./create.ts";

const USAGE = "usage: npm run dev:continue [<dir>] [-- --abort] [<continue options>]";

/** Folder names dev:create gives its projects, e.g. 2026-11-16_03-57-55. */

export default function continueCommand(args: string[]): void {
  // Options are passed through as given; --mode is declared so its value is not taken for the folder.
  const { tokens } = parseArgs({
    args,
    strict: false,
    allowPositionals: true,
    tokens: true,
    options: { mode: { type: "string" } },
  });
  const positionals: string[] = [];
  const options: string[] = [];
  for (const token of tokens) {
    if (token.kind === "positional") positionals.push(token.value);
    else if (token.kind === "option") options.push(token.rawName, ...(token.value === undefined ? [] : [token.value]));
  }
  if (positionals.length > 1 || options.includes("--repo")) throw new StartError(USAGE);
  if (process.env.npm_config_abort === "true" && !options.includes("--abort")) options.push("--abort");

  const root = repoRoot();
  const dir = positionals[0] === undefined ? latestPending(root) : projectDir(root, positionals[0]);
  const shown = relative(process.cwd(), dir) || ".";

  const result = spawnSync(process.execPath, [join(root, "src", "start.ts"), "continue", "--repo", root, ...options], {
    cwd: dir,
    stdio: "inherit",
    // continue prints the link last, also when a layer stops again.
    env: { ...process.env, [DEV_CONTINUE_ENV]: `npm run dev:continue ${shown}`, [DEV_OPEN_ENV]: vscodeAnchor(dir) },
  });
  if (result.error) throw new StartError(`cannot run continue: ${result.error.message}`);
  if (result.status !== 0) process.exitCode = result.status ?? 1;
}

/** The project's folder: a path from here, or a name in .test. */
function projectDir(root: string, given: string): string {
  const candidates = isAbsolute(given) ? [given] : [resolve(given), join(projectsDir(root), given)];
  const dir = candidates.find((c) => existsSync(join(c, MANIFEST)));
  if (dir === undefined) throw new StartError(`no project with a ${MANIFEST} at ${given}\n${USAGE}`);
  return dir;
}

/** The newest dev:create project with a layer waiting (pending, or a run that broke off). */
function latestPending(root: string): string {
  const test = projectsDir(root);
  const names = existsSync(test) ? readdirSync(test).filter((n) => PROJECT_NAME.test(n)) : [];
  for (const name of names.sort().reverse()) {
    const dir = join(test, name);
    if (!statSync(dir).isDirectory() || !existsSync(join(dir, MANIFEST))) continue;
    if (existsSync(join(dir, PENDING_DIR)) || /"pending"\s*:/.test(readText(join(dir, MANIFEST)))) return dir;
  }
  throw new StartError(`no project in .test is waiting to continue; give its folder\n${USAGE}`);
}

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}
