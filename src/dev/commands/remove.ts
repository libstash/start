/*
 * Removes a layer this repo made with dev:new: its worktree, its local branch, and the compose files dev:new copied
 * for it on main. The opposite of dev:new; dev:clear, by contrast, only removes what origin can give back.
 *
 * Usage:
 *   npm run dev:remove <base>/<feature> [-- --dry-run] [--force]   a feature
 *   npm run dev:remove <base> [-- --dry-run] [--force]             a base (or mixin) with all its local features
 *
 * --dry-run only lists what would go. --force also removes a worktree with uncommitted changes, and a compose file
 * changed since it was committed. origin is never touched: a branch that is on origin stays there, and Users still
 * get it; the command prints the git push to delete it there. Tags are kept.
 *
 * It stops, and removes nothing, when a branch is checked out in the repo root, outside .worktrees or in the folder
 * the command runs in, or when a layer that stays depends on one that goes: a stacked feature on its parent, a
 * combination on its two features, a feature of another base on the base it imports.
 *
 * State-changing commands, as run by hand from the repo root:
 *
 *   git worktree remove [--force] .worktrees/<base>/<layer>
 *   git branch -D <base>/<layer>                  # git branch <base>/<layer> <sha> brings it back, until git gc
 *   rm compose/<base>/compose.<layer>.yaml        # a feature's; a base: everything in compose/<base>/
 *   git rm compose/<base>/...                     # instead, for a file committed on main: the removal is staged
 */
import { existsSync, lstatSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { join, sep } from "node:path";
import { joinedFeatures } from "../../shared/combination.ts";
import { StartError } from "../../shared/errors.ts";
import { git, tryGit } from "../../shared/git.ts";
import { NAME } from "../../shared/name.ts";
import { heading, ICON, item, labelled, next, plural, rows, shellCommand, style, title } from "../../shared/output.ts";
import { branchIcon, readLayerConfig } from "../layers.ts";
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

const USAGE = "usage: npm run dev:remove <base>[/<feature>] [-- --dry-run] [--force]";

/** A branch that goes, with what is known about it before it does. */
interface Branch {
  branch: string;
  icon: string;
  /** Its tip, to get it back with git branch. */
  sha: string;
  worktree: string | undefined;
  /** Whether origin has the branch (as just fetched). */
  onOrigin: boolean;
  /** How it stands against origin. */
  reason: string;
}

/** A compose file on main that goes, or stays as it was changed. */
interface ComposeFile {
  path: string;
  /** "untracked": deleted; "committed": removed with git rm; "changed": kept, unless --force. */
  state: "untracked" | "committed" | "changed";
}

export default function removeCommand(args: string[]): void {
  // Without --, npm keeps the flags for itself and only sets npm_config_<flag>.
  const dryRun = args.includes("--dry-run") || process.env.npm_config_dry_run === "true";
  const force = args.includes("--force") || process.env.npm_config_force === "true";
  const names = args.filter((arg) => arg !== "--dry-run" && arg !== "--force");
  if (names.length !== 1 || names[0]!.startsWith("-")) throw new StartError(USAGE);
  const name = names[0]!;
  const [base = "", layer = "base", ...rest] = name.split("/");
  if (rest.length > 0 || !NAME.test(base) || !(layer === "base" || NAME.test(layer) || joinedFeatures(layer))) {
    throw new StartError(`invalid name "${name}"\n${USAGE}`);
  }
  const wholeBase = layer === "base";
  const shown = wholeBase ? base : name;

  const root = repoRoot();
  git(["worktree", "prune"], { cwd: root });
  const local = (prefix: string) =>
    git(["for-each-ref", "--format=%(refname:short)", `refs/heads/${prefix}`], { cwd: root })
      .split("\n")
      .filter((branch) => branch.includes("/"));
  const ofBase = local(`${base}/`).sort((a, b) =>
    a === `${base}/base` ? -1 : b === `${base}/base` ? 1 : a < b ? -1 : 1,
  );
  const branches = wholeBase ? ofBase : ofBase.filter((branch) => branch === name);

  const withRemote = hasRemote(root);
  // What origin holds now; offline, as last fetched.
  const fetched = withRemote && tryGit(["fetch", "--quiet", "--prune", REMOTE], { cwd: root }).ok;
  const remoteRef = (branch: string) => `refs/remotes/${REMOTE}/${branch}`;
  if (branches.length === 0) {
    const there = withRemote && refExists(root, remoteRef(wholeBase ? `${base}/base` : name));
    throw new StartError(
      there
        ? `${shown} is not here, only on ${REMOTE}; to delete it there, run:\n${shellCommand(["git", "push", REMOTE, "--delete", wholeBase ? `${base}/base` : name])}`
        : `no local branch ${wholeBase ? `${base}/base` : name}`,
    );
  }

  // Everything that stops the run, all at once: nothing is removed then.
  const problems: string[] = [];
  const worktreesDir = join(root, ".worktrees");
  const cwd = process.cwd();
  const worktrees = listWorktrees(root);
  for (const branch of branches) {
    const worktree = worktrees.get(branch);
    if (worktree === undefined) continue;
    if (worktree === root) problems.push(`${branch} is checked out in the repo root`);
    else if (!worktree.startsWith(worktreesDir + sep))
      problems.push(`${branch} is checked out outside .worktrees, in ${worktree}`);
    else if (cwd === worktree || cwd.startsWith(worktree + sep)) problems.push(`you are in the worktree of ${branch}`);
    else if (!force && mergeInProgress(worktree)) problems.push(`a merge is in progress in the worktree of ${branch}`);
    else if (!force && hasChanges(worktree)) problems.push(`${branch} has uncommitted changes in its worktree`);
  }
  for (const [layer, needs] of dependents(root, base, wholeBase, branches)) {
    problems.push(`${layer} ${needs}; remove it first`);
  }
  if (problems.length > 0) {
    const fix = problems.some((problem) => problem.includes("uncommitted") || problem.includes("merge is in"))
      ? "\nto remove the changes too, run it with --force"
      : "";
    throw new StartError(`cannot remove ${shown}; nothing was removed:\n${problems.join("\n")}${fix}`);
  }

  const plans = branches.map((branch): Branch => {
    const sha = git(["rev-parse", "--short", `refs/heads/${branch}`], { cwd: root });
    const onOrigin = withRemote && refExists(root, remoteRef(branch));
    let reason: string;
    if (!withRemote) reason = `no remote "${REMOTE}"; the only copy`;
    else if (!onOrigin) reason = `not on ${REMOTE}; the only copy`;
    else {
      const ahead = Number(git(["rev-list", "--count", `${remoteRef(branch)}..refs/heads/${branch}`], { cwd: root }));
      reason = ahead > 0 ? `${plural(ahead, "commit")} not on ${REMOTE}` : `still on ${REMOTE}`;
    }
    return { branch, icon: branchIcon(root, branch), sha, worktree: worktrees.get(branch), onOrigin, reason };
  });
  const compose = composeFiles(root, base, wholeBase ? undefined : layer);

  if (!dryRun) {
    for (const plan of plans) {
      if (plan.worktree !== undefined) {
        git(["worktree", "remove", ...(force ? ["--force"] : []), plan.worktree], { cwd: root });
        removeEmptyParents(plan.worktree, worktreesDir);
      }
      git(["branch", "--quiet", "-D", plan.branch], { cwd: root });
    }
    for (const file of compose) {
      if (file.state === "changed" && !force) continue;
      if (file.state === "untracked") rmSync(join(root, file.path), { force: true });
      else git(["rm", "--quiet", ...(force ? ["--force"] : []), "--", file.path], { cwd: root });
    }
    const dir = join(root, "compose", base);
    if (wholeBase && existsSync(dir)) removeEmptyFolders(dir);
  }
  console.log(report(shown, dryRun, force, plans, compose, fetched || !withRemote).join("\n"));
}

/**
 * The local layers that stay but need one that goes, with why: a stacked feature its parent, a combination its two
 * features, and (for a whole base) a feature of another base the base it imports.
 */
function dependents(root: string, base: string, wholeBase: boolean, going: string[]): [string, string][] {
  const stay = (prefix: string) =>
    git(["for-each-ref", "--format=%(refname:short)", `refs/heads/${prefix}`], { cwd: root })
      .split("\n")
      .filter((branch) => branch.includes("/") && !going.includes(branch));
  const config = (branch: string) => {
    try {
      return readLayerConfig(root, branch);
    } catch (error) {
      if (error instanceof StartError) return undefined; // a start.json that is not valid: dev:check says so
      throw error;
    }
  };
  const found: [string, string][] = [];
  if (wholeBase) {
    for (const branch of stay("")) {
      const from = config(branch)?.import?.base;
      if (from === base) found.push([branch, `imports ${base}/base`]);
    }
    return found;
  }
  const feature = going[0]!.slice(base.length + 1);
  for (const branch of stay(`${base}/`)) {
    const layer = branch.slice(base.length + 1);
    if (joinedFeatures(layer)?.includes(feature)) found.push([branch, `joins ${base}/${feature}`]);
    else if (config(branch)?.parent === feature) found.push([branch, `is stacked on ${base}/${feature}`]);
  }
  return found;
}

/** The compose files dev:new copied for the layer: compose.<feature>.yaml, or for a base all of compose/<base>/. */
function composeFiles(root: string, base: string, feature: string | undefined): ComposeFile[] {
  const dir = join(root, "compose", base);
  if (!existsSync(dir)) return [];
  const paths =
    feature === undefined
      ? walk(dir).map((file) => `compose/${base}/${file}`)
      : [`compose/${base}/compose.${feature}.yaml`].filter((path) =>
          lstatSync(join(root, path), { throwIfNoEntry: false }),
        );
  const tracked = new Set(git(["ls-files", "-z", "--", `compose/${base}`], { cwd: root }).split("\0"));
  const changed = new Set(
    git(["diff", "--name-only", "-z", "HEAD", "--", `compose/${base}`], { cwd: root }).split("\0"),
  );
  return paths.map((path) => ({
    path,
    state: !tracked.has(path) ? "untracked" : changed.has(path) ? "changed" : "committed",
  }));
}

/** The files and links under dir, relative to it, sorted. */
function walk(dir: string, prefix = ""): string[] {
  return readdirSync(join(dir, prefix), { withFileTypes: true })
    .flatMap((entry) => {
      const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      return entry.isDirectory() ? walk(dir, path) : [path];
    })
    .sort();
}

/** Removes the empty folders in dir, and dir itself if it ends up empty. */
function removeEmptyFolders(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) removeEmptyFolders(join(dir, entry.name));
  }
  if (readdirSync(dir).length === 0) rmdirSync(dir);
}

/**
 * What dev:remove prints:
 *
 *   🗑️  Remove solid/foo · dry run
 *
 *   🗑️  Would remove (2)
 *
 *      🧩 solid/foo                       branch, worktree  not on origin; the only copy
 *      📄 compose/solid/compose.foo.yaml  file              not committed
 *
 *   👉 Nothing was removed. To remove them, run:
 *      npm run dev:remove solid/foo
 */
function report(
  shown: string,
  dryRun: boolean,
  force: boolean,
  plans: Branch[],
  compose: ComposeFile[],
  fresh: boolean,
): string[] {
  const lines = ["", title(ICON.remove, `Remove ${shown}`, dryRun ? "dry run" : undefined), ""];
  if (!fresh) lines.push(item(ICON.warn, `Could not fetch ${REMOTE}: as last fetched`), "");

  const dim = (cells: string[]) => cells.map((cell, i) => (i < 2 ? cell : style.dim(cell)));
  const going = compose.filter((file) => force || file.state !== "changed");
  const kept = compose.filter((file) => !force && file.state === "changed");
  const fileNote = (file: ComposeFile) =>
    file.state === "untracked"
      ? "not committed"
      : file.state === "committed"
        ? "committed; the removal is staged"
        : "changed; removed with --force";
  const removed = [
    ...plans.map((plan) =>
      dim([plan.icon, plan.branch, plan.worktree === undefined ? "branch" : "branch, worktree", plan.reason]),
    ),
    ...going.map((file) => dim([ICON.file, file.path, "file", fileNote(file)])),
  ];
  lines.push(heading(ICON.remove, dryRun ? "Would remove" : "Removed", removed.length), "", ...rows(removed), "");
  if (kept.length > 0) {
    const keptRows = kept.map((file) => dim([ICON.file, file.path, "changed since committed; --force removes it"]));
    lines.push(heading(ICON.keep, "Kept", kept.length), "", ...rows(keptRows), "");
  }

  if (dryRun) {
    const again = devRun("remove", shown, ...(force ? ["--force"] : []));
    lines.push(next("Nothing was removed. To remove them, run:", again));
    return [...lines, ""];
  }
  const them = plans.length === 1 ? "it" : "them";
  const restore = plans.map((plan) => ["git", "branch", plan.branch, plan.sha]);
  const onOrigin = plans.filter((plan) => plan.onOrigin).map((plan) => plan.branch);
  const staged = going.some((file) => file.state === "committed");
  if (onOrigin.length > 0) {
    lines.push(
      next(
        `Still on ${REMOTE}, so Users still get ${onOrigin.length === 1 ? "it" : "them"}. To delete ${onOrigin.length === 1 ? "it" : "them"} there, run:`,
        ["git", "push", REMOTE, "--delete", ...onOrigin],
      ),
    );
  } else {
    lines.push(next(`To get ${them} back, run:`, ...restore));
  }
  const others: [string, string, string][] = [];
  if (onOrigin.length > 0) {
    others.push([ICON.undo, `Or get ${them} back:`, restore.map((args) => style.bold(shellCommand(args))).join("\n")]);
  }
  if (staged) others.push([ICON.info, "The removed compose files were committed:", "commit their removal on main"]);
  if (others.length > 0) lines.push("", ...labelled(others));
  return [...lines, ""];
}
