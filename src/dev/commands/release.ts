/*
 * Prepares a release of a base (or mixin) with its features, or of one feature: checks that everything is
 * committed and that the release is not empty, then tags the branches locally with the next version. Nothing is
 * pushed; it prints the git push for the Dev to run. See "Releasing" in docs/versioning.md.
 *
 * Usage:
 *   npm run dev:release <base> [minor|major]   the base and every feature of it that is not legacy, all at the
 *                                             next x.y.0 (default: minor; the first release is 1.0.0)
 *   npm run dev:release <base>/<feature>       one feature, at the next patch on top of the latest base release
 *
 * Stacked features (start.json names a "parent") and combinations (<base>/<a>+<b>) have no releases yet: a base
 * release skips them, and they cannot be released on their own.
 *
 * Tags are lightweight, <branch>@<version>, e.g. solid/base@1.2.0 and solid/tailwindcss@1.2.3. A feature tag
 * x.y.z is always built on the base tag x.y.0, which the User CLI uses as its ancestor.
 *
 * State-changing commands, as run by hand from the repo root:
 *
 *   git fetch --quiet --tags origin          # only if origin exists; read-only
 *   git tag <branch>@<version> <branch>      # for each branch: the base and its features, or the one feature
 *   # then, by hand: git push --atomic origin <branch>... <tag>...
 */
import { existsSync } from "node:fs";
import { relative } from "node:path";
import { joinedFeatures } from "../../shared/combination.ts";
import { StartError } from "../../shared/errors.ts";
import { git, tryGit } from "../../shared/git.ts";
import { formatVersion, latestVersion, type Version } from "../../shared/version.ts";
import { parseLayerName, readLayerConfig } from "../layers.ts";
import { findWorktree, hasChanges, hasRemote, mergeInProgress, refExists, REMOTE, repoRoot } from "../repo.ts";

const USAGE = "usage: npm run dev:release <base> [minor|major] | <base>/<feature>";

export default function releaseCommand(args: string[]): void {
  const [name, bump, ...rest] = args;
  if (name === undefined || name.startsWith("-") || rest.length > 0) throw new StartError(USAGE);
  const { base, feature } = parseLayerName(name, USAGE);
  if (feature !== "base" && bump !== undefined) {
    throw new StartError(`a feature release is always the next patch; ${bump} is only for a base\n${USAGE}`);
  }
  if (bump !== undefined && bump !== "minor" && bump !== "major")
    throw new StartError(`unknown bump "${bump}"\n${USAGE}`);

  const root = repoRoot();
  const ctx = new Context(root);
  const baseBranch = `${base}/base`;
  if (!ctx.hasBranch(baseBranch)) throw new StartError(`branch ${baseBranch} not found`);
  if (feature !== "base" && !ctx.hasBranch(name)) throw new StartError(`branch ${name} not found`);
  // Read-only: the tags already published, so the next number counts them too. Nothing is pushed.
  const withRemote = hasRemote(root);
  if (withRemote) {
    const fetched = tryGit(["fetch", "--quiet", "--tags", REMOTE], { cwd: root });
    if (!fetched.ok) console.log(`Warning: cannot fetch the tags from ${REMOTE}; using the local tags only`);
  }
  const baseTag = ctx.latest(baseBranch);

  const tags =
    feature === "base"
      ? baseReleaseTags(ctx, base, baseTag, bump ?? "minor", withRemote)
      : featureReleaseTags(ctx, base, name, baseTag);

  for (const [, tag] of tags) {
    if (ctx.hasTag(tag)) throw new StartError(`tag ${tag} already exists`);
  }

  for (const [branch, tag] of tags) git(["tag", tag, branch], { cwd: root });

  const branches = tags.map(([branch]) => branch);
  const names = tags.map(([, tag]) => tag);
  console.log(`Tagged locally (nothing was pushed):
${tags.map(([branch, tag]) => `  ${tag}  (${git(["log", "-1", "--format=%h %s", branch], { cwd: root })})`).join("\n")}

Next step, to publish the release (the branches and their tags, all or nothing):
  git push --atomic ${REMOTE} ${[...branches, ...names].join(" ")}

To undo instead: git tag -d ${names.join(" ")}`);
}

/** What a base release tags: the base and every feature that is not legacy or stacked, at the next x.y.0. */
function baseReleaseTags(
  ctx: Context,
  base: string,
  baseTag: Release | undefined,
  bump: "minor" | "major",
  withRemote: boolean,
): Tag[] {
  const baseBranch = `${base}/base`;
  ctx.checkWorktree(baseBranch);
  const version = nextBaseVersion(baseTag?.version, bump);
  if (baseTag !== undefined && ctx.commit(baseBranch) === ctx.commit(baseTag.tag)) {
    throw new StartError(
      `${baseBranch} has no changes since ${baseTag.tag}; release a changed feature with ` +
        `npm run dev:release ${base}/<feature>`,
    );
  }
  // A feature that is only on origin (never pulled, or removed here by dev:clear) would get no tag, and Users
  // of this release could not add it.
  const remoteOnly = withRemote ? ctx.remoteOnlyFeatures(base) : [];
  if (remoteOnly.length > 0) {
    throw new StartError(
      `these features of ${base} are on ${REMOTE} but not here, so they would be left out of the release; ` +
        `pull each with npm run dev:open, update it, then release again:\n` +
        remoteOnly.map((branch) => `  ${branch}`).join("\n"),
    );
  }
  const features: string[] = [];
  const behind: string[] = [];
  for (const branch of ctx.features(base)) {
    if (joinedFeatures(branch.slice(base.length + 1)) !== undefined) {
      console.log(`Skipping ${branch}: a combination; such layers have no releases yet`);
      continue;
    }
    const config = readLayerConfig(ctx.root, branch);
    if (config.legacy !== undefined) {
      console.log(`Skipping ${branch}: legacy`);
      continue;
    }
    if (config.parent !== undefined) {
      console.log(`Skipping ${branch}: built on ${base}/${config.parent}; such features have no releases yet`);
      continue;
    }
    ctx.checkWorktree(branch);
    if (!tryGit(["merge-base", "--is-ancestor", baseBranch, branch], { cwd: ctx.root }).ok) behind.push(branch);
    features.push(branch);
  }
  if (behind.length > 0) {
    throw new StartError(
      `not merged up to ${baseBranch}; run npm run dev:update for each, then release again:\n` +
        behind.map((branch) => `  ${branch}`).join("\n"),
    );
  }
  return [baseBranch, ...features].map((branch) => [branch, `${branch}@${formatVersion(version)}`]);
}

/** What a feature release tags: the feature, at the next patch of the latest base release. */
function featureReleaseTags(ctx: Context, base: string, name: string, baseTag: Release | undefined): Tag[] {
  const baseBranch = `${base}/base`;
  if (joinedFeatures(name.slice(base.length + 1)) !== undefined) {
    throw new StartError(`${name} is a combination; such layers have no releases yet, Users get them from the tip`);
  }
  const parent = ctx.parent(name);
  if (parent !== undefined) {
    throw new StartError(
      `${name} is built on ${base}/${parent}; such features have no releases yet, Users get them from the tip`,
    );
  }
  ctx.checkWorktree(name);
  if (baseTag === undefined) {
    throw new StartError(`${baseBranch} has no release yet; release it first, with npm run dev:release ${base}`);
  }
  // The feature must be built exactly on the latest base release: merged up to it, and holding no later base
  // commits, as the User CLI takes <base>/base@x.y.0 as the ancestor of every x.y.z.
  const baseCommit = ctx.commit(baseTag.tag);
  if (!tryGit(["merge-base", "--is-ancestor", baseTag.tag, name], { cwd: ctx.root }).ok) {
    throw new StartError(
      `${name} is not merged up to ${baseTag.tag}; run npm run dev:update ${name} first` +
        (ctx.commit(baseBranch) === baseCommit
          ? ""
          : `, then release ${baseBranch} (it has changes since ${baseTag.tag})`),
    );
  }
  if (git(["merge-base", name, baseBranch], { cwd: ctx.root }) !== baseCommit) {
    throw new StartError(
      `${name} holds changes of ${baseBranch} that are not released yet; release the base ` +
        `first, with npm run dev:release ${base}`,
    );
  }
  const last = ctx.latest(name, baseTag.version);
  if (last !== undefined && ctx.commit(last.tag) === ctx.commit(name)) {
    throw new StartError(`${name} has no changes since ${last.tag}`);
  }
  const version = last === undefined ? baseTag.version : { ...last.version, patch: last.version.patch + 1 };
  return [[name, `${name}@${formatVersion(version)}`]];
}

/** The next base version: minor or major, never a patch. The first release is 1.0.0. */
function nextBaseVersion(latest: Version | undefined, bump: "minor" | "major"): Version {
  if (latest === undefined) return { major: 1, minor: 0, patch: 0 };
  return bump === "major"
    ? { major: latest.major + 1, minor: 0, patch: 0 }
    : { major: latest.major, minor: latest.minor + 1, patch: 0 };
}

/** A release tag, e.g. solid/base@1.2.0, with its version. */
type Release = { tag: string; version: Version };

/** A tag to create: the branch it points to, and its name. */
type Tag = [branch: string, tag: string];

/** git lookups in the repo, from its root. */
class Context {
  readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  hasBranch(branch: string): boolean {
    return refExists(this.root, `refs/heads/${branch}`);
  }

  hasTag(tag: string): boolean {
    return refExists(this.root, `refs/tags/${tag}`);
  }

  commit(ref: string): string {
    return git(["rev-parse", `${ref}^{commit}`], { cwd: this.root });
  }

  /** The other branches <base>/<feature>, sorted. */
  features(base: string): string[] {
    return git(["for-each-ref", "--format=%(refname:short)", `refs/heads/${base}/`], { cwd: this.root })
      .split("\n")
      .filter((branch) => branch !== "" && branch !== `${base}/base`)
      .sort();
  }

  /**
   * The highest release tag <branch>@x.y.z, prereleases left out; with `within`, only those of its major.minor.
   */
  latest(branch: string, within?: Version): Release | undefined {
    const prefix = `${branch}@`;
    const tags = git(["tag", "--list", `${prefix}*`], { cwd: this.root }).split("\n");
    const version = latestVersion(
      tags.map((tag) => tag.slice(prefix.length)),
      within,
    );
    return version && { tag: `${prefix}${formatVersion(version)}`, version };
  }

  /**
   * The features <base>/<feature> that origin has and this repo does not, legacy and stacked ones left out. Asks origin itself
   * (git ls-remote), as origin/* refs may be stale; if origin cannot be reached, it warns and returns none.
   */
  remoteOnlyFeatures(base: string): string[] {
    const listed = tryGit(["ls-remote", "--heads", REMOTE, `refs/heads/${base}/*`], { cwd: this.root });
    if (!listed.ok) {
      console.log(`Warning: cannot list the branches on ${REMOTE}; features that are only there are not checked`);
      return [];
    }
    return (
      listed.stdout
        .split("\n")
        .filter(Boolean)
        .map((line) => line.slice(line.indexOf("refs/heads/") + "refs/heads/".length))
        .filter((branch) => branch !== `${base}/base` && !this.hasBranch(branch))
        // Combinations are not part of a base release.
        .filter((branch) => joinedFeatures(branch.slice(base.length + 1)) === undefined)
        .filter((branch) => {
          // Legacy and stacked features are not part of a base release.
          const config = readLayerConfig(this.root, branch, `refs/remotes/${REMOTE}/${branch}`);
          return config.legacy === undefined && config.parent === undefined;
        })
        .sort()
    );
  }

  /** The feature a stacked feature is built on, from "parent" in the branch's start.json. */
  parent(branch: string): string | undefined {
    return readLayerConfig(this.root, branch).parent;
  }

  /** A branch's worktree, if it has one, must hold no uncommitted changes and no merge in progress. */
  checkWorktree(branch: string): void {
    const worktree = findWorktree(this.root, branch);
    if (worktree === undefined || !existsSync(worktree)) return;
    const path = relative(this.root, worktree);
    if (mergeInProgress(worktree)) {
      throw new StartError(`a merge is in progress in ${path}; finish it with git commit, or git merge --abort`);
    }
    if (hasChanges(worktree)) {
      throw new StartError(`worktree ${path} has uncommitted changes; commit or stash them first`);
    }
  }
}
