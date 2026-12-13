/*
 * How the User started this run, so the commands printed for going on (continue, continue --abort, add) are run
 * the same way: after npx github:libstash/start#main create ..., they read npx github:libstash/start#main continue,
 * not npx @libstash/start continue. The --repo, --mode and --offline the run was given are repeated too, as they
 * are not stored.
 *
 * - npx <spec> (also npm exec, npm create): npx installs the package into <npm cache>/_npx/<hash>/node_modules and
 *   records the specs it was given in <npm cache>/_npx/<hash>/package.json, under _npx.packages. npm create
 *   @libstash/start installs @libstash/create-start, which has no continue command: it becomes npx @libstash/start,
 *   at the same version.
 * - npm run dev:create, npm run dev:continue: they set DEV_CONTINUE_ENV to the dev:continue line for the project.
 * - Anything else (a local install, node src/start.ts): START.
 */
import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { START } from "./config.ts";

/** Set by dev:create and dev:continue to the command that goes on with the project, e.g. npm run dev:continue .test/x. */
export const DEV_CONTINUE_ENV = "START_DEV_CONTINUE";

/** The commands to print for going on with the project. */
export interface Rerun {
  continue: string;
  abort: string;
  add(layers: string): string;
  /** Whether the commands must be run in the project's folder (not so for dev:continue). */
  inProject: boolean;
}

/** The commands for going on, run as this run was; `args` are the source options it was given (Source.args). */
export function rerun(args: readonly string[]): Rerun {
  const dev = process.env[DEV_CONTINUE_ENV];
  const start = startCommand();
  const add = (layers: string) => [start, "add", ...[layers, ...args].map(quote)].join(" ");
  if (dev !== undefined && dev !== "") {
    // dev:continue sets --repo itself, and refuses it.
    const rest = withoutRepo(args).map(quote);
    return {
      continue: [dev, ...(rest.length > 0 ? ["--", ...rest] : [])].join(" "),
      abort: [dev, "--", "--abort", ...rest].join(" "),
      add,
      inProject: false,
    };
  }
  const options = args.map(quote).join(" ");
  const line = (command: string) => [start, command, options].filter((part) => part !== "").join(" ");
  return { continue: line("continue"), abort: line("continue --abort"), add, inProject: true };
}

/** npx and the package spec this run was started with, e.g. npx github:libstash/start#main; else START. */
export function startCommand(): string {
  const spec = npxSpec(fileURLToPath(import.meta.url));
  return spec === undefined ? START : `npx ${quote(spec)}`;
}

/** The spec npx was given for the package that holds `file`, if it runs from npx's cache. */
export function npxSpec(file: string): string | undefined {
  let dir: string;
  try {
    dir = dirname(realpathSync(file));
  } catch {
    return undefined;
  }
  for (; dirname(dir) !== dir; dir = dirname(dir)) {
    if (basename(dirname(dir)) !== "_npx") continue;
    let packages: unknown;
    try {
      packages = (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { _npx?: { packages?: unknown } })._npx
        ?.packages;
    } catch {
      return undefined;
    }
    if (!Array.isArray(packages) || !packages.every((p) => typeof p === "string")) return undefined;
    // npx -p a -p b ...: only a spec that names this package can be told apart.
    const spec =
      packages.length === 1 ? packages[0] : packages.find((p: string) => /^@libstash\/(create-)?start(@|$)/.test(p));
    return spec?.replace(/^@libstash\/create-start(?=@|$)/, "@libstash/start");
  }
  return undefined;
}

function withoutRepo(args: readonly string[]): string[] {
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--repo") i++;
    else rest.push(args[i]!);
  }
  return rest;
}

/** A word as a POSIX shell reads it back: as it is when it is safe, else in single quotes. */
function quote(word: string): string {
  return /^[\w@%+=:,./-][\w@%+=:,./#-]*$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
}
