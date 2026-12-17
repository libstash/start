/*
 * Updates every feature of a base (or mixin): runs dev:update for each <base>/<feature> branch that is not legacy.
 *
 * Usage:
 *   npm run dev:cascade <base>               merge and commit in every feature
 *   npm run dev:cascade <base> --no-commit   merge, but leave each result staged for review
 *
 * Each feature is updated as dev:update does it (see update.ts): conflicts are left in that feature's worktree
 * for the Dev to resolve, and the cascade goes on with the next feature. A feature that cannot be updated (no
 * worktree, uncommitted changes, a merge in progress) is reported and skipped; the others are still updated.
 * It prints one line per feature as it goes, then the features grouped by what they need, the most urgent last
 * (done, only on origin, staged, not updated, conflicts), and what to run next. It exits with 1 if any could not
 * be updated.
 *
 * A stacked feature (start.json names a "parent") is updated after its parent, from which it gets the base's
 * changes. If the parent is not updated and committed (conflicts, --no-commit, skipped), neither is the feature.
 * A combination (<base>/<a>+<b>) is updated last, from its two features, and only when both are updated.
 *
 * State-changing commands: those of dev:update, once per feature.
 */
import { joinedFeatures } from "../../shared/combination.ts";
import { StartError } from "../../shared/errors.ts";
import { git } from "../../shared/git.ts";
import { type LayerConfig } from "../../shared/layer-config.ts";
import { columnWidths, heading, ICON, indent, next, row, rows, title } from "../../shared/output.ts";
import { parentsFirst, readLayerConfig } from "../layers.ts";
import { localOrRemote, REMOTE, repoRoot } from "../repo.ts";
import { devRun } from "../run.ts";
import { vscodeAnchor } from "../vscode.ts";
import { noCommitFlag, updateFeature, type UpdateResult } from "./update.ts";

const USAGE = "usage: npm run dev:cascade <base> [--no-commit]";

export default function cascadeCommand(args: string[]): void {
  const noCommit = noCommitFlag(args);
  const names = args.filter((arg) => arg !== "--no-commit");
  const [base] = names;
  if (base === undefined || names.length !== 1 || base.startsWith("-")) throw new StartError(USAGE);
  if (base.includes("/")) {
    throw new StartError(`"${base}" is not a base; update one feature with npm run dev:update ${base}\n${USAGE}`);
  }

  const root = repoRoot();
  if (localOrRemote(root, `${base}/base`) === undefined) {
    throw new StartError(`base ${base}/base not found`);
  }
  const list = (prefix: string) =>
    git(["for-each-ref", "--format=%(refname:lstrip=-2)", `${prefix}${base}/`], { cwd: root })
      .split("\n")
      .filter((branch) => branch !== "" && branch !== `${base}/base`)
      .sort();
  const features = list("refs/heads/");

  // Parents before the features stacked on them, which get the base's changes through their parent.
  const configs = new Map<string, LayerConfig | StartError>();
  for (const branch of features) {
    try {
      configs.set(branch, readLayerConfig(root, branch));
    } catch (error) {
      if (!(error instanceof StartError)) throw error;
      configs.set(branch, error);
    }
  }
  const parentOf = (branch: string): string | undefined => {
    const config = configs.get(branch);
    return config === undefined || config instanceof StartError || config.parent === undefined
      ? undefined
      : `${base}/${config.parent}`;
  };
  /** What a feature gets the base's changes from, among the features: its parent, or a combination's two. */
  const builtOn = (branch: string): string[] => {
    const joined = joinedFeatures(branch.slice(base.length + 1));
    if (joined !== undefined) return joined.map((feature) => `${base}/${feature}`);
    const parent = parentOf(branch);
    return parent === undefined ? [] : [parent];
  };
  // Combinations last: they are built on features, and nothing is built on them.
  const isCombination = (branch: string) => joinedFeatures(branch.slice(base.length + 1)) !== undefined;
  const plain = features.filter((branch) => !isCombination(branch));
  const ordered = [
    ...parentsFirst(plain, new Map(plain.map((branch) => [branch, parentOf(branch)]))),
    ...features.filter(isCombination),
  ];

  // As last fetched: nothing is fetched here. dev:release asks origin itself before it tags.
  const remoteOnly = list(`refs/remotes/${REMOTE}/`).filter((branch) => !features.includes(branch));

  console.log("\n" + title(ICON.run, `Cascade ${base}/base`, plural(features.length, "feature")) + "\n");
  // One row per feature, printed as it is done; the name column fits every name.
  const widths = columnWidths(ordered.map((branch) => [ICON.ok, branch, ""]));
  const progress = (icon: string, branch: string, detail: string) => console.log(row([icon, branch, detail], widths));

  const staged: UpdateResult[] = [];
  const conflicts: UpdateResult[] = [];
  /** The features not updated, with why: the first line of the error, and what to do. */
  const notUpdated: [branch: string, why: string][] = [];
  /** The features that are merged up to what they are built on, and committed, after this run. */
  const done = new Set<string>();
  const fail = (branch: string, message: string) => {
    const [first = "", ...fix] = message.split("\n");
    progress(ICON.warn, branch, first);
    notUpdated.push([branch, [first, ...fix].join(": ")]);
  };
  for (const branch of ordered) {
    const config = configs.get(branch)!;
    if (config instanceof StartError) {
      fail(branch, config.message);
      continue;
    }
    if (config.legacy !== undefined) {
      progress(ICON.skip, branch, "legacy, skipped");
      continue;
    }
    const waiting = builtOn(branch).filter((from) => features.includes(from) && !done.has(from));
    if (waiting.length > 0) {
      // Merging them as they are now would bring in only part of the base's changes.
      progress(ICON.wait, branch, `waits for ${waiting.join(" and ")}`);
      const verb = waiting.length > 1 ? "are" : "is";
      notUpdated.push([branch, `waits for ${waiting.join(" and ")}, which ${verb} not updated: update that first`]);
      continue;
    }
    let result: UpdateResult;
    try {
      result = updateFeature(root, base, branch.slice(base.length + 1), noCommit);
    } catch (error) {
      if (!(error instanceof StartError)) throw error;
      fail(branch, error.message);
      continue;
    }
    const commits = result.steps.map((step) => step.commit?.split(" ")[0]).filter(Boolean);
    switch (result.outcome) {
      case "current":
        progress(ICON.ok, branch, "already up to date");
        done.add(branch);
        break;
      case "merged":
        progress(ICON.ok, branch, `updated (${commits.join(", ")})`);
        done.add(branch);
        break;
      case "staged":
        progress(ICON.wait, branch, "updated, staged but not committed");
        staged.push(result);
        break;
      case "conflicts": {
        const n = result.steps.at(-1)!.conflicts.length;
        progress(ICON.fail, branch, `${n} conflict${n === 1 ? "" : "s"}`);
        conflicts.push(result);
        break;
      }
    }
  }

  // The groups that need the Dev, the most urgent last, next to what to do. What went through is in the rows above.
  const lines: string[] = [""];
  if (remoteOnly.length > 0) {
    lines.push(heading(ICON.remote, `Only on ${REMOTE}`, remoteOnly.length, "cyan"), "");
    lines.push(...rows(remoteOnly.map((branch) => [branch, `pull it with npm run dev:open ${branch}`])), "");
  }
  if (staged.length > 0) {
    lines.push(heading(ICON.wait, "Staged, not committed", staged.length, "yellow"), "");
    for (const result of staged) {
      lines.push(
        ...indent([
          result.branch,
          ...indent([vscodeAnchor(result.worktree), "review, then git commit (or git merge --abort)"]),
        ]),
        "",
      );
    }
  }
  if (notUpdated.length > 0) {
    lines.push(heading(ICON.warn, "Not updated", notUpdated.length, "yellow"), "", ...rows(notUpdated), "");
  }
  if (conflicts.length > 0) {
    lines.push(heading(ICON.fail, "Conflicts", conflicts.length, "red"), "");
    for (const result of conflicts) {
      const files = result.steps.at(-1)!.conflicts;
      const fix = "fix, git add, git commit (or git merge --abort)";
      lines.push(...indent([result.branch, ...indent([...files, vscodeAnchor(result.worktree), fix])]), "");
    }
  }
  // What is left, by kind: "the 2 conflicts", "the 1 staged merge and the 1 conflict".
  const open = [
    remoteOnly.length > 0 ? plural(remoteOnly.length, "feature") + ` only on ${REMOTE}` : "",
    staged.length > 0 ? plural(staged.length, "staged merge") : "",
    notUpdated.length > 0 ? plural(notUpdated.length, "feature") + " not updated" : "",
    conflicts.length > 0 ? plural(conflicts.length, "conflict") : "",
  ].filter(Boolean);
  lines.push(
    open.length > 0
      ? next(`Fix the ${open.join(" and the ")}, then run again:`, devRun("cascade", base))
      : next("All up to date. Check, then push:", devRun("check", base)),
    "",
  );
  console.log(lines.join("\n"));
  if (notUpdated.length > 0) process.exitCode = 1;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}
