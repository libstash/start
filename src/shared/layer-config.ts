/*
 * A layer's own settings: the optional start.json at the root of a base or feature (see "Layer start.json" in
 * docs/layers.md). Read by the User CLI when it prepares a downloaded layer (user/layer.ts), and by the Dev commands from
 * a branch (`git show <branch>:start.json`).
 */
import { StartError } from "./errors.ts";
import { NAME } from "./name.ts";

/**
 * The layer's settings file. It has the same name as the User project's manifest (user/manifest.ts), but is a
 * different file, and never reaches the project.
 */
export const LAYER_CONFIG = "start.json";

/** What a layer is: a base for projects (the default), or a mixin, which can be added to a project of any base. */
const LAYER_TYPES = ["base", "mixin"] as const;
export type LayerType = (typeof LAYER_TYPES)[number];

/**
 * How a text file the layer modifies is brought into the project:
 *   merge  (default) three-way merge with git merge-file.
 *   patch  the layer's diff is applied with git apply, also when the project already has that change, so adding
 *          the layer again adds the change again (e.g. one more service in compose.yaml).
 *   json   three-way merge of the parsed JSON, key by key (e.g. package.json, where two layers adding neighbouring
 *          dependency lines would conflict as text). Falls back to merge when a value conflicts or a side is not
 *          valid JSON.
 *   union  three-way merge that keeps the lines of both sides where they conflict, the project's first (git
 *          merge-file --union). For flat lists where every line stands alone and the order does not matter, e.g.
 *          .gitignore. Never conflicts, so never for code: lines kept from both sides can be wrong together.
 */
const STRATEGIES = ["merge", "patch", "json", "union"] as const;
export type Strategy = (typeof STRATEGIES)[number];

/** Options for one file of the layer, from "files" in its start.json. */
export interface FileOptions {
  strategy: Strategy;
  /**
   * Never from start.json: set by the User CLI on a file cut down to the keys an import's "json" entry lists. Such a
   * file is always merged as JSON, and a conflict is not merged as text but left in <file>.start-new.
   */
  imported?: boolean;
}

/** One entry of an import's "paths": a file or folder of the source (from), and where it goes in the project (to). */
export interface ImportPath {
  from: string;
  to: string;
}

/**
 * An import (see "Imports" in docs/imports.md): a feature of one base brings in files of another base, e.g. solid/worker
 * the Worker of cloudflare/base, and with it that base's features (cloudflare/hono).
 */
export interface ImportConfig {
  /** The other base, e.g. cloudflare, from "from": "cloudflare/base". */
  base: string;
  /**
   * The files and folders to import, each with the path it gets in the project, from "paths": { "<to>": "<from>" },
   * sorted by `to`. The Dev's worktree has a link at each `to` (importLink()), which the User CLI never follows.
   */
  paths: ImportPath[];
  /** JSON files of which only these top-level keys are imported, e.g. package.json: dependencies. */
  json: Map<string, string[]>;
}

/** A layer's own settings, from the optional start.json at its root. */
export interface LayerConfig {
  type: LayerType;
  /** Options by file path (relative to the layer's root, forward slashes). Files not listed use the defaults. */
  files: Map<string, FileOptions>;
  /**
   * Set when the layer is no longer maintained: the message to show, e.g. "use solid/tailwind4 instead".
   * From "legacy": "<message>" or "legacy": true (no message). Features inherit it from their base.
   */
  legacy?: string;
  /**
   * Set on a stacked feature: the feature of the same base it was built on, e.g. "tailwindcss" for solid/motion.
   * That feature, not the base, is then its ancestor, and is added to a project before it.
   */
  parent?: string;
  /** Set on a feature that imports another base, e.g. cloudflare/base for solid/worker. */
  import?: ImportConfig;
  /**
   * What the layer is, in one line, for CATALOG.md (see "Catalog" in docs/dev.md), e.g. "Tailwind CSS 4 with its
   * Vite plugin". A feature inherits its base's until it sets its own.
   */
  description?: string;
  /**
   * What a project with this layer may still need, told to the User as text (see "Notes" in docs/layers.md), by the
   * note's own name. A feature inherits its base's notes and adds its own next to them. Empty when there are none.
   */
  notes: Map<string, LayerNote>;
}

/**
 * In a note, the name of the layer the note is read from, e.g. docker/node for a note docker/node inherits from
 * docker/base; replaced by the User CLI (see "Notes" in docs/layers.md).
 */
export const CURRENT = "{current}";

/** One note of a layer's "notes": text for the User and an AI agent, never acted on by the CLI. */
export interface LayerNote {
  /**
   * The other layer the note is about (<base>/base, <base>/<feature>, <mixin>/<feature>), or {current}, the layer the
   * note is read from (so: that layer added again); none: the layer alone.
   */
  with?: string;
  /** What to change, where and why; condensed, just enough for an AI agent to make the fix. */
  text: string;
  /** The project files to change; only shown. */
  files?: string[];
  /** How to tell the change worked; one concrete step and what it should show. */
  check?: string;
}

/** A layer's name in a note's "with": <base>/base, <base>/<feature> or <mixin>/<feature>, without a version. */
export function isLayerName(value: string): boolean {
  const [base, layer, ...rest] = value.split("/");
  return rest.length === 0 && base !== undefined && layer !== undefined && NAME.test(base) && NAME.test(layer);
}

/**
 * Parses a layer's start.json, e.g. { "type": "mixin", "files": { "compose.yaml": { "strategy": "patch" } } }.
 * Every field is optional; undefined (no file) means the defaults. Unknown fields are ignored, so layers can use
 * fields that newer CLI versions add. `name` (e.g. solid/tailwindcss) is only used in error messages.
 */
export function parseLayerConfig(text: string | undefined, name: string): LayerConfig {
  const config: LayerConfig = { type: "base", files: new Map(), notes: new Map() };
  if (text === undefined) return config;

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new StartError(`${name}: invalid ${LAYER_CONFIG}: ${(error as Error).message}`);
  }
  if (!isObject(data)) throw new StartError(`${name}: ${LAYER_CONFIG} must be a JSON object`);

  const { type, files, legacy, parent, import: imports, description, notes } = data;
  if (type !== undefined) {
    if (!oneOf(LAYER_TYPES, type)) {
      throw new StartError(`${name}: ${LAYER_CONFIG}: "type" must be "base" or "mixin", not ${JSON.stringify(type)}`);
    }
    config.type = type;
  }
  if (files !== undefined) config.files = readFileOptions(files, name);
  if (legacy !== undefined && legacy !== false) {
    if (legacy !== true && typeof legacy !== "string") {
      throw new StartError(
        `${name}: ${LAYER_CONFIG}: "legacy" must be true or a message, not ${JSON.stringify(legacy)}`,
      );
    }
    config.legacy = legacy === true ? "" : legacy;
  }
  if (parent !== undefined) {
    if (typeof parent !== "string" || !NAME.test(parent) || parent === "base") {
      throw new StartError(
        `${name}: ${LAYER_CONFIG}: "parent" must be the name of a feature of the same base, e.g. "tailwindcss", ` +
          `not ${JSON.stringify(parent)}`,
      );
    }
    config.parent = parent;
  }
  if (imports !== undefined) config.import = readImport(imports, name);
  if (description !== undefined) {
    if (typeof description !== "string" || /[\r\n]/.test(description)) {
      throw new StartError(`${name}: ${LAYER_CONFIG}: "description" must be one line of text`);
    }
    // An empty one, as dev:new writes it, is no description yet.
    if (description.trim() !== "") config.description = description.trim();
  }
  if (notes !== undefined) config.notes = readNotes(notes, name);
  return config;
}

/**
 * Parses "notes": { "<name>": { "with": "<layer>", "text": "...", "files": [...], "check": "..." }, ... }. Unknown
 * fields of a note are ignored, as for the rest of start.json.
 */
function readNotes(data: unknown, name: string): Map<string, LayerNote> {
  const where = `${name}: ${LAYER_CONFIG}: "notes"`;
  if (!isObject(data)) throw new StartError(`${where} must be an object of notes, by name`);
  const notes = new Map<string, LayerNote>();
  for (const [key, value] of Object.entries(data)) {
    const at = `${where}: "${key}"`;
    if (!NAME.test(key)) throw new StartError(`${at}: a note's name must be lowercase letters, digits and hyphens`);
    if (!isObject(value)) throw new StartError(`${at} must be an object with a "text"`);
    const { with: other, text, files, check } = value;
    if (typeof text !== "string" || text.trim() === "") throw new StartError(`${at}: "text" must be text`);
    const note: LayerNote = { text: text.trim() };
    if (other !== undefined) {
      if (typeof other !== "string" || (other !== CURRENT && !isLayerName(other))) {
        throw new StartError(
          `${at}: "with" must name a layer, e.g. "docker/node", or be "${CURRENT}", not ${JSON.stringify(other)}`,
        );
      }
      note.with = other;
    }
    if (files !== undefined) {
      if (!Array.isArray(files) || !files.every((file) => typeof file === "string" && relativePath(file))) {
        throw new StartError(`${at}: "files" must be a list of paths relative to the project's root`);
      }
      note.files = files;
    }
    if (check !== undefined) {
      if (typeof check !== "string" || check.trim() === "") throw new StartError(`${at}: "check" must be text`);
      note.check = check.trim();
    }
    notes.set(key, note);
  }
  return notes;
}

/** A path relative to a root, with forward slashes and no "." or ".." part. */
function relativePath(path: string): boolean {
  return (
    path !== "" &&
    !path.startsWith("/") &&
    !path.includes("\\") &&
    !path.split("/").some((part) => part === "." || part === "..")
  );
}

/**
 * Parses "import": { "from": "<base>/base", "paths": { "<to>": "<from>" }, "json": { ... } }. Its paths and "json"
 * files decide where the User CLI writes, so they are checked more strictly than those of "files" (see "Security
 * model" in CLAUDE.md).
 */
function readImport(data: unknown, name: string): ImportConfig {
  const where = `${name}: ${LAYER_CONFIG}: "import"`;
  if (!isObject(data)) throw new StartError(`${where} must be an object`);
  const { from, paths = {}, json = {} } = data;
  const match = typeof from === "string" ? /^([^/]+)\/base$/.exec(from) : null;
  if (match === null || !NAME.test(match[1]!)) {
    throw new StartError(`${where}: "from" must be the base layer of another base, e.g. "cloudflare/base"`);
  }
  if (!isObject(paths)) {
    throw new StartError(
      `${where}: "paths" must be an object of project paths and source paths, e.g. { "worker": "src" }`,
    );
  }
  const entries: ImportPath[] = [];
  for (const [to, source] of Object.entries(paths)) {
    if (typeof source !== "string") {
      throw new StartError(`${where}: "paths": "${to}" must be the path it imports from ${from}, e.g. "src"`);
    }
    entries.push({ from: importPath(source, `${where}: "paths"`), to: importPath(to, `${where}: "paths"`) });
  }
  if (!isObject(json)) throw new StartError(`${where}: "json" must be an object of JSON files`);
  const keys = new Map<string, string[]>();
  for (const [file, list] of Object.entries(json)) {
    const path = importPath(file, `${where}: "json"`);
    if (!Array.isArray(list) || list.length === 0 || !list.every((key) => typeof key === "string" && key !== "")) {
      throw new StartError(`${where}: "json": "${file}" must be a list of top-level keys, e.g. ["dependencies"]`);
    }
    keys.set(path, list);
  }
  return withImportPaths({ base: match[1]!, paths: [], json: keys }, entries, name);
}

/**
 * The entry of an import's paths that the link at `to` stands for, if its target is importLink() into the imported
 * base, e.g. worker -> ../../cloudflare/base/src: { from: "src", to: "worker" }. Undefined for any other target.
 * A link of that form with a path the CLI cannot write to stops with an error. For the Dev commands, which compare
 * the links with "paths"; the User CLI never reads the links.
 */
export function readImportLink(base: string, to: string, target: string, name: string): ImportPath | undefined {
  const prefix = `${"../".repeat(to.split("/").length + 1)}${base}/base/`;
  if (!target.startsWith(prefix)) return undefined;
  const where = `${name}: the link ${to} -> ${target}`;
  return { from: importPath(target.slice(prefix.length), where), to: importPath(to, where) };
}

/**
 * The import with these paths, checked as a whole: no two lead to the same place in the project, and none is also
 * a "json" file. Sorted by `to`.
 */
export function withImportPaths(config: ImportConfig, paths: ImportPath[], name: string): ImportConfig {
  const where = `${name}: ${LAYER_CONFIG}: "import": "paths"`;
  const sorted = [...paths].sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  for (const [i, a] of sorted.entries()) {
    for (const b of sorted.slice(i + 1)) {
      if (within(a.to, b.to) || within(b.to, a.to)) {
        throw new StartError(`${where}: "${a.to}" and "${b.to}" lead to the same place in the project`);
      }
    }
  }
  for (const path of config.json.keys()) {
    if (sorted.some((entry) => within(path, entry.from) || within(path, entry.to))) {
      throw new StartError(`${where}: "${path}" is both in "paths" and in "json"; a path can only be in one`);
    }
  }
  return { ...config, paths: sorted };
}

/**
 * Checks a path of an import: relative, forward slashes, no "." or ".." or empty part, and never one the CLI keeps
 * for itself (.git, the manifest start.json, .startignore, .start-pending). A trailing "/" is dropped.
 */
export function importPath(value: string, where: string): string {
  const path = value.endsWith("/") ? value.slice(0, -1) : value;
  const parts = path.split("/");
  if (
    path === "" ||
    path.startsWith("/") ||
    path.includes("\\") ||
    parts.some((p) => p === "" || p === "." || p === "..")
  ) {
    throw new StartError(`${where}: "${value}" must be a path relative to the root, with forward slashes, and no ".."`);
  }
  if (
    parts.includes(".git") ||
    parts.includes(".startignore") ||
    parts[0] === ".start-pending" ||
    path === LAYER_CONFIG
  ) {
    throw new StartError(`${where}: "${value}" cannot be imported: the CLI keeps it for itself`);
  }
  return path;
}

/** Whether path is dir itself or inside it (paths without a trailing "/"). */
export function within(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}/`);
}

/**
 * The target of the symlink an importing feature commits at an imported path (`to`), relative to the link's folder
 * as git stores it: into the worktree of `layer` (the imported base, or wrongly one of its features),
 * next to the feature's own in .worktrees/<base>/<feature>. E.g. worker -> ../../cloudflare/base/src, and
 * a/b -> ../../../cloudflare/base/b for a link in a subfolder.
 */
export function importLink(layer: string, { from, to }: ImportPath): string {
  return `${"../".repeat(to.split("/").length + 1)}${layer}/${from}`;
}

/** Whether two imports are the same, as when a feature inherits its parent's start.json. */
export function sameImport(a: ImportConfig, b: ImportConfig): boolean {
  const plain = (config: ImportConfig) => JSON.stringify([config.base, config.paths, [...config.json]]);
  return plain(a) === plain(b);
}

/** Parses "files": { "<path>": { "strategy": "patch" }, ... }. Unknown options are ignored, like unknown fields. */
function readFileOptions(files: unknown, name: string): Map<string, FileOptions> {
  const where = `${name}: ${LAYER_CONFIG}: "files"`;
  if (!isObject(files)) throw new StartError(`${where} must be an object of file paths`);
  const result = new Map<string, FileOptions>();
  for (const [path, options] of Object.entries(files)) {
    if (
      path === "" ||
      path.startsWith("/") ||
      path.includes("\\") ||
      path.split("/").some((p) => p === "." || p === "..")
    ) {
      throw new StartError(`${where}: "${path}" must be a path relative to the layer's root, with forward slashes`);
    }
    if (!isObject(options)) throw new StartError(`${where}: "${path}" must be an object of options`);
    const { strategy = "merge" } = options;
    if (!oneOf(STRATEGIES, strategy)) {
      throw new StartError(
        `${where}: "${path}": "strategy" must be one of ${STRATEGIES.map((s) => `"${s}"`).join(", ")}, ` +
          `not ${JSON.stringify(strategy)}`,
      );
    }
    result.set(path, { strategy });
  }
  return result;
}

/** Whether `value` is one of the strings in `list`. */
function oneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return (list as readonly unknown[]).includes(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
