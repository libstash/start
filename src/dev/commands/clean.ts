/*
 * Removes local layer branches, and their worktrees, that origin already has in full, and the worktrees in
 * .worktrees that hold no changes; npm run dev:open brings them back at any time. A branch that origin does not have,
 * or does not have all of, is the only copy of that work: it is kept, only its worktree goes. Without a name it also
 * removes .test (test runs, dev:create projects) and dist (the build), which are made again when needed.
 *
 * Usage:
 *   npm run dev:clean [<base>[/<feature>]]              remove them, and list what is kept
 *   npm run dev:clean [<base>[/<feature>]] --dry-run    only list what would be removed and what is kept
 *
 * Without a name, every local <base>/<layer> branch is considered; with <base>, every branch of that base (or
 * mixin); with <base>/<feature>, that one branch. main, tags and origin are never touched.
 *
 * A worktree is removed only when all of these hold:
 *   - it is in .worktrees (never the repo root, nor a worktree the Dev added elsewhere);
 *   - it has no uncommitted or untracked changes and no merge in progress (ignored files such as node_modules or a
 *     local .env are not changes, and are removed with it);
 *   - the command is not run from inside it.
 * A branch is removed only when, in addition, its worktree (if any) is removed, and origin/<branch> exists after a
 * fresh fetch and holds every commit of the local branch (in sync, or behind).
 *
 * State-changing commands, as run by hand from the repo root:
 *
 *   git worktree prune                               # forget worktrees whose folder is gone
 *   git fetch --quiet --prune origin                 # read-only for origin; refreshes origin/*
 *   git worktree remove .worktrees/<base>/<layer>    # for each clean worktree
 *   git branch -D <base>/<layer>                     # only after checking origin holds all of it
 *   rm -rf .test dist                                # only without a name
 */
import { existsSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { StartError } from "../../shared/errors.ts";
import { git, tryGit } from "../../shared/git.ts";
import { hasChanges, hasRemote, listWorktrees, mergeInProgress, refExists, REMOTE, repoRoot } from "../repo.ts";

const USAGE = "usage: npm run dev:clean [<base>[/<feature>]] [--dry-run]";

interface Plan {
  branch: string;
  /** The branch's worktree, if it has one. */
  worktree: string | undefined;
  /** "branch": the branch and its worktree go; "worktree": only the worktree goes; "keep": nothing goes. */
  action: "branch" | "worktree" | "keep";
  /** How the branch stands against origin, or why it (or its worktree) is kept. */
  reason: string;
}

export default function cleanCommand(args: string[]): void {
  // npm run dev:clean --dry-run (without --) keeps the flag for npm itself and only sets npm_config_dry_run.
  const dryRun = args.includes("--dry-run") || process.env.npm_config_dry_run === "true";
  const names = args.filter((arg) => arg !== "--dry-run");
  if (names.length > 1 || names.some((name) => name.startsWith("-"))) throw new StartError(USAGE);
  const [name] = names;
  const [base, feature, ...rest] = name?.split("/") ?? [];
  if (name !== undefined && (!base || feature === "" || rest.length > 0)) {
    throw new StartError(`invalid name "${name}"\n${USAGE}`);
  }

  const root = repoRoot();
  const worktreesDir = join(root, ".worktrees");
  git(["worktree", "prune"], { cwd: root });
  const cwd = process.cwd();

  // Folders ignored by git that are made again when needed; removed only with a full clean, without a name.
  const generated: [folder: string, what: string][] = [
    [".test", "test runs and dev:create projects"],
    ["dist", "the build, made again by npm run build or npm pack"],
  ];
  if (name === undefined) {
    for (const [folder, what] of generated) {
      const dir = join(root, folder);
      if (!existsSync(dir)) continue;
      if (cwd === dir || cwd.startsWith(dir + sep)) console.log(`Kept ${folder}: you are in it\n`);
      else if (dryRun) console.log(`Would remove ${folder} (${what})\n`);
      else {
        rmSync(dir, { recursive: true, force: true });
        console.log(`Removed ${folder} (${what})\n`);
      }
    }
  }

  const pattern =
    name === undefined ? "refs/heads/" : feature === undefined ? `refs/heads/${base}/` : `refs/heads/${name}`;
  const branches = git(["for-each-ref", "--format=%(refname:short)", pattern], { cwd: root })
    .split("\n")
    .filter((branch) => branch.includes("/"))
    .sort();
  if (branches.length === 0) {
    console.log(name === undefined ? "No layer branches here." : `No branch matches ${name}.`);
    return;
  }

  const withRemote = hasRemote(root);
  if (withRemote) {
    // Decisions are made against what origin holds now, never against stale origin/* refs.
    const fetched = tryGit(["fetch", "--quiet", "--prune", REMOTE], { cwd: root });
    if (!fetched.ok) throw new StartError(`cannot fetch from ${REMOTE}; nothing was removed:\n${fetched.stderr}`);
  }

  const worktrees = listWorktrees(root);
  const plans = branches.map((branch): Plan => {
    const worktree = worktrees.get(branch);
    const keep = (reason: string): Plan => ({ branch, worktree, action: "keep", reason });

    // Why the worktree must stay, if it must.
    if (worktree !== undefined) {
      const path = relative(root, worktree);
      if (worktree === root) return keep("checked out in the repo root");
      if (!worktree.startsWith(worktreesDir + sep)) return keep(`checked out outside .worktrees, in ${worktree}`);
      if (cwd === worktree || cwd.startsWith(worktree + sep)) return keep(`you are in its worktree ${path}`);
      if (mergeInProgress(worktree)) {
        return keep(`a merge is in progress in ${path}`);
      }
      if (hasChanges(worktree)) return keep(`uncommitted changes in ${path}`);
    }

    // Why the branch must stay, if it must: its worktree (if any) still goes.
    const branchStays = (reason: string): Plan =>
      worktree === undefined ? keep(reason) : { branch, worktree, action: "worktree", reason };
    if (!withRemote) return branchStays(`no remote "${REMOTE}"; this is the only copy`);
    const remoteRef = `refs/remotes/${REMOTE}/${branch}`;
    if (!refExists(root, remoteRef)) {
      return branchStays(`not on ${REMOTE}; this is the only copy`);
    }
    const ahead = Number(git(["rev-list", "--count", `${remoteRef}..refs/heads/${branch}`], { cwd: root }));
    if (ahead > 0) return branchStays(`${ahead} commit(s) not on ${REMOTE}; push first`);
    const behind = Number(git(["rev-list", "--count", `refs/heads/${branch}..${remoteRef}`], { cwd: root }));
    return { branch, worktree, action: "branch", reason: behind > 0 ? `behind ${REMOTE} by ${behind}` : "in sync" };
  });

  const of = (action: Plan["action"]) => plans.filter((plan) => plan.action === action);
  const width = Math.max(...plans.map((plan) => plan.branch.length));
  const line = (plan: Plan, text: string) => `  ${plan.branch.padEnd(width)}  ${text}`;
  const path = (plan: Plan) => relative(root, plan.worktree!);
  const sections: [title: string, lines: string[]][] = [
    [
      `${dryRun ? "Would remove" : "Removing"} the branch (origin has all of it):`,
      of("branch").map((plan) =>
        line(plan, plan.worktree === undefined ? plan.reason : `${plan.reason}, and its worktree ${path(plan)}`),
      ),
    ],
    [
      `${dryRun ? "Would remove" : "Removing"} the worktree only (the branch is kept):`,
      of("worktree").map((plan) => line(plan, `${path(plan)}; branch kept: ${plan.reason}`)),
    ],
    ["Kept:", of("keep").map((plan) => line(plan, plan.reason))],
  ];
  console.log(
    sections
      .filter(([, lines]) => lines.length > 0)
      .map(([title, lines]) => [title, ...lines].join("\n"))
      .join("\n\n"),
  );

  const removing = plans.filter((plan) => plan.action !== "keep");
  if (removing.length === 0) return;
  if (dryRun) {
    console.log(`\nDry run: nothing was removed. Run again without --dry-run to remove them.`);
    return;
  }

  for (const plan of removing) {
    if (plan.worktree !== undefined) {
      // Without --force: git refuses if anything changed in the worktree since the checks above.
      git(["worktree", "remove", plan.worktree], { cwd: root });
      removeEmptyParents(plan.worktree, worktreesDir);
    }
    if (plan.action !== "branch") continue;
    // Checked again right before deleting, in case the branch moved since the plan was made.
    const remoteRef = `refs/remotes/${REMOTE}/${plan.branch}`;
    if (!tryGit(["merge-base", "--is-ancestor", `refs/heads/${plan.branch}`, remoteRef], { cwd: root }).ok) {
      throw new StartError(`${plan.branch} changed while cleaning and was kept; run dev:clean again`);
    }
    git(["branch", "--quiet", "-D", plan.branch], { cwd: root });
  }
  const worktreeCount = removing.filter((plan) => plan.worktree !== undefined).length;
  console.log(
    `\nRemoved ${of("branch").length} branch(es) and ${worktreeCount} worktree(s); ` +
      `npm run dev:open <base>[/<feature>] brings one back.`,
  );
}

/** Removes the folders above a removed worktree that are now empty, up to and including stop. */
function removeEmptyParents(folder: string, stop: string): void {
  for (let dir = dirname(folder); dir.startsWith(stop); dir = dirname(dir)) {
    if (!existsSync(dir) || readdirSync(dir).length > 0) return;
    rmdirSync(dir);
    if (dir === stop) return;
  }
}
