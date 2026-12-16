/*
 * Merges one feature into the User's project, file by file (see "Merging a feature" in docs/user-cli.md).
 *
 *   ours      the file in the project folder
 *   ancestor  the file in the base release the feature was built on
 *   theirs    the file in the feature release
 *
 * Only files that differ between ancestor and theirs are looked at.
 *
 * Strategy "patch" (set per file in the layer's start.json): a text file the feature modifies is not merged
 * three-way but patched: the diff from ancestor to theirs is applied to ours with git apply. Unlike a three-way
 * merge, this adds the change again when the project already has it, so adding the layer again repeats it.
 *
 * Strategy "json": a text file changed on both sides is merged as JSON, key by key, instead of line by line
 * (e.g. package.json). No file gets this by name; the layer marks it in its start.json.
 *
 * Strategy "union": a text file changed on both sides is merged with git merge-file --union: where the two sides
 * conflict, the lines of both are kept, the project's first. For flat lists such as .gitignore.
 *
 * Line endings: layers use LF. A project file that uses CRLF throughout (e.g. checked out on Windows with
 * core.autocrlf) is compared and merged as LF, and written back with CRLF, so the line endings alone never count
 * as a change by the User.
 *
 * Files and folders: a feature may turn a file into a folder or a folder into a file. Its deletions are handled
 * first, so the path is free by the time the new file is written. Where the project still has something in the
 * way (a folder with the User's own files, or a file where a folder is needed), nothing is overwritten and the
 * file is reported as a conflict.
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { StartError } from "../shared/errors.ts";
import type { FileOptions } from "../shared/layer-config.ts";
import { plural } from "../shared/output.ts";

export interface MergeInput {
  project: string;
  /** The ancestor's folder and its files (after .startignore). */
  ancestor: { dir: string; files: string[]; label: string };
  /** The feature's folder and its files (after .startignore). */
  theirs: { dir: string; files: string[]; label: string };
  /** A scratch folder for temporary files. */
  scratch: string;
  /** The feature's options by file path, from its start.json; files not listed are merged three-way. */
  options?: Map<string, FileOptions>;
  /**
   * A file the layer adds that the project already has, with other content. "merge" (default): git merge-file
   * against an empty ancestor. "keep": keep the project's file (mixin bases: their files are only a frame for the
   * mixin's features, which are then patched into the project's file).
   */
  existing?: "merge" | "keep";
}

export type Action =
  | "write" // theirs written
  | "delete"
  | "merge" // merged cleanly
  | "conflict" // merged with conflict markers in the file
  | "start-new" // binary conflict: theirs written as <file>.start-new
  | "keep" // deleted by the feature, but changed by the User: kept
  | "skip"; // nothing to do

export interface FileResult {
  path: string;
  action: Action;
  /** Why, for skips and conflicts. */
  note?: string;
}

/** The files that differ between the ancestor and the feature, sorted by path: the feature's own changes. */
function changedFiles(
  ancestor: MergeInput["ancestor"],
  theirs: MergeInput["theirs"],
): { path: string; a: Buffer | null; t: Buffer | null }[] {
  const paths = [...new Set([...ancestor.files, ...theirs.files])].sort();
  const changed: { path: string; a: Buffer | null; t: Buffer | null }[] = [];
  for (const path of paths) {
    const a = read(join(ancestor.dir, path));
    const t = read(join(theirs.dir, path));
    if (!same(a, t)) changed.push({ path, a, t }); // else not changed by the feature
  }
  return changed;
}

/** The paths mergeFeature() may write to or delete: the feature's changed files, sorted. */
export function changedPaths(ancestor: MergeInput["ancestor"], theirs: MergeInput["theirs"]): string[] {
  return changedFiles(ancestor, theirs).map(({ path }) => path);
}

export function mergeFeature(input: MergeInput): FileResult[] {
  const { project, ancestor, theirs } = input;
  const changed = changedFiles(ancestor, theirs);

  // Deletions first: when a feature turns a folder into a file (or a file into a folder), the path is free
  // before the new file is written.
  const results: FileResult[] = [];
  for (const deletions of [true, false]) {
    for (const { path, a, t } of changed) {
      if ((t === null) !== deletions) continue;
      results.push(decide(input, path, read(join(project, path)), a, t));
    }
  }
  return results.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
}

function decide(input: MergeInput, path: string, o: Buffer | null, a: Buffer | null, t: Buffer | null): FileResult {
  const { project } = input;
  const target = join(project, path);

  if (t === null) {
    // deleted by the feature
    if (o === null) return { path, action: "skip", note: "already missing" };
    if (same(lf(o, a), a)) {
      rmSync(target);
      removeEmptyParents(project, dirname(target));
      return { path, action: "delete" };
    }
    return { path, action: "keep", note: "deleted by the feature, but changed in your project" };
  }

  if (o === null) {
    // added, or modified, and missing in the project
    const blocked = inTheWay(project, path);
    if (blocked !== undefined) return { path, action: "conflict", note: blocked };
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(input.theirs.dir, path), target); // keeps the file mode, e.g. executable scripts
    return { path, action: "write" };
  }

  // A project file in CRLF is handled as LF, and written back in CRLF.
  const crlf = usesCrlf(o) && !usesCrlf(t) && (a === null || !usesCrlf(a));
  const ours = crlf ? toLf(o) : o;
  const eol: Eol = { crlf, ours, out: (content) => (crlf ? toCrlf(content) : content) };

  const strategy = input.options?.get(path)?.strategy;
  const binary = isBinary(o) || isBinary(t) || (a !== null && isBinary(a));

  // Strategy "patch": a modified text file gets the feature's diff, also when the project already has the change.
  if (strategy === "patch" && a !== null && !binary) {
    return applyPatch(input, path, eol);
  }

  if (same(ours, t)) return { path, action: "skip", note: "already the same as the feature" };
  if (a === null && input.existing === "keep") return { path, action: "skip", note: "kept the project's file" };
  if (a !== null && same(ours, a)) {
    // modified, and not changed in the project
    copyFileSync(join(input.theirs.dir, path), target); // with the file mode, e.g. a script made executable
    if (crlf) writeFileSync(target, toCrlf(t));
    return { path, action: "write" };
  }

  // Changed on both sides.
  if (binary) {
    copyFileSync(join(input.theirs.dir, path), `${target}.start-new`);
    return {
      path,
      action: "start-new",
      note: `binary file changed on both sides; the feature's version is ${path}.start-new`,
    };
  }

  if (strategy === "json") {
    const merged = mergeJson(ours, a, t);
    if (merged !== null) {
      writeFileSync(target, eol.out(Buffer.from(merged)));
      return { path, action: "merge" };
    }
    if (input.options?.get(path)?.imported) {
      // Cut down to an import's keys: a text merge of the project's whole file against them would be garbage.
      copyFileSync(join(input.theirs.dir, path), `${target}.start-new`);
      return {
        path,
        action: "start-new",
        note: `the imported keys conflict with your project's; they are in ${path}.start-new`,
      };
    }
    // Falls back to a text merge, which shows the conflicting lines.
  }

  return mergeText(input, path, a, eol, strategy === "union");
}

/** How the project's file is read and written: as it is, or as LF when it uses CRLF (see the top of this file). */
interface Eol {
  crlf: boolean;
  /** The project's file, in LF when crlf. */
  ours: Buffer;
  /** Content to write to the project: back to CRLF when crlf. */
  out: (content: Buffer) => Buffer;
}

/**
 * What the project has in the way of a file the feature wants to write at path, if anything: a folder at the path
 * itself that still holds files, or a file where one of the path's folders should be. Files the feature deletes are
 * gone by then: mergeFeature() handles all deletions first.
 */
function inTheWay(project: string, path: string): string | undefined {
  const parts = path.split("/");
  for (let i = 1; i < parts.length; i++) {
    const parent = parts.slice(0, i).join("/");
    const stat = statSync(join(project, parent), { throwIfNoEntry: false });
    if (stat === undefined) break;
    if (!stat.isDirectory()) {
      return `your project has a file at ${parent}, where the feature has a folder`;
    }
  }
  const holdsFiles = (rel: string): boolean =>
    readdirSync(join(project, rel), { withFileTypes: true }).some(
      (entry) => !entry.isDirectory() || holdsFiles(`${rel}/${entry.name}`),
    );
  if (statSync(join(project, path), { throwIfNoEntry: false })?.isDirectory() && holdsFiles(path)) {
    return "your project has a folder here, where the feature has a file";
  }
  return undefined;
}

/** The label of the project's side in conflict markers (<<<<<<< your project); continue looks for it. */
export const OURS_LABEL = "your project";

/** git merge-file -p --diff3; with no ancestor, an empty file stands in for it. */
function mergeText(input: MergeInput, path: string, a: Buffer | null, eol: Eol, union = false): FileResult {
  const { project, ancestor, theirs, scratch } = input;
  let ancestorFile = join(ancestor.dir, path);
  if (a === null) {
    ancestorFile = join(scratch, "empty");
    writeFileSync(ancestorFile, "");
  }
  const target = join(project, path);
  let oursFile = target;
  if (eol.crlf) {
    oursFile = join(scratch, "ours");
    writeFileSync(oursFile, eol.ours);
  }
  const result = runGitRaw(
    [
      "merge-file",
      "-p",
      union ? "--union" : "--diff3", // union: both sides' lines instead of conflict markers; the exit code is 0
      "-L",
      OURS_LABEL,
      "-L",
      ancestor.label,
      "-L",
      theirs.label,
      oursFile,
      ancestorFile,
      join(theirs.dir, path),
    ],
    scratch,
  );
  // The exit code is the number of conflicts (at most 127); anything else is an error.
  const status = result.status;
  if (status > 127) throw new StartError(`git merge-file failed for ${path}: ${result.stderr.trim()}`);
  writeFileSync(target, eol.out(result.stdout));
  return status === 0 ? { path, action: "merge" } : { path, action: "conflict", note: plural(status, "conflict") };
}

/**
 * Applies the diff from ancestor to theirs to the project's file, with git apply in a scratch folder.
 * A hunk may move to wherever its context lines are found, but every context line must match: when git can place
 * a hunk only by dropping context ("Context reduced"), it would guess the place, so nothing is applied and the
 * hunks that do not fit as they are go to <file>.rej instead.
 */
function applyPatch(input: MergeInput, path: string, eol: Eol): FileResult {
  const { project, ancestor, theirs, scratch } = input;
  const target = join(project, path);
  const work = mkdtempSync(join(scratch, "patch-"));
  // The file sits at its own path in the work folder, so the patch and any .rej name it as in the project.
  const file = join(work, path);
  const patch = join(scratch, `${basename(work)}.diff`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, eol.ours);

  // git diff --no-index exits with 1 when the files differ.
  const diff = runGit(
    [
      "diff",
      "--no-index",
      "--no-color",
      "--no-ext-diff",
      "-U3",
      "--",
      join(ancestor.dir, path),
      join(theirs.dir, path),
    ],
    scratch,
  );
  if (diff.status !== 1) throw new StartError(`git diff failed for ${path}: ${diff.stderr}`);
  const hunks = diff.stdout.slice(diff.stdout.search(/^@@/m));
  writeFileSync(patch, `--- a/${path}\n+++ b/${path}\n${hunks}`);

  // -C0 lets git move a hunk away from the file's start or end; -v reports when it had to drop context to fit it.
  const check = runGit(["apply", "-C0", "-v", "--check", patch], work);
  if (check.status === 0 && !/^Context reduced/m.test(check.stderr)) {
    runGit(["apply", "-C0", patch], work, true);
    writeFileSync(target, eol.out(readFileSync(file))); // keeps the project file's mode
    return { path, action: "merge" };
  }

  const rej = `${path}.rej`;
  // Applies the hunks that fit as they are, and writes the others to f.rej.
  runGit(["apply", "--reject", patch], work);
  writeFileSync(target, eol.out(readFileSync(file)));
  if (existsSync(`${file}.rej`)) copyFileSync(`${file}.rej`, join(project, rej));
  return { path, action: "conflict", note: `the feature's changes could not all be placed; the rest are in ${rej}` };
}

/** Runs git outside any repository: the scratch folder may sit inside one, e.g. the User's project. */
function runGit(args: string[], cwd: string, check = false): { status: number; stdout: string; stderr: string } {
  const result = runGitRaw(args, cwd);
  if (check && result.status !== 0) throw new StartError(`git ${args[0]} failed: ${result.stderr.trim()}`);
  return { ...result, stdout: result.stdout.toString("utf8") };
}

/** runGit(), with stdout as bytes, e.g. a merged file that is not UTF-8. */
function runGitRaw(args: string[], cwd: string): { status: number; stdout: Buffer; stderr: string } {
  const result = spawnSync("git", args, {
    cwd,
    maxBuffer: 1 << 30,
    env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(cwd) },
  });
  if (result.error) throw new StartError(`cannot run git: ${result.error.message}`);
  return { status: result.status ?? 255, stdout: result.stdout, stderr: result.stderr.toString("utf8") };
}

/**
 * Strategy "json": a three-way merge of its keys, recursively, with arrays and other values
 * taken whole. Returns null when both sides changed the same value differently, or a side is not valid JSON.
 * Also the merge driver dev:update gives git merge (dev/merge-driver.ts).
 */
export function mergeJson(o: Buffer, a: Buffer | null, t: Buffer): string | null {
  let ours: unknown, ancestor: unknown, theirs: unknown;
  try {
    ours = JSON.parse(o.toString("utf8"));
    ancestor = a === null ? {} : JSON.parse(a.toString("utf8"));
    theirs = JSON.parse(t.toString("utf8"));
  } catch {
    return null;
  }
  const merged = merge3(ours, ancestor, theirs);
  if (merged === CONFLICT) return null;
  const text = o.toString("utf8");
  const indent = /^([ \t]+)"/m.exec(text)?.[1] ?? "  ";
  return JSON.stringify(merged, null, indent) + (text.endsWith("\n") ? "\n" : "");
}

const CONFLICT = Symbol("conflict");
type Json = unknown;

function merge3(o: Json, a: Json, t: Json): Json | typeof CONFLICT {
  if (deepEqual(t, a) || deepEqual(o, t)) return o;
  if (deepEqual(o, a)) return t;
  if (!isObject(o) || !isObject(t)) return CONFLICT;
  const base = isObject(a) ? a : {};
  // Own keys only: a key such as "constructor" or "__proto__" is data here, not the object's inherited member.
  const own = (object: Record<string, Json>, key: string): Json =>
    Object.hasOwn(object, key) ? object[key] : undefined;
  const result: Record<string, Json> = {};
  // Keep the project's key order; keys new in the feature go at the end, in the feature's order.
  for (const key of [...new Set([...Object.keys(o), ...Object.keys(t)])]) {
    const value = merge3(own(o, key), own(base, key), own(t, key));
    if (value === CONFLICT) return CONFLICT;
    if (value !== undefined) {
      Object.defineProperty(result, key, { value, enumerable: true, writable: true, configurable: true });
    }
  }
  return result;
}

function isObject(value: Json): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepEqual(x: Json, y: Json): boolean {
  if (x === y) return true;
  if (typeof x !== "object" || typeof y !== "object" || x === null || y === null) return false;
  if (Array.isArray(x) !== Array.isArray(y)) return false;
  const xo = x as Record<string, Json>;
  const yo = y as Record<string, Json>;
  const keys = Object.keys(xo);
  if (keys.length !== Object.keys(yo).length) return false;
  return keys.every((key) => Object.hasOwn(yo, key) && deepEqual(xo[key], yo[key]));
}

/** A file's content; null when there is no file at the path: nothing, a folder, or a file where a folder should be. */
function read(path: string): Buffer | null {
  try {
    return readFileSync(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "EISDIR" || code === "ENOTDIR") return null;
    throw error;
  }
}

/** A text file whose every line ends in CRLF. */
function usesCrlf(content: Buffer): boolean {
  if (isBinary(content)) return false;
  const text = content.toString("latin1");
  return text.includes("\r\n") && !/(^|[^\r])\n/.test(text);
}

// latin1 keeps every byte as it is, whatever the file's encoding.
function toLf(content: Buffer): Buffer {
  return Buffer.from(content.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
}

function toCrlf(content: Buffer): Buffer {
  return Buffer.from(content.toString("latin1").replace(/\r?\n/g, "\r\n"), "latin1");
}

/** The project's file as LF when it only differs from `other` (LF) by using CRLF; else as it is. */
function lf(o: Buffer, other: Buffer | null): Buffer {
  return other !== null && usesCrlf(o) && !usesCrlf(other) ? toLf(o) : o;
}

function same(x: Buffer | null, y: Buffer | null): boolean {
  if (x === null || y === null) return x === y;
  return x.equals(y);
}

/** Git's rule: a NUL byte in the first 8000 bytes means binary. */
function isBinary(content: Buffer): boolean {
  return content.subarray(0, 8000).includes(0);
}

/** Removes dir and the folders above it while they are empty, up to but not including root. */
export function removeEmptyParents(root: string, dir: string): void {
  while (dir !== root && dir.startsWith(root) && existsSync(dir) && readdirSync(dir).length === 0) {
    rmdirSync(dir);
    dir = dirname(dir);
  }
}
