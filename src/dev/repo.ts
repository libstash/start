/*
 * Facts about this repo that every Dev command needs: its main checkout, its remote, and its refs.
 * Dev only: never imported by src/user/ or src/shared/.
 */
import { existsSync, readdirSync, rmdirSync } from "node:fs";
import { dirname } from "node:path";
import { git, tryGit } from "../shared/git.ts";

/** The remote the layer branches are pushed to and pulled from. */
export const REMOTE = "origin";

/** The main checkout, also when run from inside a worktree. */
export function repoRoot(): string {
  return dirname(git(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
}

/** Whether the full ref (refs/heads/..., refs/remotes/..., refs/tags/...) exists in the repo at root. */
export function refExists(root: string, ref: string): boolean {
  return tryGit(["show-ref", "--verify", "--quiet", ref], { cwd: root }).ok;
}

/** Removes the folders above a removed worktree that are now empty, up to and including stop. */
export function removeEmptyParents(folder: string, stop: string): void {
  for (let dir = dirname(folder); dir.startsWith(stop); dir = dirname(dir)) {
    if (!existsSync(dir) || readdirSync(dir).length > 0) return;
    rmdirSync(dir);
    if (dir === stop) return;
  }
}

/** Whether the repo has the remote REMOTE. */
export function hasRemote(root: string): boolean {
  return git(["remote"], { cwd: root }).split("\n").includes(REMOTE);
}

/** The local branch's ref if there is one, else REMOTE's as last fetched; undefined when neither exists. */
export function localOrRemote(root: string, branch: string): string | undefined {
  return [`refs/heads/${branch}`, `refs/remotes/${REMOTE}/${branch}`].find((ref) => refExists(root, ref));
}

/** Every branch that is checked out, mapped to its worktree folder (the repo root included). */
export function listWorktrees(root: string): Map<string, string> {
  const map = new Map<string, string>();
  let folder: string | undefined;
  for (const line of git(["worktree", "list", "--porcelain"], { cwd: root }).split("\n")) {
    if (line.startsWith("worktree ")) folder = line.slice("worktree ".length);
    else if (line.startsWith("branch refs/heads/") && folder !== undefined) {
      map.set(line.slice("branch refs/heads/".length), folder);
    }
  }
  return map;
}

/** The folder of the worktree that has the branch checked out, if any. */
export function findWorktree(root: string, branch: string): string | undefined {
  return listWorktrees(root).get(branch);
}

/** Whether a git merge is in progress in the worktree (it has a MERGE_HEAD). */
export function mergeInProgress(worktree: string): boolean {
  return tryGit(["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], { cwd: worktree }).ok;
}

/** Whether the worktree has uncommitted or untracked changes; ignored files do not count. */
export function hasChanges(worktree: string): boolean {
  return git(["status", "--porcelain"], { cwd: worktree }) !== "";
}

/**
 * Makes local branches, tracking origin, of those of `branches` that are only on origin (as last fetched), so the
 * commands that read local branches find them: the same as dev:open, without the worktree. Fetches them first;
 * offline, it takes origin's as last fetched. Returns the branches it made.
 */
export function pullBranches(root: string, branches: string[]): string[] {
  const missing = branches.filter(
    (branch) => !refExists(root, `refs/heads/${branch}`) && refExists(root, `refs/remotes/${REMOTE}/${branch}`),
  );
  if (missing.length === 0) return [];
  tryGit(
    ["fetch", "--quiet", REMOTE, ...missing.map((branch) => `refs/heads/${branch}:refs/remotes/${REMOTE}/${branch}`)],
    {
      cwd: root,
    },
  );
  for (const branch of missing) git(["branch", "--quiet", "--track", branch, `${REMOTE}/${branch}`], { cwd: root });
  return missing;
}
