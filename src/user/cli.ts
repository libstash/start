/*
 * Option parsing and error handling shared by the User commands (npm create @libstash/start, npx @libstash/start add,
 * npx @libstash/start continue).
 */
import { fileURLToPath } from "node:url";
import { StartError, type NextSteps } from "../shared/errors.ts";
import { requireGit, tryGit } from "../shared/git.ts";
import { error as errorLine, heading, ICON, style } from "../shared/output.ts";
import type { Source } from "./apply.ts";
import { DEFAULT_REPO } from "./config.ts";
import type { FetchOptions } from "./fetch.ts";
import { scriptOrigin } from "./invocation.ts";

/** parseArgs options for where and how layers are downloaded. */
export const SOURCE_OPTIONS = {
  repo: { type: "string" },
  mode: { type: "string" },
  offline: { type: "boolean" },
  verbose: { type: "boolean" },
} as const;

export const SOURCE_USAGE = `  --repo <repo>       the repo to download layers from: user/repo, an https:// or git@ URL, or a local folder
                      (default: $START_REPO, else ${DEFAULT_REPO})
  --mode <tar|git>    tar: download tarballs (default); git: fetch with your git credentials, for private repos
  --offline           use only releases already in degit's cache (tar mode)
  --verbose           print download progress`;

export const FEATURES_USAGE = `<features> is comma-separated, applied in order:
  <feature>          a feature of the project's base
  <mixin>/<feature>  a mixin feature; may be given more than once, e.g. docker/node,docker/node
Each may end in @<version> for that release, e.g. tailwindcss@1.2.3; without one, the tip of its branch
(or, for a feature of a base started from a release x.y.0, its latest x.y.z release).`;

export function sourceFrom(values: { repo?: string; mode?: string; offline?: boolean; verbose?: boolean }): Source {
  if (values.mode !== undefined && values.mode !== "tar" && values.mode !== "git") {
    throw new StartError(`--mode must be tar or git`);
  }
  const fetch: FetchOptions = {
    ...(values.mode !== undefined && { mode: values.mode }),
    offline: values.offline ?? false,
    verbose: values.verbose ?? false,
  };
  const args = [
    ...(values.repo ? ["--repo", values.repo] : []),
    ...(values.mode !== undefined ? ["--mode", values.mode] : []),
    ...(values.offline ? ["--offline"] : []),
  ];
  return { repo: values.repo || process.env.START_REPO || DEFAULT_REPO, fetch, args };
}

/**
 * Runs a command's main and sets the exit code; expected errors are printed without a stack trace: our own
 * (StartError), parseArgs' (a TypeError with a code), and the file system's (EACCES, ENOSPC, ...; an Error with
 * a code and a syscall), e.g. a folder that cannot be written to.
 */
export async function run(
  name: string | ((argv: string[]) => string),
  main: (argv: string[]) => Promise<number>,
  help: (argv: string[]) => string,
): Promise<void> {
  // Whether what was printed last ends with an empty line, so an error is set off from it by exactly one.
  let blank = true;
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: never[]) => {
    blank = String(chunk).endsWith("\n\n");
    return write(chunk, ...rest);
  }) as typeof process.stdout.write;
  const argv = process.argv.slice(2);
  try {
    requireGit();
    const origin = originLine();
    if (origin !== undefined) console.log(`\n${origin}`);
    process.exitCode = await main(argv);
  } catch (error) {
    const options = error instanceof TypeError && "code" in error; // from parseArgs: an unknown option, ...
    const expected =
      error instanceof StartError || options || (error instanceof Error && "code" in error && "syscall" in error);
    if (!expected) throw error;
    const steps = error instanceof StartError ? error.next : options ? helpSteps(help(argv)) : undefined;
    // parseArgs adds a second sentence on how to pass a value that starts with "-": not what the User meant.
    const message = options ? error.message.replace(/\. To specify .*$/s, "") : error.message;
    const label = typeof name === "string" ? name : name(argv);
    console.error(`${blank ? "" : "\n"}${errorLine(`${label}: ${message}`, steps)}`);
    process.exitCode = 1;
  }
}

/** The next steps of a usage error: the command that shows the options. */
export function helpSteps(help: string): NextSteps {
  return { text: "For the options, run:", commands: [help] };
}

/**
 * The first line of a run whose code is not the package on npm, so the User knows which code runs:
 *
 *   🛠️  Local scripts · ~/projects/skeletons, branch wip
 *   🌐 Public repo · npx github:libstash/start#main
 *   🔒 Private repo · npx github:kf5v/skeletons
 */
function originLine(): string | undefined {
  const origin = scriptOrigin(fileURLToPath(import.meta.url), DEFAULT_REPO);
  if (origin === undefined) return undefined;
  const line = (icon: string, label: string, detail: string) => `${heading(icon, label)}${style.dim(` · ${detail}`)}`;
  switch (origin.kind) {
    case "local": {
      const home = process.env.HOME;
      const where = home && origin.root.startsWith(`${home}/`) ? `~${origin.root.slice(home.length)}` : origin.root;
      const branch = tryGit(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: origin.root });
      return line(ICON.local, "Local scripts", branch.ok ? `${where}, branch ${branch.stdout}` : where);
    }
    case "public":
      return line(ICON.public, "Public repo", `npx ${origin.spec}`);
    case "private":
      return line(ICON.private, "Private repo", `npx ${origin.spec}`);
    case "other":
      return line(ICON.package, "Not the npm package", `npx ${origin.spec}`);
  }
}
