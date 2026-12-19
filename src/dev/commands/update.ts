/*
 * Updates a feature: merges the latest changes from its base into it. A stacked feature (its start.json names a
 * "parent") gets them from its parent instead, <base>/<parent>, which holds the base's changes once it is updated
 * itself: update the parent first, as dev:cascade does. A combination (<base>/<a>+<b>) gets them from the two
 * features it joins, <base>/<a> and then <base>/<b>, one merge each; update those first.
 *
 * Usage:
 *   npm run dev:update <base>/<feature>               merge and commit
 *   npm run dev:update <base>/<feature> --no-commit   merge, but leave the result staged for review
 *
 * Before merging, a dry run (git merge-tree) lists the files that will conflict. The merge then runs
 * anyway: conflicts are reported, not aborted, and the merge is left in progress for the Dev to resolve.
 * It prints the dry run and the merge of each branch merged in, then what to do next (see shared/output.ts).
 *
 * Files the layers' start.json mark "json" or "union" are merged as the User CLI merges them (see mergeConfig()):
 * key by key with the driver in dev/merge-driver.ts, or with git's own union driver. The layer's start.json itself
 * keeps the feature's own "description" where both sides changed it (see "Catalog" in docs/dev.md). Only for this
 * merge: nothing is written to the repo's config, nor committed.
 *
 * State-changing commands, as run by hand in .worktrees/<base>/<feature>, where <built-on> is <base>/base, or
 * <base>/<parent> for a stacked feature (origin/<built-on> when that branch exists only on the remote):
 *
 *   git merge --no-ff [--no-commit] -m "<base>/<feature>: update from <built-on>" <built-on>
 *
 * For a combination, once for each of its two features that it is not merged up to. If the first merge leaves
 * conflicts, or is not committed (--no-commit), the second is left for the next dev:update.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { joinedFeatures } from "../../shared/combination.ts";
import { StartError } from "../../shared/errors.ts";
import { git, tryGit } from "../../shared/git.ts";
import { LAYER_CONFIG, type Strategy } from "../../shared/layer-config.ts";
import { heading, ICON, indent, next, rows, title } from "../../shared/output.ts";
import { checkImports } from "../imports.ts";
import { readLayerConfig } from "../layers.ts";
import { hasChanges, localOrRemote, mergeInProgress, refExists, repoRoot } from "../repo.ts";
import { devRun } from "../run.ts";
import { vscodeAnchor } from "../vscode.ts";

const USAGE = "usage: npm run dev:update <base>/<feature> [--no-commit]";

/**
 * Whether --no-commit was given. Without --, npm keeps the flag for itself: it reads --no-commit as its own
 * --no-commit-hooks (a unique prefix) and passes it on only as npm_config_commit_hooks="".
 */
export function noCommitFlag(args: string[]): boolean {
  return args.includes("--no-commit") || process.env.npm_config_commit_hooks === "";
}

/** How an update ended: nothing to do, merged and committed, left staged (--no-commit), or left with conflicts. */
export type UpdateOutcome = "current" | "merged" | "staged" | "conflicts";

/** One merge of a branch the feature is built on into it. */
export interface MergeStep {
  /** The branch merged in, e.g. solid/base or origin/solid/base. */
  from: string;
  outcome: Exclude<UpdateOutcome, "current">;
  /** The files the dry run said would conflict. */
  expected: string[];
  /** The files git left unmerged. */
  conflicts: string[];
  /** The merge commit, "<hash> <subject>", once committed. */
  commit?: string;
}

/** What updateFeature() did, for the command to print. */
export interface UpdateResult {
  branch: string;
  base: string;
  outcome: UpdateOutcome;
  /** What the feature is built on, as merged from: its base, its parent, or a combination's two features. */
  builtOn: string[];
  /** The merges run, in order; none if it was already up to date. */
  steps: MergeStep[];
  /** The branches still to merge, after a merge that left conflicts or was not committed (a combination's second). */
  left: string[];
  worktree: string;
}

export default function updateCommand(args: string[]): void {
  const noCommit = noCommitFlag(args);
  const names = args.filter((arg) => arg !== "--no-commit");
  if (names.length !== 1 || names[0]!.startsWith("-")) throw new StartError(USAGE);
  const [base, feature, ...rest] = names[0]!.split("/");
  if (!base || !feature || rest.length > 0) throw new StartError(`invalid name "${names[0]}"\n${USAGE}`);
  if (feature === "base") throw new StartError(`${names[0]} is a base, not a feature\n${USAGE}`);

  const root = repoRoot();
  const result = updateFeature(root, base, feature, noCommit);
  console.log(updateReport(result).join("\n"));
}

/** What dev:update prints for an update: the title, a row per dry run and merge, the conflicts, what to do next. */
export function updateReport(result: UpdateResult): string[] {
  const { branch, base, steps, left } = result;
  const lines = ["", title(ICON.run, `Update ${branch}`, `from ${result.builtOn.join(" and ")}`), ""];
  if (steps.length === 0) return [...lines, ...indent([`${ICON.ok} already up to date`]), ""];

  // The branch merged in only matters when there are two: a combination's features.
  const label = (text: string, from: string) => (result.builtOn.length > 1 ? `${text} ${from}` : text);
  const cells: string[][] = [];
  for (const step of steps) {
    const count = step.expected.length;
    cells.push(
      count === 0
        ? [ICON.ok, label("dry run", step.from), "no conflicts"]
        : [ICON.warn, label("dry run", step.from), `${count} file${count === 1 ? "" : "s"} will conflict`],
    );
    if (step.outcome === "conflicts") {
      const n = step.conflicts.length;
      cells.push([ICON.fail, label("merged", step.from), `with ${n} conflict${n === 1 ? "" : "s"}`]);
    } else if (step.outcome === "staged") {
      const rerere = count > 0 ? " (rerere resolved the conflicts; check them)" : "";
      cells.push([ICON.wait, label("staged", step.from), `not committed${rerere}`]);
    } else {
      cells.push([ICON.ok, label("merged", step.from), step.commit ?? ""]);
    }
  }
  for (const from of left) cells.push([ICON.wait, label("waits", from), "merged on the next dev:update"]);
  lines.push(...rows(cells), "");

  const link = indent([vscodeAnchor(result.worktree)]);
  const conflicts = steps.flatMap((step) => step.conflicts);
  if (result.outcome === "conflicts") {
    lines.push(heading(ICON.fail, "Conflicts", conflicts.length, "red"), "", ...indent(conflicts), "");
    lines.push(next("Fix them, `git add` them, then `git commit` (or `git merge --abort`):"), ...link);
  } else if (result.outcome === "staged") {
    lines.push(next("Review the changes, then `git commit` (or `git merge --abort`):"), ...link);
  } else {
    lines.push(next("Check before pushing:", devRun("check", base)));
  }
  if (left.length > 0) lines.push("", next(`Then, for ${left.join(" and ")}, run again:`, devRun("update", branch)));
  return [...lines, ""];
}

/** Updates one feature, and returns what it did; also used by dev:cascade, for every feature of a base. */
export function updateFeature(root: string, base: string, feature: string, noCommit: boolean): UpdateResult {
  const branch = `${base}/${feature}`;
  const worktree = join(root, ".worktrees", base, feature);
  const path = relative(root, worktree);

  if (!refExists(root, `refs/heads/${branch}`)) throw new StartError(`branch ${branch} not found`);
  // What the feature was built on: the two features a combination joins, its parent if it is stacked, else the base.
  const joined = joinedFeatures(feature);
  const builtOn = (joined ?? [readLayerConfig(root, branch).parent ?? "base"]).map((layer) => `${base}/${layer}`);
  const builtOnRefs = builtOn.map((name) => {
    const ref = localOrRemote(root, name);
    if (ref === undefined) {
      throw new StartError(
        name === `${base}/base`
          ? `base ${name} not found`
          : `${name}, ${joined === undefined ? "the parent" : "a feature"} of ${branch}, not found`,
      );
    }
    return ref;
  });

  // The feature's worktree must be ready for a merge.
  if (!existsSync(worktree)) throw new StartError(`worktree ${path} not found`);
  const head = tryGit(["symbolic-ref", "--quiet", "--short", "HEAD"], { cwd: worktree }).stdout;
  if (head !== branch) throw new StartError(`worktree ${path} is on ${head || "a detached HEAD"}, expected ${branch}`);
  if (mergeInProgress(worktree)) {
    throw new StartError(`a merge is already in progress in ${path}\nfinish it with git commit, or git merge --abort`);
  }
  if (hasChanges(worktree)) {
    throw new StartError(`worktree ${path} has uncommitted changes\ncommit or stash them first`);
  }

  const behind = builtOnRefs.filter(
    (ref) => !tryGit(["merge-base", "--is-ancestor", ref, "HEAD"], { cwd: worktree }).ok,
  );
  const result: UpdateResult = {
    branch,
    base,
    outcome: "current",
    builtOn: builtOnRefs.map(shortName),
    steps: [],
    left: [],
    worktree,
  };
  if (behind.length === 0) return result;
  for (const [i, ref] of behind.entries()) {
    const step = withMergeConfig(root, branch, ref, (config) => mergeFrom(worktree, branch, ref, noCommit, config));
    result.steps.push(step);
    result.outcome = step.outcome;
    if (step.outcome !== "merged") {
      result.left = behind.slice(i + 1).map(shortName);
      // The merge may have changed the import; with conflicts, its start.json may hold markers.
      if (step.outcome === "staged") checkImports(root, branch, worktree);
      return result;
    }
  }
  checkImports(root, branch, worktree);
  return result;
}

/** refs/heads/solid/base → solid/base, refs/remotes/origin/solid/base → origin/solid/base. */
function shortName(ref: string): string {
  return ref.replace(/^refs\/(heads|remotes)\//, "");
}

/** The script git runs for files marked "json"; see merge-driver.ts. */
const DRIVER = join(import.meta.dirname, "..", "merge-driver.ts");

/**
 * Runs fn with the git options (-c ...) that merge files the way the layers' start.json marks them, as the User
 * CLI does: "json" with merge-driver.ts, "union" with git's union driver; "merge" and "patch" as git always does
 * (patch only matters when a mixin is added to a project again). The files of both the feature and the branch it
 * is merged from count; for a file both mark, the feature's. The layer's own start.json gets the driver with
 * --layer-config, which keeps the feature's "description" where both sides changed it. The attributes go to a temp
 * file, passed as core.attributesFile, and are gone afterwards. Also used by dev:new, for a new combination.
 */
export function withMergeConfig<T>(root: string, branch: string, fromRef: string, fn: (config: string[]) => T): T {
  const strategies = new Map<string, Strategy>();
  for (const config of [readLayerConfig(root, shortName(fromRef), fromRef), readLayerConfig(root, branch)]) {
    for (const [path, options] of config.files) strategies.set(path, options.strategy);
  }
  const lines: string[] = [`/${LAYER_CONFIG} merge=start-layer`];
  for (const [path, strategy] of strategies) {
    if (strategy !== "json" && strategy !== "union") continue;
    // A pattern cannot hold whitespace, and these characters mean something in one.
    if (/[\s"#*?[\]\\!]/.test(path)) {
      console.log(`Note: ${path} is merged as text, as its name cannot be given to git as an attribute pattern`);
      continue;
    }
    if (path === LAYER_CONFIG) continue; // has its own driver
    lines.push(`/${path} merge=${strategy === "json" ? "start-json" : "union"}`);
  }

  const temp = mkdtempSync(join(tmpdir(), "sk-merge-"));
  try {
    const attributes = join(temp, "attributes");
    writeFileSync(attributes, lines.join("\n") + "\n");
    const labels = ["HEAD", shortName(fromRef)];
    const driver = [process.execPath, DRIVER, "%O", "%A", "%B", ...labels].map(shellQuote).join(" ");
    const layerDriver = [process.execPath, DRIVER, "--layer-config", "%O", "%A", "%B", ...labels]
      .map(shellQuote)
      .join(" ");
    return fn([
      "-c",
      `core.attributesFile=${attributes}`,
      "-c",
      "merge.start-json.name=JSON, key by key (start.json strategy json)",
      "-c",
      `merge.start-json.driver=${driver}`,
      // With two merge bases, git first merges them into one ancestor, by default with this same driver. Where
      // they clash (a base change one feature fixed by hand, which a combination got through the other), that
      // ancestor would hold conflict markers, which no side can be merged against as JSON. binary keeps one of
      // the two bases as it is instead: valid JSON, and either works as the ancestor.
      "-c",
      "merge.start-json.recursive=binary",
      "-c",
      "merge.start-layer.name=the layer's start.json, keeping its own description",
      "-c",
      `merge.start-layer.driver=${layerDriver}`,
    ]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** Quotes a word for sh, which git runs a merge driver with. %O, %A and %B are left for git to fill in. */
function shellQuote(word: string): string {
  return /^(%[OAB]|[\w./-]+)$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
}

/**
 * Merges one branch it is built on into the feature's worktree, and returns what happened. `config` holds git
 * options for this merge (see withMergeConfig()).
 */
function mergeFrom(
  worktree: string,
  branch: string,
  builtOnRef: string,
  noCommit: boolean,
  config: string[],
): MergeStep {
  const from = shortName(builtOnRef);

  // Dry run: lists the files that will conflict, without touching the worktree.
  // Exit 0 = clean, 1 = conflicts; output is the merged tree's id, then one conflicted path per line.
  const dryRun = tryGit([...config, "merge-tree", "--write-tree", "--name-only", "--no-messages", "HEAD", builtOnRef], {
    cwd: worktree,
  });
  if (!dryRun.ok && dryRun.stdout === "") throw new StartError(dryRun.stderr || "git merge-tree failed");
  const expected = dryRun.ok ? [] : dryRun.stdout.split("\n").slice(1).filter(Boolean);

  const merge = tryGit(
    [
      ...config,
      "merge",
      "--no-ff",
      ...(noCommit ? ["--no-commit"] : []),
      "-m",
      `${branch}: update from ${from}`,
      builtOnRef,
    ],
    { cwd: worktree },
  );

  // Paths git left unmerged. If the Dev turned on rerere.autoupdate, it may have resolved some of the expected ones.
  const conflicts = git(["diff", "--name-only", "--diff-filter=U"], { cwd: worktree }).split("\n").filter(Boolean);
  const inProgress = mergeInProgress(worktree);
  if (!merge.ok && !inProgress) throw new StartError(merge.stderr || merge.stdout || "git merge failed");

  if (conflicts.length > 0) return { from, outcome: "conflicts", expected, conflicts };
  if (inProgress) return { from, outcome: "staged", expected, conflicts };
  return {
    from,
    outcome: "merged",
    expected,
    conflicts,
    commit: git(["log", "-1", "--format=%h %s"], { cwd: worktree }),
  };
}
