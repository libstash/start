/*
 * A run that stopped at a layer with conflicts, or broke off while a layer was being added (see "Conflicts: stop
 * and continue" in docs/user-cli.md).
 *
 * When a layer is added with files left to fix by hand, the run stops there: the layers after it are not added.
 * The manifest lists every layer of the run from its start; its "pending" (manifest.ts) then names the ones that
 * are not done (the layer with the conflicts, and the ones not added yet) and the files to fix, and
 * npx @libstash/start continue (continue.ts) either goes on with them once the files are fixed, or takes the layer
 * out again (--abort).
 *
 * A layer is never left half added. Before a layer is added, the project files it may change are copied into
 * .start-pending at the project's root, so its changes can be taken out again:
 *
 *   .start-pending/
 *     backup.json     { "layers": [the layer being added, then the ones after it],
 *                       "missing": [paths the project did not have] }
 *     files/<path>    the files it had, as they were
 *     CONFLICTS.md    only when the layer stopped the run: how to fix its files, for the User or an AI agent
 *                     (guide.ts); never read back
 *
 *   - the layer went in without conflicts: the backup is replaced by the next layer's, and removed after the last;
 *   - it left conflicts: the backup stays for continue --abort;
 *   - adding it failed (a file that cannot be written, ...): the files are put back at once (apply.ts);
 *   - the process was killed: the folder is still there on the next run, with no "pending" in the manifest.
 *     add and continue then refuse to go on, and continue --abort puts the files back (interruptedLayers()).
 */
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { StartError } from "../shared/errors.ts";
import { OURS_LABEL, removeEmptyParents } from "./merge.ts";

export const PENDING_DIR = ".start-pending";

/** What a conflict leaves next to a file: rejected patch hunks, and the layer's version of a binary file. */
const LEFTOVERS = [".rej", ".start-new"];

/** The first line of a conflict, as git merge-file writes it with our label. The label holds no regex characters. */
const MARKER = new RegExp(`^<<<<<<< ${OURS_LABEL}\\r?$`, "m");

/** The backup's own record, in .start-pending: the layers it is for, and the paths the project did not have. */
const BACKUP_FILE = "backup.json";

interface BackupState {
  layers: string[];
  missing: string[];
}

/** Reads the backup's record; a field that is missing or not a list is empty. Throws when the file cannot be read. */
function readState(dir: string): BackupState {
  const data = JSON.parse(readFileSync(join(dir, BACKUP_FILE), "utf8")) as { layers?: unknown; missing?: unknown };
  const strings = (value: unknown) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  return { layers: strings(data.layers), missing: strings(data.missing) };
}

function isFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

/** The project files one layer may change, as they were before it was added. */
export class Backup {
  private readonly project: string;
  private readonly dir: string;
  private readonly layers: string[];
  private readonly seen = new Set<string>();
  private readonly missing: string[] = [];

  /**
   * Starts a new, empty backup for the layer about to be added; an earlier one is removed. `layers` names that
   * layer and the ones after it in the run, so a run that was killed can be undone from the folder alone.
   */
  constructor(project: string, layers: string[]) {
    this.project = project;
    this.dir = join(project, PENDING_DIR);
    this.layers = layers;
    rmSync(this.dir, { recursive: true, force: true });
    this.write();
  }

  private write(): void {
    mkdirSync(this.dir, { recursive: true });
    const state: BackupState = { layers: this.layers, missing: this.missing };
    writeFileSync(join(this.dir, BACKUP_FILE), JSON.stringify(state, null, 2) + "\n");
  }

  /**
   * Copies the files at the paths, and what a conflict may leave next to them, before they are changed. A path
   * already added keeps its first copy, so a layer added in two merges (a mixin base, then its feature) is backed
   * up as the project was before the first.
   */
  add(paths: string[]): void {
    for (const path of paths.flatMap((path) => [path, ...LEFTOVERS.map((suffix) => path + suffix)])) {
      if (this.seen.has(path)) continue;
      this.seen.add(path);
      const file = join(this.project, path);
      if (isFile(file)) {
        const copy = join(this.dir, "files", path);
        mkdirSync(dirname(copy), { recursive: true });
        cpSync(file, copy);
      } else {
        this.missing.push(path);
      }
    }
    this.write();
  }

  /** Removes the backup: the layer went in, or the User goes on with it. */
  static drop(project: string): void {
    rmSync(join(project, PENDING_DIR), { recursive: true, force: true });
  }

  /**
   * Puts the project's files back as they were before the pending layer was added, and removes the backup:
   * files the layer added are deleted, the others get their old content.
   */
  static restore(project: string): void {
    const dir = join(project, PENDING_DIR);
    let missing: string[];
    try {
      ({ missing } = readState(dir));
    } catch {
      throw new StartError(
        `${PENDING_DIR} is missing or broken, so the files cannot be put back; undo the changes by hand ` +
          `(e.g. with git), then remove "pending" from start.json`,
      );
    }
    // Added files first: where the layer turned a file into a folder, the folder must go before the file is back.
    for (const path of missing) {
      const file = join(project, path);
      if (!isFile(file)) continue;
      rmSync(file);
      removeEmptyParents(project, dirname(file));
    }
    const files = join(dir, "files");
    const walk = (rel: string): void => {
      for (const entry of readdirSync(join(files, rel), { withFileTypes: true })) {
        const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
        if (entry.isDirectory()) {
          walk(path);
          continue;
        }
        const target = join(project, path);
        const copy = join(files, path);
        const content = readFileSync(copy);
        // Only files the layer changed are written, and in place: a file it could not replace is no obstacle.
        if (isFile(target) && readFileSync(target).equals(content)) continue;
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content);
        chmodSync(target, statSync(copy).mode);
      }
    };
    if (existsSync(files)) walk("");
    Backup.drop(project);
  }
}

/**
 * The layers of a run that broke off while one was being added, as .start-pending names them (the one being added
 * first); undefined when there is no such folder. With "pending" in the manifest the folder belongs to a layer
 * that stopped with conflicts instead, and the caller goes by the manifest.
 */
export function interruptedLayers(project: string): string[] | undefined {
  const dir = join(project, PENDING_DIR);
  if (!existsSync(dir)) return undefined;
  try {
    return readState(dir).layers;
  } catch {
    return [];
  }
}

/** The pending files that still need fixing, each with the reason; empty when continue can go on. */
export function unresolved(project: string, files: string[]): string[] {
  const reasons: string[] = [];
  for (const path of files) {
    const file = join(project, path);
    if (isFile(file) && MARKER.test(readFileSync(file, "latin1"))) reasons.push(`${path}: still has conflict markers`);
    for (const suffix of LEFTOVERS) {
      if (existsSync(file + suffix)) reasons.push(`${path}: ${path}${suffix} is still there; remove it when done`);
    }
  }
  return reasons;
}
