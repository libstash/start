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
import { LAYER_CONFIG, parseLayerConfig, within, type LayerConfig } from "../shared/layer-config.ts";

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
  // The layer's own .startignore can leave an imported path out, which then imports nothing.
  if (config.import !== undefined) {
    const paths = config.import.paths.filter(({ to }) => !ignored(to));
    config = { ...config, import: { ...config.import, paths } };
  }
  resolveSymlinks(dir, name, config, ignored);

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
  // The import brings what is at its paths; the layer holds only the Dev's links there, removed above.
  for (const { to } of config.import?.paths ?? []) {
    const held = files.find((file) => within(file, to));
    if (held !== undefined) {
      throw new StartError(
        `${name}: holds ${held}, but "${to}" is in the "paths" of its "import", which brings it from ` +
          `${config.import!.base}/base`,
      );
    }
  }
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
 * An importing feature's links at the paths its import lists (see "Imports" in docs/imports.md) are removed too,
 * without being read: the import brings what is there, from the imported base. A download may not have them at all
 * (degit's tarball drops links to outside the layer). A link into the imported base at a path not listed stops with
 * an error; any other link follows the rules above.
 */
function resolveSymlinks(dir: string, name: string, config: LayerConfig, ignored: (path: string) => boolean): void {
  const root = realpathSync(dir);
  const imported = config.import;
  const intoImported = imported && new RegExp(`^(\\.\\./)+${imported.base}/base/`);
  const links: { path: string; target: string; isDir: boolean }[] = [];
  const walk = (rel: string) => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(path);
      } else if (entry.isSymbolicLink()) {
        if (ignored(path) || imported?.paths.some(({ to }) => to === path)) {
          rmSync(join(root, path));
          continue;
        }
        const pointsTo = readlinkSync(join(root, path));
        const link = `${name}: ${path} is a symlink to ${pointsTo}`;
        if (intoImported?.test(pointsTo)) {
          throw new StartError(`${link}, but "${path}" is not in the "paths" of its "import"`);
        }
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
