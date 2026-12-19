/*
 * The only place that downloads releases. Everything else gets a folder of files back.
 *
 * Remote repos are downloaded with degit (see "Download" in docs/user-cli.md), or with a shallow git fetch in git mode.
 * A repo given as a local folder is read with git archive instead, so a Dev can try the User CLI against local
 * branches before pushing.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import degit from "degit";
import { joinedFeatures } from "../shared/combination.ts";
import { StartError } from "../shared/errors.ts";
import { git, tryGit } from "../shared/git.ts";
import { LAYER_CONFIG } from "../shared/layer-config.ts";
import { ICON, item, style } from "../shared/output.ts";

export interface FetchOptions {
  /** tar (default): degit downloads the tarball. git: a shallow fetch with the User's own git and credentials. */
  mode?: "tar" | "git";
  /** Only use degit's cache; never hit the network. Tar mode only. */
  offline?: boolean;
  verbose?: boolean;
}

/**
 * Downloads a snapshot of `ref` from `repo` into `dest`, which must not exist yet or be empty.
 * `repo` is anything degit accepts (`user/repo`, `https://github.com/user/repo`, `git@github.com:user/repo`),
 * or a path to a local git repo.
 */
export async function fetchRelease(repo: string, ref: string, dest: string, options: FetchOptions = {}): Promise<void> {
  if (isLocalRepo(repo)) {
    fetchLocal(repo, ref, dest);
  } else if (options.mode === "git") {
    // Not degit's own git mode: it clones the default branch with --depth 1 and then checks out the ref's hash,
    // which fails for any tag that is not the tip of the default branch.
    fetchGitShallow(gitUrl(repo), ref, dest);
  } else {
    await fetchDegit(repo, ref, dest, options);
  }
}

/**
 * The text of a layer's start.json at `ref` (a branch or a tag, e.g. solid/base or solid/base@1.2.0), without the
 * rest of the layer; undefined when the layer has none. For the notes of the layers a project already has.
 *   - a local repo: git show;
 *   - GitHub in tar mode: the file alone, from raw.githubusercontent.com (rawConfigUrl());
 *   - anything else (git mode, other sites, offline): the layer's download into `scratch`, as fetchRelease() makes
 *     it (offline: from degit's cache only).
 * Fails with a StartError when it cannot be read.
 */
export async function fetchLayerConfig(
  repo: string,
  ref: string,
  scratch: string,
  options: FetchOptions = {},
): Promise<string | undefined> {
  if (isLocalRepo(repo)) {
    if (!tryGit(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: repo }).ok) {
      throw new StartError(`ref ${ref} not found in ${repo}`);
    }
    const shown = tryGit(["show", `${ref}:${LAYER_CONFIG}`], { cwd: repo });
    return shown.ok ? shown.stdout : undefined;
  }
  const url = options.mode === "git" || options.offline ? undefined : rawConfigUrl(repo, ref);
  if (url !== undefined) {
    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    } catch (error) {
      throw new StartError(`cannot read ${LAYER_CONFIG} of ${ref}: ${(error as Error).message}`);
    }
    if (response.status === 404) return undefined;
    if (!response.ok) throw new StartError(`cannot read ${LAYER_CONFIG} of ${ref}: HTTP ${response.status}`);
    return await response.text();
  }
  await fetchRelease(repo, ref, scratch, options);
  const path = join(scratch, LAYER_CONFIG);
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

/**
 * The URL of a layer's start.json on raw.githubusercontent.com, for a repo on GitHub; undefined for any other site.
 * The full refs/heads/ or refs/tags/ form, as the names of layers hold a "/": a release (<layer>@<version>) is a tag,
 * anything else a branch.
 */
export function rawConfigUrl(repo: string, ref: string): string | undefined {
  const github = githubRepo(repo);
  if (github === undefined) return undefined;
  // Names and versions are checked by NAME and VERSION, so a ref needs no escaping; "+" and "@" are fine as they are.
  const kind = ref.includes("@") ? "tags" : "heads";
  return `https://raw.githubusercontent.com/${github.user}/${github.name}/refs/${kind}/${ref}/${LAYER_CONFIG}`;
}

/** The user and repo of a repo on GitHub, given as shorthand, an https:// URL or an SSH URL; undefined otherwise. */
function githubRepo(repo: string): { user: string; name: string } | undefined {
  if (isUrl(repo)) {
    const match = /^(?:https:\/\/|ssh:\/\/git@|git@)github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(repo);
    return match === null ? undefined : { user: match[1]!, name: match[2]! };
  }
  try {
    const { host, user, name } = parseShorthand(repo);
    return host === "github.com" ? { user, name } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The release versions of a layer `<base>/<layer>`: the x.y.z of every tag `<base>/<layer>@x.y.z` in `repo`, read
 * with git ls-remote (or git tag for a local repo). undefined when offline, as only degit's cache may be used then.
 */
export function listReleases(repo: string, name: string, options: FetchOptions = {}): string[] | undefined {
  const prefix = `${name}@`;
  if (isLocalRepo(repo)) {
    return git(["tag", "--list", `${prefix}*`], { cwd: repo })
      .split("\n")
      .filter(Boolean)
      .map((tag) => tag.slice(prefix.length));
  }
  if (options.offline) return undefined;
  // git mode uses the User's credentials, as for the download; tar mode needs none, so https for a shorthand.
  const url = options.mode === "git" ? gitUrl(repo) : httpsUrl(repo);
  const listed = tryGit(["ls-remote", "--tags", "--refs", url, `refs/tags/${prefix}*`]);
  if (!listed.ok) throw new StartError(`cannot list the releases of ${name} in ${repo}: ${listed.stderr}`);
  return listed.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => line.slice(line.indexOf(`refs/tags/${prefix}`) + `refs/tags/${prefix}`.length));
}

/**
 * The combinations of a base in `repo`: the <a>+<b> of every branch <base>/<a>+<b>, read with git ls-remote (or
 * git for-each-ref for a local repo). Branches whose name is not a valid combination's are left out. undefined
 * when offline, as only degit's cache may be used then.
 */
export function listCombinations(repo: string, base: string, options: FetchOptions = {}): string[] | undefined {
  const prefix = `refs/heads/${base}/`;
  let refs: string[];
  if (isLocalRepo(repo)) {
    refs = git(["for-each-ref", "--format=%(refname)", prefix], { cwd: repo }).split("\n");
  } else {
    if (options.offline) return undefined;
    const url = options.mode === "git" ? gitUrl(repo) : httpsUrl(repo);
    const listed = tryGit(["ls-remote", "--heads", url, `${prefix}*`]);
    if (!listed.ok) throw new StartError(`cannot list the branches of ${base} in ${repo}: ${listed.stderr}`);
    refs = listed.stdout.split("\n").map((line) => line.slice(line.indexOf("\t") + 1));
  }
  return refs
    .filter((ref) => ref.startsWith(prefix))
    .map((ref) => ref.slice(prefix.length))
    .filter((name) => joinedFeatures(name) !== undefined)
    .sort();
}

async function fetchDegit(repo: string, ref: string, dest: string, options: FetchOptions): Promise<void> {
  // Never pass force: it allows extracting into a folder that is not empty.
  const emitter = degit(`${repo}#${ref}`, {
    mode: "tar",
    cache: options.offline ?? false,
    verbose: options.verbose ?? false,
  });
  // degit only emits events; nothing is printed unless they are listened to.
  emitter.on("warn", (event) => console.error(item(ICON.warn, event.message, "yellow")));
  if (options.verbose) emitter.on("info", (event) => console.error(style.dim(`   ${event.message}`)));
  try {
    await emitter.clone(dest);
  } catch (error) {
    throw new StartError(`cannot download ${ref} from ${repo}: ${(error as Error).message}`);
  }
}

/** A snapshot of a local branch, tag or commit; the same files git's tarball would give. */
function fetchLocal(repo: string, ref: string, dest: string): void {
  if (!tryGit(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: repo }).ok) {
    throw new StartError(`ref ${ref} not found in ${repo}`);
  }
  mkdirSync(dest, { recursive: true });
  const archive = spawnSync("git", ["archive", "--format=tar", ref], { cwd: repo, maxBuffer: 1 << 30 });
  if (archive.status !== 0) throw new StartError(`git archive ${ref} failed: ${archive.stderr}`);
  const extract = spawnSync("tar", ["-x", "-C", dest], { input: archive.stdout });
  if (extract.error) throw new StartError(`cannot run tar: ${extract.error.message}`);
  if (extract.status !== 0) throw new StartError(`extracting ${ref} failed: ${extract.stderr}`);
}

/** A shallow fetch of one ref, without its .git folder: the same files as the tarball. */
function fetchGitShallow(url: string, ref: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  git(["init", "--quiet"], { cwd: dest });
  git(["fetch", "--quiet", "--depth", "1", url, ref], { cwd: dest });
  git(["checkout", "--quiet", "FETCH_HEAD"], { cwd: dest });
  rmSync(`${dest}/.git`, { recursive: true, force: true });
}

/** The URL for git mode: an https:// or git@ URL as given; shorthand (`[site:]user/repo`) as SSH. */
function gitUrl(repo: string): string {
  if (isUrl(repo)) return repo;
  const { host, user, name } = parseShorthand(repo);
  return `git@${host}:${user}/${name}`;
}

/** The URL for tar mode, which needs no credentials: an https:// or git@ URL as given; shorthand as https. */
function httpsUrl(repo: string): string {
  if (isUrl(repo)) return repo;
  const { host, user, name } = parseShorthand(repo);
  return `https://${host}/${user}/${name}`;
}

/** A `--repo` that is an existing folder is read with `git archive` and `git tag`, never downloaded. */
function isLocalRepo(repo: string): boolean {
  return existsSync(repo) && statSync(repo).isDirectory();
}

function isUrl(repo: string): boolean {
  return /^(https|ssh):\/\//.test(repo) || /^git@/.test(repo);
}

/** `[site:]user/repo`, as degit takes it; the site defaults to github. */
function parseShorthand(repo: string): { host: string; user: string; name: string } {
  const match = /^(?:([^:/]+):)?([^/\s]+)\/([^/\s]+)$/.exec(repo);
  if (!match) throw new StartError(`cannot parse repo ${repo}`);
  const [, site = "github", user, name] = match as unknown as [string, string | undefined, string, string];
  return { host: site.includes(".") ? site : `${site}.com`, user, name };
}
