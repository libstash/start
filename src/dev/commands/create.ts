/*
 * Tries the User CLI (npm create @libstash/start) against this repo's local branches, before pushing.
 *
 * Usage, the same as npm create @libstash/start but without <dir> and --repo:
 *   npm run dev:create <base> -- [--with <feature>,<feature>,...] [<create options>]
 *
 * e.g. npm run dev:create kosio1 -- --with tailwindcss
 *
 * Runs src/start.ts create (npx @libstash/start create, which exits with 1 on a stop with conflicts, unlike
 * npm create) with --repo set to this repo, into a new folder .test/<datetime> at the repo root. Layer branches the
 * run needs that are only on origin (e.g. after dev:clear) are pulled first, as local branches tracking origin,
 * without a worktree.
 * As with npm create @libstash/start, flags must come after --, or npm keeps them for itself. Features may also be given as
 * plain words (npm run dev:create kosio1 tailwindcss), which needs no --.
 * Only committed changes are used: branches are read with git archive, not from the worktrees.
 */
import { spawnSync } from "node:child_process";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { joinedFeatures } from "../../shared/combination.ts";
import { StartError } from "../../shared/errors.ts";
import { git } from "../../shared/git.ts";
import { NAME } from "../../shared/name.ts";
import { heading, ICON, shellCommand } from "../../shared/output.ts";
import { DEV_CONTINUE_ENV, DEV_OPEN_ENV } from "../../user/invocation.ts";
import { readLayerConfig } from "../layers.ts";
import { localOrRemote, pullBranches, REMOTE, repoRoot } from "../repo.ts";
import { devRun } from "../run.ts";
import { vscodeAnchor } from "../vscode.ts";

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
  const pulled = pullBranches(root, neededBranches(root, base, features));
  if (pulled.length > 0) {
    console.log(["", heading(ICON.remote, `Pulled from ${REMOTE}: ${pulled.join(", ")}`)].join("\n"));
  }
  const dir = join(projectsDir(root), newProjectName());
  const withArgs = features.length > 0 ? ["--with", features.join(",")] : [];
  const shown = relative(process.cwd(), dir);

  // A layer that stops with conflicts prints how to go on: with dev:continue, not npx @libstash/start continue.
  const result = spawnSync(
    process.execPath,
    [join(root, "src", "start.ts"), "create", base, shown, "--repo", root, ...withArgs, ...options],
    {
      stdio: "inherit",
      // The User CLI prints the link with the next step: done, or stopped with conflicts.
      env: {
        ...process.env,
        [DEV_CONTINUE_ENV]: shellCommand(devRun("continue", shown)),
        [DEV_OPEN_ENV]: vscodeAnchor(dir),
      },
    },
  );
  if (result.error) throw new StartError(`cannot run create: ${result.error.message}`);
  if (result.status !== 0) process.exitCode = result.status ?? 1;
}

/**
 * The layer branches the User CLI reads for <base> --with <features>, as far as they can be told here: the base,
 * each feature given without a version and the base of a mixin's, the parents of stacked ones, the base an
 * import names, and the combinations of any two of them. Each read here or on origin.
 */
function neededBranches(root: string, base: string, features: string[]): string[] {
  const [baseName, baseVersion] = base.split("@");
  if (baseName === undefined || !NAME.test(baseName)) return [];
  const queue = [`${baseName}/base`];
  for (const entry of features.flatMap((list) => list.split(","))) {
    const [name = "", version] = entry.split("@");
    if (version !== undefined || name === "") continue;
    const parts = name.split("/");
    queue.push(parts.length === 1 ? `${baseName}/${name}` : name);
    if (parts.length === 2) queue.push(`${parts[0]}/base`);
  }
  if (baseVersion !== undefined) queue.splice(0, 1);
  const needed = new Set<string>();
  while (queue.length > 0) {
    const branch = queue.shift()!;
    const [layerBase, layer] = branch.split("/");
    if (needed.has(branch) || layerBase === undefined || layer === undefined) continue;
    if (!NAME.test(layerBase)) continue; // git gets it as an argument, never through a shell
    needed.add(branch);
    const ref = localOrRemote(root, branch);
    if (ref === undefined) continue;
    try {
      const config = readLayerConfig(root, branch, ref);
      if (config.parent !== undefined) queue.push(`${layerBase}/${config.parent}`);
      if (config.import !== undefined) queue.push(`${config.import.base}/base`);
    } catch (error) {
      if (!(error instanceof StartError)) throw error; // the User CLI says what is wrong with it
    }
  }
  // A combination joins two of them: listed by name, here or on origin.
  const combinations = git(
    ["for-each-ref", "--format=%(refname:lstrip=2)", `refs/heads/${baseName}/`, `refs/remotes/${REMOTE}/${baseName}/`],
    { cwd: root },
  )
    .split("\n")
    .map((name) => name.replace(`${REMOTE}/`, ""))
    .filter((branch) => {
      const joined = joinedFeatures(branch.slice(baseName.length + 1));
      return joined !== undefined && joined.every((feature) => needed.has(`${baseName}/${feature}`));
    });
  return [...needed, ...combinations];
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
