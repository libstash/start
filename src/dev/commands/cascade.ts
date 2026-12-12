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
 * It ends with one line per feature, and exits with 1 if any could not be updated.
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
import { parentsFirst, readLayerConfig } from "../layers.ts";
import { localOrRemote, REMOTE, repoRoot } from "../repo.ts";
import { noCommitFlag, updateFeature } from "./update.ts";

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
  if (features.length === 0) console.log(`${base} has no features here.`);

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

  const summary: [branch: string, outcome: string][] = [];
  /** The features that are merged up to what they are built on, and committed, after this run. */
  const done = new Set<string>();
  let failed = false;
  for (const branch of ordered) {
    const config = configs.get(branch)!;
    if (config instanceof StartError) {
      summary.push([branch, `NOT UPDATED: ${config.message}`]);
      failed = true;
      continue;
    }
    if (config.legacy !== undefined) {
      summary.push([branch, "skipped: legacy"]);
      continue;
    }
    const waiting = builtOn(branch).filter((from) => features.includes(from) && !done.has(from));
    if (waiting.length > 0) {
      // Merging them as they are now would bring in only part of the base's changes.
      const what = !isCombination(branch) ? "its parent" : waiting.length > 1 ? "its features" : "its feature";
      const verb = waiting.length > 1 ? "are" : "is";
      summary.push([
        branch,
        `NOT UPDATED: ${what} ${waiting.join(" and ")} ${verb} not updated; update that first, then this one`,
      ]);
      failed = true;
      continue;
    }
    console.log(`\n--- ${branch}`);
    try {
      const outcome = updateFeature(root, base, branch.slice(base.length + 1), noCommit);
      if (outcome === "current" || outcome === "merged") done.add(branch);
      summary.push([
        branch,
        {
          current: "already up to date",
          merged: "updated",
          staged: "updated, staged but not committed",
          conflicts: "conflicts left to resolve",
        }[outcome],
      ]);
    } catch (error) {
      if (!(error instanceof StartError)) throw error;
      console.log(`not updated: ${error.message}`);
      summary.push([branch, `NOT UPDATED: ${error.message}`]);
      failed = true;
    }
  }

  // As last fetched: nothing is fetched here. dev:release asks origin itself before it tags.
  const remoteOnly = list(`refs/remotes/${REMOTE}/`).filter((branch) => !features.includes(branch));
  for (const branch of remoteOnly) {
    summary.push([branch, `not here, only on ${REMOTE}: pull it with npm run dev:open ${branch}, then update it`]);
  }

  if (summary.length > 0) {
    const width = Math.max(...summary.map(([branch]) => branch.length));
    console.log(`\nCascade of ${base}/base:`);
    for (const [branch, outcome] of summary) console.log(`  ${branch.padEnd(width)}  ${outcome}`);
  }
  if (failed) process.exitCode = 1;
}
