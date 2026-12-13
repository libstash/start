/*
 * Option parsing and error handling shared by the User commands (npm create @libstash/start, npx @libstash/start add,
 * npx @libstash/start continue).
 */
import { StartError } from "../shared/errors.ts";
import { requireGit } from "../shared/git.ts";
import type { Source } from "./apply.ts";
import { DEFAULT_REPO } from "./config.ts";
import type { FetchOptions } from "./fetch.ts";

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
export async function run(name: string, main: (argv: string[]) => Promise<number>): Promise<void> {
  try {
    requireGit();
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    const expected =
      error instanceof StartError ||
      (error instanceof TypeError && "code" in error) ||
      (error instanceof Error && "code" in error && "syscall" in error);
    if (!expected) throw error;
    console.error(`${name}: ${error.message}`);
    process.exitCode = 1;
  }
}
