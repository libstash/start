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
 *      It also keeps the project name (--name, else the folder's name), which replaces the placeholder start-app
 *      in every layer downloaded (see app-name.ts).
 *      Dependencies are never installed; the User runs the install.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { StartError } from "../shared/errors.ts";
import { NAME } from "../shared/name.ts";
import { heading, helpText, ICON, labelled, next, plural, style, title } from "../shared/output.ts";
import { splitVersion } from "../shared/version.ts";
import { APP_PLACEHOLDER, appName } from "./app-name.ts";
import { formatNotes, parseFeatureList, withSession } from "./apply.ts";
import { FEATURES_USAGE, helpSteps, SOURCE_OPTIONS, SOURCE_USAGE, sourceFrom } from "./cli.ts";
import { CREATE, START } from "./config.ts";
import { openRow } from "./invocation.ts";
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
  --name <name>       the project name, which replaces ${APP_PLACEHOLDER} in the files (default: the folder's name)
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
      name: { type: "string" },
      force: { type: "boolean" },
      ...SOURCE_OPTIONS,
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(`\n${helpText(usage)}\n`);
    return 0;
  }

  const [baseSpec, dir = ".", ...rest] = positionals;
  const help = helpSteps(command === CREATE ? `${CREATE} -- --help` : `${command} --help`);
  if (baseSpec === undefined) throw new StartError("give the base to start from, e.g. solid", help);
  if (rest.length > 0) throw new StartError(`too many arguments: ${rest.join(" ")}`, help);
  const { name: base, version } = splitVersion(baseSpec);
  if (!NAME.test(base)) throw new StartError(`invalid name "${baseSpec}"`);
  const baseLayer: Layer = version === undefined ? { base, layer: "base" } : { base, layer: "base", version };
  const features = (values.with ?? []).flatMap((list) => list.split(",")).filter((entry) => entry !== "");
  const where = relative(process.cwd(), resolve(dir)) || ".";
  const detail = [
    ...(features.length > 0 ? [`with ${features.join(", ")}`] : []),
    ...(where === "." ? [] : [`in ${where}`]),
  ];
  console.log(["", title(ICON.create, `Create ${baseSpec}`, detail.join(" · ") || undefined), ""].join("\n"));
  const requested = parseFeatureList(base, values.with ?? []);
  const source = sourceFrom(values);

  // 1. The target folder, and the project name.
  const project = resolve(dir);
  const name = appName(project, values.name);
  if (existsSync(project) && !statSync(project).isDirectory()) {
    throw new StartError(`${dir} is a file, not a folder`);
  }
  if (existsSync(project) && readdirSync(project).length > 0 && !values.force) {
    throw new StartError(`${dir} is not empty; use an empty folder, or --force to add the files anyway`);
  }

  return withSession(
    project,
    source,
    async (session) => {
      // 2. Everything is downloaded and checked first, so a wrong name or a failed download leaves no folder behind.
      const baseDownload = await session.download(baseLayer, "base");
      session.listBase(baseLayer);
      const manifest: Manifest = { name, layers: [baseLayer], mixins: [] };
      const steps = await session.prepareLayers(manifest, requested);

      // 3. The base.
      mkdirSync(project, { recursive: true });
      cpSync(baseDownload.dir, project, { recursive: true, force: true });
      // The folder is in the title, and in the cd line at the end.
      const files = plural(baseDownload.files.length, "file");
      console.log(`\n${heading(ICON.ok, `Created ${formatLayer(baseLayer)}`)}${style.dim(` · ${files}`)}`);

      // 4. The manifest, with every layer of the run, then the features and mixins, in order.
      session.applyLayers(manifest, steps, () => writeManifest(project, manifest));

      if (manifest.pending !== undefined) {
        // No notes until the conflicts are fixed: the continue that finishes the run prints them.
        session.printStopped(manifest.pending, where);
        // npm create reports any exit code but 0 as its own failure ("npm error ... command failed" and a log),
        // under the next steps just printed; a stop is an expected outcome there, and .start-pending/ tells it.
        return command === CREATE ? 0 : 1;
      }
      // The layers are listed under the title: here only how many, as start.json lists them.
      const layers = plural(manifest.layers.length + manifest.mixins.length, "layer");
      const done = `${heading(ICON.ok, "Done")}${style.dim(` · ${layers}`)}`;
      const then = where === "." ? next("Happy vibing!") : next("Happy vibing! Next, run:", ["cd", where]);
      const open = labelled(openRow());
      console.log(
        ["", done, ...formatNotes(manifest.notes), "", then, ...(open.length > 0 ? ["", ...open] : []), ""].join("\n"),
      );
      return 0;
    },
    { name },
  );
}
