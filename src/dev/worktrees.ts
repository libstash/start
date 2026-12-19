/*
 * Making sure a layer's worktree exists: dev:open, and the links of an importing feature to the worktree of the
 * base it imports (imports.ts).
 *
 * State-changing commands, as run by hand from the repo root:
 *
 *   git worktree prune                                          # forget worktrees whose folder is gone
 *   git worktree add .worktrees/<base>/<feature> <base>/<feature>
 *   # or, from the remote:
 *   git fetch origin refs/heads/<base>/<feature>:refs/remotes/origin/<base>/<feature>
 *   git worktree add --track -b <base>/<feature> .worktrees/<base>/<feature> origin/<base>/<feature>
 */
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { StartError } from "../shared/errors.ts";
import { git, tryGit } from "../shared/git.ts";
import { findWorktree, hasRemote, refExists, REMOTE } from "./repo.ts";

/** A layer's worktree, and how it came to be there. */
export interface Worktree {
  path: string;
  /** Added just now: from the local branch, or pulled from origin. Undefined if it was there already. */
  added?: "local" | "origin";
}

/**
 * The branch's worktree. Adds it at .worktrees/<base>/<feature> when it is missing: from the local branch, or else
 * pulled from origin. Stops when the branch is in neither, or the folder is taken.
 */
export function openWorktree(root: string, branch: string): Worktree {
  // Forget worktrees whose folder was deleted, so their branch can be checked out again.
  git(["worktree", "prune"], { cwd: root });
  const existing = findWorktree(root, branch);
  if (existing !== undefined) return { path: existing };

  const worktree = join(root, ".worktrees", ...branch.split("/"));
  if (existsSync(worktree)) {
    throw new StartError(
      `folder ${relative(root, worktree)} exists but is not the worktree of ${branch}\nmove or delete it first`,
    );
  }
  if (refExists(root, `refs/heads/${branch}`)) {
    git(["worktree", "add", "--quiet", worktree, branch], { cwd: root });
    return { path: worktree, added: "local" };
  }
  if (!hasRemote(root)) {
    throw new StartError(`branch ${branch} not found, and the repo has no remote "${REMOTE}" to pull it from`);
  }
  const remoteRef = `refs/remotes/${REMOTE}/${branch}`;
  const fetch = tryGit(["fetch", "--quiet", REMOTE, `refs/heads/${branch}:${remoteRef}`], { cwd: root });
  if (!fetch.ok) {
    const missing = /couldn't find remote ref|not our ref/i.test(fetch.stderr);
    throw new StartError(
      missing
        ? `branch ${branch} not found, locally or on ${REMOTE}`
        : `branch ${branch} not found locally, and fetching it from ${REMOTE} failed:\n${fetch.stderr}`,
    );
  }
  git(["worktree", "add", "--quiet", "--track", "-b", branch, worktree, `${REMOTE}/${branch}`], { cwd: root });
  return { path: worktree, added: "origin" };
}

/**
 * What openWorktree() did, in a few words: "pulled from origin into .worktrees/solid/base". `show` makes the path
 * from the relative one, e.g. a link to the folder.
 */
export function worktreeAction(
  root: string,
  { path, added }: Worktree,
  show: (where: string) => string = (where) => where,
): string {
  const where = show(relative(root, path));
  if (added === "origin") return `pulled from ${REMOTE} into ${where}`;
  if (added === "local") return `added in ${where}`;
  return where;
}

/** A line saying openWorktree() added the worktree; for checkImports(), not on output.ts yet. */
export function logAdded(root: string, branch: string, { path, added }: Worktree): void {
  const where = relative(root, path);
  if (added === "local") console.log(`Added the worktree of ${branch} in ${where}`);
  if (added === "origin") console.log(`Pulled ${branch} from ${REMOTE} and added its worktree in ${where}`);
}
