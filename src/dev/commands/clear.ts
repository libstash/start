/*
 * Removes local layer branches, and their worktrees, that origin already has in full, and the worktrees in
 * .worktrees that hold no changes; npm run dev:open brings them back at any time. A branch that origin does not have,
 * or does not have all of, is the only copy of that work: it is kept, only its worktree goes. Without a name it also
 * removes .test (test runs, dev:create projects) and dist (the build), which are made again when needed.
 *
 * Usage:
 *   npm run dev:clear [<base>[/<feature>]]              remove them, and list what is kept
 *   npm run dev:clear [<base>[/<feature>]] --dry-run    only list what would be removed and what is kept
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
import { existsSync, rmSync } from "node:fs";
import { join, sep } from "node:path";
import { StartError } from "../../shared/errors.ts";
import { git, tryGit } from "../../shared/git.ts";
import { heading, ICON, indent, next, plural, rows, style, title } from "../../shared/output.ts";
import { branchIcon } from "../layers.ts";
import {
  hasChanges,
  hasRemote,
  listWorktrees,
  mergeInProgress,
  refExists,
  REMOTE,
  removeEmptyParents,
  repoRoot,
} from "../repo.ts";
import { devRun } from "../run.ts";

const USAGE = "usage: npm run dev:clear [<base>[/<feature>]] [--dry-run]";

interface Plan {
  branch: string;
  /** Its icon, as the User CLI lists layers; read while the branch is there. */
  icon: string;
  /** The branch's worktree, if it has one. */
  worktree: string | undefined;
  /** "branch": the branch and its worktree go; "worktree": only the worktree goes; "keep": nothing goes. */
  action: "branch" | "worktree" | "keep";
  /** How the branch stands against origin, or why it (or its worktree) is kept. */
  reason: string;
}

export default function clearCommand(args: string[]): void {
  // npm run dev:clear --dry-run (without --) keeps the flag for npm itself and only sets npm_config_dry_run.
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

  // Folders ignored by git that are made again when needed; removed only with a full clear, without a name.
  const generated: [folder: string, what: string][] = [
    [".test", "test runs and dev:create projects"],
    ["dist", "the build, made again by npm run build or npm pack"],
  ];
  const folders: Folder[] = [];
  if (name === undefined) {
    for (const [folder, what] of generated) {
      const dir = join(root, folder);
      if (!existsSync(dir)) continue;
      folders.push({ folder, what, keep: cwd === dir || cwd.startsWith(dir + sep) });
    }
  }

  const pattern =
    name === undefined ? "refs/heads/" : feature === undefined ? `refs/heads/${base}/` : `refs/heads/${name}`;
  const branches = git(["for-each-ref", "--format=%(refname:short)", pattern], { cwd: root })
    .split("\n")
    .filter((branch) => branch.includes("/"))
    .sort();

  const withRemote = hasRemote(root);
  if (withRemote && branches.length > 0) {
    // Decisions are made against what origin holds now, never against stale origin/* refs.
    const fetched = tryGit(["fetch", "--quiet", "--prune", REMOTE], { cwd: root });
    if (!fetched.ok) throw new StartError(`cannot fetch from ${REMOTE}; nothing was removed:\n${fetched.stderr}`);
  }

  const worktrees = listWorktrees(root);
  const plans = branches.map((branch): Plan => {
    const worktree = worktrees.get(branch);
    const icon = branchIcon(root, branch);
    const keep = (reason: string): Plan => ({ branch, icon, worktree, action: "keep", reason });

    // Why the worktree must stay, if it must.
    if (worktree !== undefined) {
      if (worktree === root) return keep("checked out in the repo root");
      if (!worktree.startsWith(worktreesDir + sep)) return keep(`checked out outside .worktrees, in ${worktree}`);
      if (cwd === worktree || cwd.startsWith(worktree + sep)) return keep("you are in its worktree");
      if (mergeInProgress(worktree)) return keep("a merge is in progress in its worktree");
      if (hasChanges(worktree)) return keep("uncommitted changes in its worktree");
    }

    // Why the branch must stay, if it must: its worktree (if any) still goes.
    const branchStays = (reason: string): Plan =>
      worktree === undefined ? keep(reason) : { branch, icon, worktree, action: "worktree", reason };
    if (!withRemote) return branchStays(`no remote "${REMOTE}"; this is the only copy`);
    const remoteRef = `refs/remotes/${REMOTE}/${branch}`;
    if (!refExists(root, remoteRef)) {
      return branchStays(`not on ${REMOTE}; this is the only copy`);
    }
    const ahead = Number(git(["rev-list", "--count", `${remoteRef}..refs/heads/${branch}`], { cwd: root }));
    if (ahead > 0) return branchStays(`${plural(ahead, "commit")} not on ${REMOTE}; push first`);
    const behind = Number(git(["rev-list", "--count", `refs/heads/${branch}..${remoteRef}`], { cwd: root }));
    return {
      branch,
      icon,
      worktree,
      action: "branch",
      reason: behind > 0 ? `behind ${REMOTE} by ${behind}` : `in sync with ${REMOTE}`,
    };
  });

  const removing = plans.filter((plan) => plan.action !== "keep");
  if (!dryRun) {
    for (const { folder, keep } of folders) if (!keep) rmSync(join(root, folder), { recursive: true, force: true });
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
        throw new StartError(`${plan.branch} changed while clearing and was kept\nrun npm run dev:clear again`);
      }
      git(["branch", "--quiet", "-D", plan.branch], { cwd: root });
    }
  }
  console.log(clearReport(name, dryRun, folders, plans).join("\n"));
}

/** A folder made again when needed (.test, dist); kept when the command runs inside it. */
interface Folder {
  folder: string;
  what: string;
  keep: boolean;
}

/**
 * What dev:clear prints: the title, what goes (or would go) and what is kept, each with why, and what to do next.
 *
 *   🧹 Clear · dry run
 *
 *   🗑️ Would remove (3)
 *
 *      .test             folder             test runs and dev:create projects
 *      cloudflare/base   branch, worktree   in sync with origin
 *      solid/pwa         worktree           branch kept: 1 commit not on origin; push first
 *
 *   📌 Kept (1)
 *
 *      solid/base   uncommitted changes in its worktree
 *
 *   👉 Nothing was removed. Run `npm run dev:clear` to remove them.
 */
function clearReport(name: string | undefined, dryRun: boolean, folders: Folder[], plans: Plan[]): string[] {
  const lines = [
    "",
    title(ICON.clear, name === undefined ? "Clear" : `Clear ${name}`, dryRun ? "dry run" : undefined),
    "",
  ];

  // An icon, the name, what goes (dim), and why (dim).
  const dim = (cells: string[]) => cells.map((cell, i) => (i < 2 ? cell : style.dim(cell)));
  const removed: string[][] = [
    ...folders.filter(({ keep }) => !keep).map(({ folder, what }) => dim([ICON.folder, folder, "folder", what])),
    ...plans.flatMap((plan): string[][] => {
      const what = plan.worktree === undefined ? "branch" : "branch, worktree";
      if (plan.action === "branch") return [dim([plan.icon, plan.branch, what, plan.reason])];
      if (plan.action === "worktree") return [dim([plan.icon, plan.branch, "worktree", `branch kept: ${plan.reason}`])];
      return [];
    }),
  ];
  const kept: string[][] = [
    ...folders.filter(({ keep }) => keep).map(({ folder }) => dim([ICON.folder, folder, "you are in it"])),
    ...plans.filter((plan) => plan.action === "keep").map((plan) => dim([plan.icon, plan.branch, plan.reason])),
  ];

  if (removed.length === 0 && kept.length === 0) return [...lines, ...indent([`${ICON.ok} nothing to clear`]), ""];
  if (removed.length > 0) {
    lines.push(heading(ICON.remove, dryRun ? "Would remove" : "Removed", removed.length), "", ...rows(removed), "");
  }
  if (kept.length > 0) lines.push(heading(ICON.keep, "Kept", kept.length), "", ...rows(kept), "");

  if (removed.length === 0) lines.push(next("Nothing to remove."));
  else if (dryRun)
    lines.push(
      next("Nothing was removed. To remove them, run:", devRun("clear", ...(name === undefined ? [] : [name]))),
    );
  else lines.push(next("To bring a layer back, run:", "npm run dev:open <base>[/<feature>]"));
  return [...lines, ""];
}
