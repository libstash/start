/*
 * Checks a base (or mixin) and its features before they are pushed: each layer against the rules for layers, and
 * every pair of features for conflicts, as Users would meet them.
 *
 * Usage:
 *   npm run dev:check <base>
 *
 * 1. Rules, for the base and every feature that is not legacy, read from the branches:
 *      - start.json is valid, and a feature has its base's type;
 *      - no degit.json at the root (degit would run it on download);
 *      - a mixin holds no package.json;
 *      - a feature is merged up to its base (else Users get the wrong ancestor, see "Download" in docs/user-cli.md);
 *      - a stacked feature (start.json names a "parent") is not a mixin's, its parent is a feature here that passes
 *        these rules, leads back to no cycle, and the feature is merged up to it;
 *      - a combination (<base>/<a>+<b>) has a valid name, is not a mixin's, both its features pass these rules, and
 *        it is merged up to both;
 *      - a feature that imports another base (see "Imports" in docs/imports.md) is not a mixin's, imports a base here
 *        that is not its own nor a mixin, imports something, and links to it only as dev:link does, with valid
 *        import paths.
 *    Warnings, which do not change the exit code: a layer without a "description" in its start.json, or a feature
 *    (not a combination) whose description is the one it inherited from its base or parent; and a section of
 *    the published catalog (origin/catalog, as last fetched) that is out of date with the local branches (see
 *    "Catalog" in docs/dev.md).
 * 2. Each feature on its own, then every pair of features, is added to a new project with the User CLI from
 *    this repo's local branches, as dev:create does. A layer that stops with files to fix by hand is a conflict.
 *      - base:   create <base> --with <a>,<b>
 *      - mixin:  add <mixin>/<a>,<mixin>/<b> to an empty project, also <a>,<a>: a mixin feature can be added twice.
 *    A pair is tried in one order only, and not when one of the two already conflicts on its own, or when one
 *    is built on the other: that is the stacked feature alone, which brings its parent. Combinations are not tried
 *    alone or paired: the User CLI adds one by itself to the pair of features it joins.
 * 3. Imports: every feature that imports a base, with each feature of that base (create <base> --with
 *    <importer>,<other>/<feature>): the base's own importers, and the features of other bases that import it,
 *    as a change to it reaches their Users at once. Those of other bases are also tried alone.
 *
 * Only committed changes are checked: branches are read with git archive, not from the worktrees. The projects
 * are left in .test/check/<base>/ for inspection; the folder is wiped at the start. Nothing else is changed.
 * Exits with 1 if a rule is broken or anything conflicts.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { combinationProblem, joinedFeatures, looksLikeCombination } from "../../shared/combination.ts";
import { StartError } from "../../shared/errors.ts";
import { git, tryGit } from "../../shared/git.ts";
import {
  readImportLink,
  withImportPaths,
  type ImportConfig,
  type ImportPath,
  type LayerConfig,
} from "../../shared/layer-config.ts";
import { parentChain, parentsFirst, readLayerConfig } from "../layers.ts";
import { refExists, REMOTE, repoRoot } from "../repo.ts";
import { CATALOG_BRANCH, localSource, PUBLISHED, renderSection, sectionIn } from "./catalog.ts";

const USAGE = "usage: npm run dev:check <base>";

export default function checkCommand(args: string[]): void {
  const [base] = args;
  if (base === undefined || args.length !== 1 || base.startsWith("-") || base.includes("/")) {
    throw new StartError(USAGE);
  }

  const root = repoRoot();
  if (!refExists(root, `refs/heads/${base}/base`)) throw new StartError(`branch ${base}/base not found`);

  const problems: string[] = [];
  const warnings: string[] = [];
  const { mixin, features: passed, parents } = checkRules(root, base, problems, warnings);
  checkCatalog(root, base, warnings);
  const features = checkCombinations(root, base, checkStacked(root, base, mixin, passed, parents, problems), problems);
  const { conflicts, failures, pairs, out, record } = checkConflicts(root, base, mixin, features, parents);
  const imports = mixin ? 0 : checkImports(root, base, features, out, record);

  const combinations = features.filter((feature) => joinedFeatures(feature) !== undefined).length;
  console.log(
    `\nChecked ${base}${mixin ? " (mixin)" : ""}: ${features.length - combinations} feature(s) alone, ` +
      `${pairs} pair(s)${combinations > 0 ? `, ${combinations} combination(s) with their pair` : ""}` +
      `${imports > 0 ? `, ${imports} import run(s)` : ""}; projects in ${relative(root, out)}`,
  );
  const sections: [title: string, lines: string[]][] = [
    ["Rules broken:", problems],
    ["Warnings:", warnings],
    ["Conflicts:", conflicts],
    ["Failed:", failures],
  ];
  for (const [title, lines] of sections) {
    if (lines.length > 0) console.log(`\n${title}\n${lines.map(indent).join("\n")}`);
  }
  if (problems.length + conflicts.length + failures.length > 0) {
    process.exitCode = 1;
  } else {
    console.log("No rule broken, and every feature and pair is added without conflicts.");
  }
}

/** Step 1 of the doc comment: the rules for every layer. Returns the features that pass, and their parents. */
function checkRules(
  root: string,
  base: string,
  problems: string[],
  warnings: string[],
): { mixin: boolean; features: string[]; parents: Map<string, string | undefined> } {
  const baseBranch = `${base}/base`;
  const config = (branch: string): LayerConfig | undefined => {
    try {
      return readLayerConfig(root, branch);
    } catch (error) {
      if (!(error instanceof StartError)) throw error;
      problems.push(error.message);
      return undefined;
    }
  };
  const files = (branch: string) =>
    git(["ls-tree", "-r", "--name-only", `refs/heads/${branch}`], { cwd: root }).split("\n");

  const baseConfig = config(baseBranch);
  const mixin = baseConfig?.type === "mixin";
  const features: string[] = [];
  /** The parent of each stacked feature, by feature name. */
  const parents = new Map<string, string | undefined>();
  const branches = git(["for-each-ref", "--format=%(refname:short)", `refs/heads/${base}/`], { cwd: root })
    .split("\n")
    .filter(Boolean)
    .sort();
  for (const branch of branches) {
    const layerConfig = branch === baseBranch ? baseConfig : config(branch);
    if (layerConfig === undefined) continue;
    if (branch !== baseBranch && layerConfig.legacy !== undefined) {
      console.log(`Skipping ${branch}: legacy`);
      continue;
    }
    describedProblem(root, base, branch, layerConfig, baseConfig, warnings);
    const tree = files(branch);
    if (tree.includes("degit.json")) problems.push(`${branch}: degit.json at the root; degit would run it on download`);
    if (layerConfig.import !== undefined) {
      const problem = importProblem(root, base, branch, mixin || branch === baseBranch, layerConfig.import);
      if (problem !== undefined) {
        problems.push(`${branch}: ${problem}`);
        continue;
      }
    }
    if (mixin && tree.some((file) => file === "package.json" || file.endsWith("/package.json"))) {
      problems.push(`${branch}: a mixin must not hold a package.json`);
    }
    if (branch === baseBranch) continue;
    if (baseConfig !== undefined && layerConfig.type !== baseConfig.type) {
      problems.push(`${branch}: "type" is "${layerConfig.type}", but its base's is "${baseConfig.type}"`);
      continue;
    }
    if (!tryGit(["merge-base", "--is-ancestor", baseBranch, branch], { cwd: root }).ok) {
      problems.push(`${branch}: not merged up to ${baseBranch}; run npm run dev:update ${branch}`);
      continue; // its merges would be against the wrong ancestor
    }
    const feature = branch.slice(base.length + 1);
    if (looksLikeCombination(feature)) {
      const problem = combinationProblem(feature);
      if (problem !== undefined) {
        problems.push(`${branch}: not a valid combination name; ${problem}`);
        continue;
      }
      if (mixin) {
        problems.push(`${branch}: combinations are only for features of a base, not of a mixin`);
        continue;
      }
      // A "parent" it inherits from a stacked feature it joins is not its own.
      features.push(feature);
      parents.set(feature, undefined);
      continue;
    }
    features.push(feature);
    parents.set(feature, layerConfig.parent);
  }
  return { mixin, features, parents };
}

/**
 * Warns when a layer has no description of its own: none at all, or, for a feature that is not a combination, the
 * one it inherited unchanged from its base or parent. A combination inherits one of its features' and may keep it.
 */
function describedProblem(
  root: string,
  base: string,
  branch: string,
  config: LayerConfig,
  baseConfig: LayerConfig | undefined,
  warnings: string[],
): void {
  const fix = `set "description" in its start.json`;
  if (config.description === undefined) {
    warnings.push(`${branch}: no description for the catalog; ${fix}`);
    return;
  }
  const feature = branch.slice(base.length + 1);
  if (feature === "base" || joinedFeatures(feature) !== undefined) return;
  let builtOn = baseConfig;
  if (config.parent !== undefined) {
    try {
      builtOn = readLayerConfig(root, `${base}/${config.parent}`);
    } catch {
      return; // the parent's problems are reported for the parent
    }
  }
  if (builtOn?.description === config.description) {
    const from = config.parent === undefined ? `${base}/base` : `${base}/${config.parent}`;
    warnings.push(`${branch}: its description is the one it inherited from ${from}; ${fix}`);
  }
}

/**
 * Warns when the base's section of the published catalog (README.md on origin/catalog, as last fetched) differs
 * from what dev:catalog writes from the local branches. Nothing is fetched; without the branch, nothing is checked.
 */
function checkCatalog(root: string, base: string, warnings: string[]): void {
  const published = `${REMOTE}/${CATALOG_BRANCH}`;
  const file = tryGit(["show", `refs/remotes/${published}:${PUBLISHED}`], { cwd: root });
  if (!file.ok) return;
  const written = sectionIn(file.stdout, base);
  if (written !== renderSection(localSource(root), base)) {
    warnings.push(
      `the section of ${base} in the published catalog (${published}) is ` +
        `${written === undefined ? "missing" : "out of date"}; after pushing, run the Catalog workflow on GitHub`,
    );
  }
}

/**
 * Step 1 of the doc comment, for stacked features, parents first: one whose parent is left out is left out too, as
 * the User CLI adds the parent. Returns the features that pass, sorted.
 */
function checkStacked(
  root: string,
  base: string,
  mixin: boolean,
  passed: string[],
  parents: Map<string, string | undefined>,
  problems: string[],
): string[] {
  const features: string[] = [];
  for (const feature of parentsFirst(passed, parents)) {
    const parent = parents.get(feature);
    const branch = `${base}/${feature}`;
    if (parent === undefined) {
      features.push(feature);
    } else if (mixin) {
      problems.push(`${branch}: "parent" is not supported for mixin features`);
    } else if (parentChain(feature, parents).includes(feature)) {
      problems.push(`${branch}: its "parent" leads back to itself`);
    } else if (!refExists(root, `refs/heads/${base}/${parent}`)) {
      problems.push(`${branch}: its parent ${base}/${parent} is not a branch here`);
    } else if (!features.includes(parent)) {
      problems.push(`${branch}: its parent ${base}/${parent} is legacy or breaks a rule`);
    } else if (!tryGit(["merge-base", "--is-ancestor", `${base}/${parent}`, branch], { cwd: root }).ok) {
      problems.push(`${branch}: not merged up to its parent ${base}/${parent}; run npm run dev:update ${branch}`);
    } else {
      features.push(feature);
    }
  }
  return features.sort();
}

/**
 * Step 1 of the doc comment, for combinations: both features it joins pass the rules, and it is merged up to both.
 * Returns the features that pass, sorted.
 */
function checkCombinations(root: string, base: string, passed: string[], problems: string[]): string[] {
  return passed.filter((feature) => {
    const joined = joinedFeatures(feature);
    if (joined === undefined) return true;
    const branch = `${base}/${feature}`;
    for (const part of joined) {
      if (!refExists(root, `refs/heads/${base}/${part}`)) {
        problems.push(`${branch}: the feature ${base}/${part} it joins is not a branch here`);
        return false;
      }
      if (!passed.includes(part)) {
        problems.push(`${branch}: the feature ${base}/${part} it joins is legacy or breaks a rule`);
        return false;
      }
    }
    const behind = joined.filter(
      (part) => !tryGit(["merge-base", "--is-ancestor", `${base}/${part}`, branch], { cwd: root }).ok,
    );
    if (behind.length > 0) {
      problems.push(
        `${branch}: not merged up to ${behind.map((part) => `${base}/${part}`).join(" and ")}; ` +
          `run npm run dev:update ${branch}`,
      );
      return false;
    }
    return true;
  });
}

/**
 * Why a layer's import breaks a rule, if it does: `notAllowed` for a mixin's layer or a base, which cannot import;
 * the imported base must be a base here, not its own. Its links into that base (the paths it imports, read from
 * the branch's tree as the User CLI reads them) must be as dev:link makes them and valid together.
 */
function importProblem(
  root: string,
  base: string,
  branch: string,
  notAllowed: boolean,
  config: ImportConfig,
): string | undefined {
  const from = `${config.base}/base`;
  if (notAllowed) return `"import" is only for features of a base, not for a base or a mixin`;
  if (config.base === base) return `imports ${from}, its own base`;
  if (!refExists(root, `refs/heads/${from}`)) return `imports ${from}, which is not a branch here`;
  let type: string;
  try {
    type = readLayerConfig(root, from).type;
  } catch {
    return `imports ${from}, whose start.json is not valid`;
  }
  if (type === "mixin") return `imports ${from}, which is a mixin; only a base can be imported`;
  const paths: ImportPath[] = [];
  const wrong: string[] = [];
  for (const line of git(["ls-tree", "-r", "-z", `refs/heads/${branch}`], { cwd: root }).split("\0")) {
    const [meta = "", path] = line.split("\t");
    const [mode, , blob] = meta.split(" ");
    if (mode !== "120000" || blob === undefined || path === undefined) continue;
    const target = git(["cat-file", "blob", blob], { cwd: root });
    try {
      const entry = readImportLink(config.base, path, target, branch);
      if (entry !== undefined) paths.push(entry);
      // A link into a worktree of the imported base in another way: a feature of it (--with), or the wrong depth.
      else if (new RegExp(`^(\\.\\./)+${config.base}/`).test(target)) wrong.push(`${path} -> ${target}`);
    } catch (error) {
      if (!(error instanceof StartError)) throw error;
      return error.message.slice(`${branch}: `.length);
    }
  }
  if (wrong.length > 0) {
    return `${wrong.join(", ")} not linked as dev:link makes it; run npm run dev:link ${branch}, and commit it`;
  }
  try {
    withImportPaths(config, paths, branch);
  } catch (error) {
    if (!(error instanceof StartError)) throw error;
    return error.message.slice(`${branch}: `.length);
  }
  if (paths.length === 0 && config.json.size === 0) {
    return `imports nothing from ${from}: add links with npm run dev:link ${branch} ${from}/<path> [<path>]`;
  }
  return undefined;
}

/** Records how a run of the User CLI ended: true if it added everything; else a conflict or a failure. */
type Recorder = (name: string, project: string, result: Run) => boolean;

/** Step 2 of the doc comment: each feature on its own, then every pair, in new projects under .test/check/<base>. */
function checkConflicts(
  root: string,
  base: string,
  mixin: boolean,
  features: string[],
  parents: Map<string, string | undefined>,
): { conflicts: string[]; failures: string[]; pairs: number; out: string; record: Recorder } {
  const out = join(root, ".test", "check", base);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const conflicts: string[] = [];
  const failures: string[] = [];
  const record: Recorder = (name, project, result) => {
    if (result.status === 0) return true;
    const stopped = /^Stopped at (\S+(?: \(as \S+\))?), with \d+ file\(s\) to fix by hand:\n((?: {2}.*\n)+)/m.exec(
      result.stdout,
    );
    if (stopped === null) {
      failures.push(`${name}: the User CLI failed:\n${indent((result.stderr || result.stdout).trim())}`);
    } else {
      conflicts.push(`${name}: ${stopped[1]} conflicts, in ${relative(root, project)}:\n${stopped[2]!.trimEnd()}`);
    }
    return false;
  };
  const run = (combo: string[]): boolean => {
    const name = combo.join("+");
    const project = join(out, name);
    return record(name, project, mixin ? addMixins(root, project, base, combo) : create(root, project, base, combo));
  };

  // Combinations come with the pairs they join.
  const alone = features.filter((feature) => joinedFeatures(feature) === undefined).filter((feature) => run([feature]));
  let pairs = 0;
  for (const [i, a] of alone.entries()) {
    // A mixin feature may be added twice, so it is also paired with itself.
    for (const b of alone.slice(mixin ? i : i + 1)) {
      // A feature with one it is built on is the same project as the feature alone.
      if (parentChain(a, parents).includes(b) || parentChain(b, parents).includes(a)) continue;
      pairs++;
      run([a, b]);
    }
  }
  return { conflicts, failures, pairs, out, record };
}

/**
 * Step 3 of the doc comment: every feature that imports a base, with each feature of that base. `features` are
 * those of `base` that passed the rules. Returns the number of runs.
 */
function checkImports(root: string, base: string, features: string[], out: string, record: Recorder): number {
  const importers: { base: string; feature: string; imported: string }[] = [];
  for (const feature of features) {
    const config = readLayerConfig(root, `${base}/${feature}`).import;
    if (config !== undefined) importers.push({ base, feature, imported: config.base });
  }
  // Features of other bases that import this one; only read, not checked against the rules.
  for (const branch of localBranches(root)) {
    const [other, feature] = branch.split("/") as [string, string];
    if (other === base || feature === "base") continue;
    const config = configOf(root, branch);
    if (config?.import?.base === base && config.legacy === undefined)
      importers.push({ base: other, feature, imported: base });
  }

  let runs = 0;
  for (const importer of importers) {
    const name = `${importer.base}.${importer.feature}`;
    if (importer.base !== base) {
      runs++;
      record(name, join(out, name), create(root, join(out, name), importer.base, [importer.feature]));
    }
    const others = importer.imported === base ? features : featuresOf(root, importer.imported);
    for (const other of others.filter((feature) => joinedFeatures(feature) === undefined)) {
      const pair = `${name}+${importer.imported}.${other}`;
      runs++;
      record(
        pair,
        join(out, pair),
        create(root, join(out, pair), importer.base, [importer.feature, `${importer.imported}/${other}`]),
      );
    }
  }
  return runs;
}

/** Every local layer branch, <base>/<layer>. */
function localBranches(root: string): string[] {
  return git(["for-each-ref", "--format=%(refname:short)", "refs/heads/"], { cwd: root })
    .split("\n")
    .filter((branch) => branch.split("/").length === 2);
}

/** A branch's start.json, or undefined when it is not valid. */
function configOf(root: string, branch: string): LayerConfig | undefined {
  try {
    return readLayerConfig(root, branch);
  } catch (error) {
    if (error instanceof StartError) return undefined;
    throw error;
  }
}

/** The features of another base that are not legacy, by name, sorted; combinations left out. */
function featuresOf(root: string, base: string): string[] {
  return localBranches(root)
    .filter((branch) => branch.startsWith(`${base}/`) && branch !== `${base}/base`)
    .filter((branch) => configOf(root, branch)?.legacy === undefined)
    .map((branch) => branch.slice(base.length + 1))
    .filter((feature) => joinedFeatures(feature) === undefined)
    .sort();
}

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

function userCli(root: string, args: string[], cwd: string): Run {
  const result = spawnSync(process.execPath, [join(root, "src", "start.ts"), ...args, "--repo", root], {
    cwd,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  if (result.error) throw new StartError(`cannot run the User CLI: ${result.error.message}`);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** create <base> --with <features>, into a new project. */
function create(root: string, project: string, base: string, features: string[]): Run {
  return userCli(root, ["create", base, project, "--with", features.join(",")], root);
}

/** A mixin cannot start a project: its features are added to an empty one, of a base that is never downloaded. */
function addMixins(root: string, project: string, mixin: string, features: string[]): Run {
  mkdirSync(project, { recursive: true });
  const base = mixin === "project" ? "app" : "project";
  writeFileSync(join(project, "start.json"), JSON.stringify({ layers: [`${base}/base`] }, null, 2) + "\n");
  return userCli(root, ["add", features.map((feature) => `${mixin}/${feature}`).join(",")], project);
}

function indent(text: string): string {
  return text
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
}
