import {
  copyFileSync,
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { join, sep } from "node:path";
import ignore from "ignore";
import { StartError } from "../shared/errors.ts";
import {
  LAYER_CONFIG,
  parseLayerConfig,
  readImportLink,
  withImportPaths,
  type ImportPath,
  type LayerConfig,
} from "../shared/layer-config.ts";

export interface PreparedLayer {
  config: LayerConfig;
  /** The remaining files as relative paths with forward slashes, sorted. */
  files: string[];
}

/**
 * Reads a downloaded layer's start.json (optional), then removes it, the files the layer's .startignore lists,
 * and .startignore itself. Neither start.json nor .startignore ever reaches the User's project.
 * `name` (e.g. solid/tailwindcss) is only used in error messages.
 */
export function prepareLayer(dir: string, name: string): PreparedLayer {
  let config = readLayerConfig(dir, name);

  const startignore = join(dir, ".startignore");
  const ig = ignore();
  if (existsSync(startignore)) ig.add(readFileSync(startignore, "utf8"));
  // Always left out, whatever .startignore says: even a "!" pattern cannot bring them back.
  const always = ignore().add([".startignore", `/${LAYER_CONFIG}`]);

  const ignored = (path: string) => always.ignores(path) || ig.ignores(path) || ig.ignores(`${path}/`);
  const importPaths = resolveSymlinks(dir, name, config, ignored);
  if (config.import !== undefined) config = { ...config, import: withImportPaths(config.import, importPaths, name) };

  const files: string[] = [];
  const walk = (rel: string) => {
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        // As in git, nothing inside an ignored folder can be brought back with "!".
        if (ig.ignores(`${path}/`)) rmSync(join(dir, path), { recursive: true, force: true });
        else walk(path);
      } else if (always.ignores(path) || ig.ignores(path)) {
        rmSync(join(dir, path), { force: true });
      } else {
        files.push(path);
      }
    }
  };
  walk("");
  return { config, files: files.sort() };
}

/**
 * Replaces every symlink in the layer with a copy of what it points to, so the project only ever gets regular files
 * and folders: a relative link copied as it is could point elsewhere in the project, and an absolute one into the
 * temp folder the layer was downloaded to.
 *
 * Only links within the layer are followed. A link to outside it would copy a file from the User's machine into
 * their project, so it stops with an error, as does a link to nothing. A link to a folder copies the folder; it must
 * hold no links to folders itself, which also rules out loops (a link to its own parent folder).
 * Links that .startignore leaves out (`ignored`) are only removed, wherever they point.
 *
 * An importing feature's links into the base its start.json imports (see "Imports" in docs/imports.md) are removed too,
 * and returned as the import's paths: the import brings their content, from that base. Only a link whose target is
 * exactly what importLink() makes counts; any other link follows the rules above.
 */
function resolveSymlinks(
  dir: string,
  name: string,
  config: LayerConfig,
  ignored: (path: string) => boolean,
): ImportPath[] {
  const root = realpathSync(dir);
  const imported = config.import;
  const importPaths: ImportPath[] = [];
  const links: { path: string; target: string; isDir: boolean }[] = [];
  const walk = (rel: string) => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(path);
      } else if (entry.isSymbolicLink()) {
        const pointsTo = readlinkSync(join(root, path));
        if (ignored(path)) {
          rmSync(join(root, path));
          continue;
        }
        const importPath = imported && readImportLink(imported.base, path, pointsTo, name);
        if (importPath !== undefined) {
          importPaths.push(importPath);
          rmSync(join(root, path));
          continue;
        }
        const link = `${name}: ${path} is a symlink to ${pointsTo}`;
        let target: string;
        try {
          target = realpathSync(join(root, path));
        } catch {
          throw new StartError(`${link}, which does not exist`);
        }
        if (!isInside(root, target))
          throw new StartError(`${link}, outside the layer; only links within it are followed`);
        links.push({ path, target, isDir: statSync(target).isDirectory() });
      }
    }
  };
  walk("");

  // Checked on the tree as downloaded, before anything is copied.
  const dirLinks = links.filter((link) => link.isDir);
  for (const { path, target } of dirLinks) {
    const nested = dirLinks.find((other) => isInside(target, join(root, other.path)));
    if (nested !== undefined) {
      throw new StartError(
        `${name}: ${path} is a symlink to a folder that holds a symlink to a folder (${nested.path}); not supported`,
      );
    }
  }

  for (const { path, target, isDir } of links) {
    const file = join(root, path);
    rmSync(file);
    if (isDir) cpSync(target, file, { recursive: true, dereference: true });
    else copyFileSync(target, file); // keeps the file mode
  }
  return importPaths;
}

function isInside(dir: string, path: string): boolean {
  return path === dir || path.startsWith(dir + sep);
}

/** Reads the layer's start.json from a folder; a missing file means the defaults. */
function readLayerConfig(dir: string, name: string): LayerConfig {
  let text: string;
  try {
    text = readFileSync(join(dir, LAYER_CONFIG), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return parseLayerConfig(undefined, name);
    throw error;
  }
  return parseLayerConfig(text, name);
}
