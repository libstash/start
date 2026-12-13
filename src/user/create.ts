/*
 * create: starts a new project from a base plus chosen features and mixins.
 * Run as npm create @libstash/start (src/create.ts) or npx @libstash/start create (src/start.ts); both are this one function.
 *
 * Usage:
 *   npm create @libstash/start <base>[@<version>] [<dir>] -- [--with <feature>,<mixin>/<feature>,...] [options]
 *   npx @libstash/start create <base>[@<version>] [<dir>] [--with <feature>,<mixin>/<feature>,...] [options]
 *
 * Without a version, every layer comes from the tip of its branch. With one (solid@1.2.0), the base comes from
 * that release, and the features given without a version of their own from their latest release of the same
 * major.minor (see apply.ts).
 *
 * Steps (see "npm create @libstash/start" in docs/user-cli.md):
 *   1. The target folder (default: the current folder) must be empty or not exist, unless --force.
 *   2. The base and every --with entry are downloaded into temp folders, their start.json read and .startignore
 *      applied. Nothing is written before all of them are there, so a wrong name leaves no folder behind.
 *   3. The base is copied into the target folder.
 *   4. Each --with entry is merged in, in the order given, exactly as npx @libstash/start add does (see apply.ts),
 *      e.g. --with tailwindcss,docker/node,docker/node. An entry that leaves conflicts stops the run; npx
 *      @libstash/start continue goes on with the rest (see pending.ts).
 *   5. start.json lists the base and every --with entry from the start, before the first entry is merged in.
 *      Dependencies are never installed; the User runs the install.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { StartError } from "../shared/errors.ts";
import { NAME } from "../shared/name.ts";
import { splitVersion } from "../shared/version.ts";
import { parseFeatureList, withSession } from "./apply.ts";
import { FEATURES_USAGE, SOURCE_OPTIONS, SOURCE_USAGE, sourceFrom } from "./cli.ts";
import { CREATE, START } from "./config.ts";
import { formatLayer, writeManifest, type Layer, type Manifest } from "./manifest.ts";

/** How create was run: npm needs -- before the flags, or it keeps them for itself; npx passes them on. */
export type CreateCommand = typeof CREATE | `${typeof START} create`;

export function createUsage(command: CreateCommand): string {
  const flags = command === CREATE ? "-- [--with <features>] [options]" : "[--with <features>] [options]";
  return `usage: ${command} <base>[@<version>] [<dir>] ${flags}

${FEATURES_USAGE}

Without a version, layers come from the tip of their branch. <base>@<version> starts from that release (x.y.0);
features given without a version then come from their latest x.y.z release.

options:
  --with <features>   features and mixins to add (the same as ${START} add <features> afterwards)
  --force             use the target folder even if it is not empty
${SOURCE_USAGE}`;
}

export async function create(argv: string[], command: CreateCommand): Promise<number> {
  const usage = createUsage(command);
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      with: { type: "string", multiple: true },
      force: { type: "boolean" },
      ...SOURCE_OPTIONS,
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }

  const [baseSpec, dir = ".", ...rest] = positionals;
  if (baseSpec === undefined || rest.length > 0) throw new StartError(usage);
  const { name: base, version } = splitVersion(baseSpec);
  if (!NAME.test(base)) throw new StartError(`invalid name "${baseSpec}"`);
  const baseLayer: Layer = version === undefined ? { base, layer: "base" } : { base, layer: "base", version };
  const requested = parseFeatureList(base, values.with ?? []);
  const source = sourceFrom(values);

  // 1. The target folder.
  const project = resolve(dir);
  if (existsSync(project) && !statSync(project).isDirectory()) {
    throw new StartError(`${dir} is a file, not a folder`);
  }
  if (existsSync(project) && readdirSync(project).length > 0 && !values.force) {
    throw new StartError(`${dir} is not empty; use an empty folder, or --force to add the files anyway`);
  }

  return withSession(project, source, async (session) => {
    // 2. Everything is downloaded and checked first, so a wrong name or a failed download leaves no folder behind.
    const baseDownload = await session.download(baseLayer, "base");
    const manifest: Manifest = { layers: [baseLayer], mixins: [] };
    const steps = await session.prepareLayers(manifest, requested);

    // 3. The base.
    mkdirSync(project, { recursive: true });
    cpSync(baseDownload.dir, project, { recursive: true, force: true });
    console.log(`Created ${formatLayer(baseLayer)} in ${dir} (${baseDownload.files.length} files)`);

    // 4. The manifest, with every layer of the run, then the features and mixins, in order.
    session.applyLayers(manifest, steps, () => writeManifest(project, manifest));

    const where = relative(process.cwd(), project) || ".";
    if (manifest.pending !== undefined) {
      session.printStopped(manifest.pending, where);
      return 1;
    }
    const layers = [...manifest.layers, ...manifest.mixins].map(formatLayer).join(", ");
    if (where === ".") {
      console.log(`\nDone: ${layers}.`);
      console.log("Happy vibing!");
    } else {
      console.log(`\nDone: ${layers} in ${where}.`);
      console.log(`Next: cd ${where}. Happy vibing!`);
    }
    return 0;
  });
}
