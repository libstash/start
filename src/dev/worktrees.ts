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

/**
 * The folder of the branch's worktree. Adds it at .worktrees/<base>/<feature> when it is missing: from the local
 * branch, or else pulled from origin. Stops when the branch is in neither, or the folder is taken.
 */
export function ensureWorktree(root: string, branch: string): string {
  // Forget worktrees whose folder was deleted, so their branch can be checked out again.
  git(["worktree", "prune"], { cwd: root });
  const existing = findWorktree(root, branch);
  if (existing !== undefined) return existing;

  const worktree = join(root, ".worktrees", ...branch.split("/"));
  const path = relative(root, worktree);
  if (existsSync(worktree)) {
    throw new StartError(`folder ${path} exists but is not the worktree of ${branch}; move or delete it first`);
  }
  if (refExists(root, `refs/heads/${branch}`)) {
    git(["worktree", "add", "--quiet", worktree, branch], { cwd: root });
    console.log(`Added the worktree of ${branch} in ${path}`);
    return worktree;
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
  console.log(`Pulled ${branch} from ${REMOTE} and added its worktree in ${path}`);
  return worktree;
}
