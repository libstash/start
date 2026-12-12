import { spawnSync } from "node:child_process";
import { StartError } from "./errors.ts";

export interface GitOptions {
  /** Folder to run git in. Default: the current folder. */
  cwd?: string;
  /** Text written to git's stdin. */
  input?: string;
}

export interface GitResult {
  ok: boolean;
  /** Trailing whitespace trimmed. */
  stdout: string;
  stderr: string;
}

/**
 * Runs git and returns its outcome, also when git fails: for checks where failure is an answer.
 * Throws only when git cannot be run at all.
 */
export function tryGit(args: string[], { cwd = process.cwd(), input = "" }: GitOptions = {}): GitResult {
  const result = spawnSync("git", args, { cwd, input, encoding: "utf8" });
  if (result.error) throw new StartError(`cannot run git: ${result.error.message}`);
  return { ok: result.status === 0, stdout: result.stdout.trimEnd(), stderr: result.stderr.trim() };
}

/**
 * Stops with a clear message unless git can be run, and is at least `min` (e.g. "2.38") when given.
 * Called before any command runs, so a missing git never stops a command halfway, with files half written.
 */
export function requireGit(min?: string): void {
  const result = spawnSync("git", ["--version"], { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    throw new StartError("git is required but could not be run; install git (https://git-scm.com) and try again");
  }
  if (min === undefined) return;
  // e.g. "git version 2.47.3", "git version 2.39.5 (Apple Git-154)", "git version 2.45.1.windows.1"
  const found = /(\d+)\.(\d+)/.exec(result.stdout);
  const [major, minor] = min.split(".").map(Number) as [number, number];
  if (found && (Number(found[1]) < major || (Number(found[1]) === major && Number(found[2]) < minor))) {
    throw new StartError(`git ${min} or later is required, found ${result.stdout.trim()}`);
  }
}

/** Runs git and returns its stdout; throws an StartError holding git's message when git fails. */
export function git(args: string[], options?: GitOptions): string {
  const { ok, stdout, stderr } = tryGit(args, options);
  if (!ok) throw new StartError(stderr || `git ${args.join(" ")} failed`);
  return stdout;
}
