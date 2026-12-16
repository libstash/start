/*
 * Shared helpers for the tests: a throwaway repo per test file, and ways to run the Dev and User commands in it.
 *
 * Each test file calls new Sandbox("<name>"), which makes .test/run/<name>/repo: a new git repo holding a copy of
 * this working tree (including uncommitted changes), with node_modules linked in. The test layers (test/*,
 * test-mixin/*) are branches of that repo only, so the tests never touch this repo's branches or worktrees.
 * .test/run/<name> is wiped when the file starts and kept afterwards, for inspection.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { afterEach } from "node:test";

// The tests are synchronous (spawnSync), so without a turn of the event loop between them the reporter writes
// nothing until the whole describe() has finished. Give it one after each test, so each result shows as it comes.
afterEach(() => new Promise((resolve) => setImmediate(resolve)));

/** The working copy under test. */
export const ROOT = dirname(import.meta.dirname);

// A fixed git identity for every commit the tests make, and no user or system git config (rerere, hooks,
// merge.conflictStyle, ...) to change what git does. Child processes inherit these.
Object.assign(process.env, {
  GIT_AUTHOR_NAME: "sk-test",
  GIT_AUTHOR_EMAIL: "sk-test@example.invalid",
  GIT_COMMITTER_NAME: "sk-test",
  GIT_COMMITTER_EMAIL: "sk-test@example.invalid",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
});
// Nor the Dev's own settings: DEV_VSCODE_REMOTE would change every vscode:// link, START_REPO the default repo,
// and GIT_COMMITTER_DATE (set to "never" for Claude in .claude/settings.json) would make every commit fail.
delete process.env.DEV_VSCODE_REMOTE;
delete process.env.START_REPO;
delete process.env.GIT_COMMITTER_DATE;
// Nor git config passed in the environment, which GIT_CONFIG_GLOBAL does not keep out: e.g. a wrapper that runs node
// in Docker and passes the host's signing settings (tag.gpgsign makes every git tag ask for a message).
for (const name of Object.keys(process.env)) {
  if (/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$/.test(name)) delete process.env[name];
}
// Plain text, as the tests compare it: node --test on a terminal sets FORCE_COLOR for the test files, and the
// commands they run would inherit it (src/shared/output.ts styles with node:util styleText).
delete process.env.FORCE_COLOR;
delete process.env.FORCE_HYPERLINK; // links in full, as on a pipe
process.env.NO_COLOR = "1";

export interface Result {
  status: number | null;
  stdout: string;
  stderr: string;
  /** stdout and stderr together, for messages that may go to either. */
  out: string;
}

/** Runs a command and returns its outcome, also when it fails. `env` is added to (or overrides) process.env. */
export function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = {}): Result {
  const r = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, ...env } });
  if (r.error) throw r.error;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout + r.stderr };
}

/** Asserts exit 0, showing the output when it is not. */
export function ok(r: Result): Result {
  assert.equal(r.status, 0, `exit ${r.status}\n${r.out}`);
  return r;
}

/** Asserts exit 1 and that the output matches. */
export function fails(r: Result, message: RegExp | string): Result {
  assert.equal(r.status, 1, `exit ${r.status}\n${r.out}`);
  if (typeof message === "string") assert.ok(r.out.includes(message), `expected "${message}" in:\n${r.out}`);
  else assert.match(r.out, message);
  return r;
}

/** Asserts that the output has the text. */
export function has(r: Result | string, text: string): void {
  const out = typeof r === "string" ? r : r.out;
  assert.ok(out.includes(text), `expected "${text}" in:\n${out}`);
}

export function read(path: string): string {
  return readFileSync(path, "utf8");
}

/** Writes a file, creating its parent folders. */
export function write(path: string, content: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

export function readJson(path: string): any {
  return JSON.parse(read(path));
}

/** Number of times text appears in s. */
export function count(s: string, text: string): number {
  return s.split(text).length - 1;
}

/** Every file under dir, relative and sorted; .git is left out. */
export function files(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      if (name === ".git") continue;
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(dir, p));
    }
  };
  walk(dir);
  return out.sort();
}

/** Asserts that two folders hold the same files with the same contents (.git left out). */
export function sameDirs(a: string, b: string): void {
  const r = run("diff", ["-r", "-x", ".git", a, b], ROOT);
  assert.equal(r.status, 0, `folders differ:\n${r.out}`);
}

/**
 * The file actions printed for each layer added, e.g. [{ layer: "test/feature-1", entries: ["write package.json",
 * ...] }], from blocks such as "✅ Added test/feature-1 · 2 files" (or "❌ Added … with
 * conflicts · …"), an empty line, then a row per file. Notes after the
 * path are left out of entries; check them in the output itself.
 */
export function added(out: string): { layer: string; entries: string[] }[] {
  const blocks: { layer: string; entries: string[] }[] = [];
  let current: { layer: string; entries: string[] } | undefined;
  for (const line of out.split("\n")) {
    const head =
      /^\S+ +(?:Added|Would add) (\S+)(?: \(as \S+\))?(?: with (?:conflicts|files to fix))? · (?:\d+ files?|no file changes)$/.exec(
        line,
      );
    if (head) blocks.push((current = { layer: head[1]!, entries: [] }));
    else if (current && /^ {3}\S/.test(line)) {
      const [action, path] = line.trim().split(/\s+/);
      current.entries.push(`${action} ${path}`);
    } else if (current && line === "" && current.entries.length === 0)
      continue; // after the heading
    else current = undefined; // any other line ends the block
  }
  return blocks;
}

/** The entries of the only block for layer. */
export function addedFor(out: string, layer: string): string[] {
  const blocks = added(out).filter((b) => b.layer === layer);
  assert.equal(blocks.length, 1, `expected one "Added ${layer}" block in:\n${out}`);
  return blocks[0]!.entries;
}

export class Sandbox {
  /** .test/run/<name>: everything this test file makes. */
  readonly dir: string;
  /** The throwaway repo; the commands under test run from its copy of src/. */
  readonly repo: string;
  /** Folder for the User projects, one per case. */
  readonly cases: string;

  constructor(name: string) {
    this.dir = join(ROOT, ".test", "run", name);
    this.repo = join(this.dir, "repo");
    this.cases = join(this.dir, "cases");
    // A run stopped in the middle of a case that makes a folder read-only (c65b) leaves it so: writable again first.
    if (existsSync(this.dir)) run("chmod", ["-R", "u+w", this.dir], ROOT);
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(this.repo, { recursive: true });
    mkdirSync(this.cases);

    // A copy of the working tree: tracked and untracked files, without ignored ones.
    const list = this.gitIn(ROOT, "ls-files", "-z", "--cached", "--others", "--exclude-standard");
    for (const file of list.split("\0").filter(Boolean)) {
      const from = join(ROOT, file);
      const to = join(this.repo, file);
      const stat = lstatSync(from, { throwIfNoEntry: false });
      if (!stat) continue; // deleted but not yet committed
      if (stat.isSymbolicLink()) {
        // Copied as written (../../.env), also when it points to nothing, as compose/*/.env does without the
        // root .env (in CI). cpSync would follow it, and fail.
        mkdirSync(dirname(to), { recursive: true });
        symlinkSync(readlinkSync(from), to);
      } else {
        cpSync(from, to, { recursive: true });
      }
    }
    symlinkSync(join(ROOT, "node_modules"), join(this.repo, "node_modules"));
    this.gitIn(this.repo, "init", "--quiet", "--initial-branch=main");
    this.snap(this.repo, "snapshot of the working tree");
  }

  /** A case's project folder, e.g. project("c10"). */
  project(name: string): string {
    return join(this.cases, name);
  }

  /** A layer's worktree, e.g. worktree("test/base"). */
  worktree(branch: string): string {
    return join(this.repo, ".worktrees", branch);
  }

  /** The Dev commands: node src/dev/index.ts <command> ..., as npm run dev:<command> runs it. */
  dev(...args: string[]): Result {
    return this.devEnv({}, ...args);
  }

  /** dev(), with extra environment variables, e.g. the npm_config_* npm sets for flags given without --. */
  devEnv(env: NodeJS.ProcessEnv, ...args: string[]): Result {
    return run(process.execPath, [join(this.repo, "src", "dev", "index.ts"), ...args], this.repo, env);
  }

  /** npx @libstash/start <args>, from source, against the throwaway repo. */
  sk(...args: string[]): Result {
    return run(process.execPath, [join(this.repo, "src", "start.ts"), ...args, "--repo", this.repo], this.repo);
  }

  /** npx @libstash/start create <args>. */
  create(...args: string[]): Result {
    return this.sk("create", ...args);
  }

  /** npm create @libstash/start <args>, from source (src/create.ts). */
  npmCreate(...args: string[]): Result {
    return run(process.execPath, [join(this.repo, "src", "create.ts"), ...args, "--repo", this.repo], this.repo);
  }

  /** npx @libstash/start add <args>, run in the project folder. */
  add(project: string, ...args: string[]): Result {
    return run(process.execPath, [join(this.repo, "src", "start.ts"), "add", ...args, "--repo", this.repo], project);
  }

  /** npx @libstash/start continue <args>, run in the project folder. */
  cont(project: string, ...args: string[]): Result {
    return run(
      process.execPath,
      [join(this.repo, "src", "start.ts"), "continue", ...args, "--repo", this.repo],
      project,
    );
  }

  /** git in the throwaway repo; returns stdout, throws on failure. */
  git(...args: string[]): string {
    return this.gitIn(this.repo, ...args);
  }

  /** git in any folder; returns stdout (trailing whitespace trimmed), throws on failure. */
  /** Asserts that the git working tree in dir has no changes. */
  assertClean(dir: string): void {
    const status = this.gitIn(dir, "status", "--porcelain");
    assert.equal(status, "", `uncommitted changes in ${dir}:\n${status}`);
  }

  gitIn(cwd: string, ...args: string[]): string {
    const r = run("git", args, cwd);
    assert.equal(r.status, 0, `git ${args.join(" ")} failed in ${cwd}:\n${r.out}`);
    return r.stdout.trimEnd();
  }

  /** Commits everything in a folder. */
  snap(dir: string, message = "snap"): void {
    this.gitIn(dir, "add", "-A");
    this.gitIn(dir, "commit", "--quiet", "--allow-empty", "-m", message);
  }

  /** Makes a project its own git repo, as add needs. */
  init(dir: string): void {
    this.gitIn(dir, "init", "--quiet");
    this.snap(dir, "init");
  }

  /** Commits everything in a test layer's worktree, e.g. lc("test/base", "base content"). */
  lc(branch: string, message: string): void {
    this.snap(this.worktree(branch), message);
  }
}
