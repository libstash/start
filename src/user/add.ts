/*
 * add: adds features and mixins to the project in the current folder, in the order given, exactly as
 * create --with does (see apply.ts), e.g. npx @libstash/start add tailwindcss,docker/node,docker/node.
 *
 * Usage:
 *   npx @libstash/start add <feature>[,<mixin>/<feature>,...] [options]
 *
 * Steps (see "npx @libstash/start add" in docs/user-cli.md):
 *   1. The project's start.json (the manifest) gives its base, its features and the mixins it has.
 *   2. Nothing is checked about git: whether the project is a repo, or has uncommitted changes, is the User's
 *      business.
 *   3. A feature already in the project is skipped. A mixin feature is added again; its mixin base only when
 *      no feature of that mixin is in the project yet.
 *   4. The new layers are appended to start.json, all of them before the first is added. Dependencies are never
 *      installed; the User runs the install.
 *   5. A layer that leaves conflicts stops the run; npx @libstash/start continue goes on with the rest (see
 *      pending.ts).
 */
import { parseArgs } from "node:util";
import { StartError } from "../shared/errors.ts";
import { heading, helpText, ICON, next, plural, style, title } from "../shared/output.ts";
import { parseFeatureList, withSession } from "./apply.ts";
import { FEATURES_USAGE, helpSteps, SOURCE_OPTIONS, SOURCE_USAGE, sourceFrom } from "./cli.ts";
import { CREATE, START } from "./config.ts";
import { rerun } from "./invocation.ts";
import { formatLayer, readProjectManifest, writeManifest } from "./manifest.ts";
import { interruptedLayers } from "./pending.ts";

export const ADD_USAGE = `usage: ${START} add <features> [options]

${FEATURES_USAGE}

options:
  --dry-run           list what would be done to each file, without writing anything
${SOURCE_USAGE}`;

export async function add(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      "dry-run": { type: "boolean" },
      ...SOURCE_OPTIONS,
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(`\n${helpText(ADD_USAGE)}\n`);
    return 0;
  }
  if (positionals.length === 0) {
    throw new StartError("give the features to add, e.g. tailwindcss", helpSteps(`${START} add --help`));
  }
  const dryRun = values["dry-run"] ?? false;
  const source = sourceFrom(values);
  const how = rerun(source.args);

  const project = process.cwd();
  const manifest = readProjectManifest(project, `run ${START} add from the root of a project made with ${CREATE}`);
  if (manifest.pending !== undefined) {
    throw new StartError(`${formatLayer(manifest.pending.layers[0])} is waiting for its conflicts to be fixed`, {
      text: "Fix them, then run:",
      commands: [how.continue],
      others: [[ICON.undo, "Or take it out:", how.abort]],
    });
  }
  const interrupted = interruptedLayers(project);
  if (interrupted !== undefined) {
    throw new StartError(`an earlier run broke off while ${interrupted[0] ?? "a layer"} was being added`, {
      text: "Take its changes out first, then add again:",
      commands: [how.abort],
    });
  }
  const base = manifest.layers[0]!.base;
  const entries = positionals.flatMap((list) => list.split(",")).filter((entry) => entry !== "");
  console.log(["", title(ICON.add, `Add ${entries.join(", ")}`, dryRun ? "dry run" : undefined), ""].join("\n"));
  const requested = parseFeatureList(base, positionals, manifest.layers);
  if (requested.length === 0) {
    console.log(["", heading(ICON.ok, "Nothing to add"), ""].join("\n"));
    return 0;
  }

  return withSession(
    project,
    source,
    async (session) => {
      const before = { layers: manifest.layers.length, mixins: manifest.mixins.length };
      // Everything is downloaded and checked before the project is touched.
      const steps = await session.prepareLayers(manifest, requested);
      // start.json lists the new layers from the start, before the first is added (not in a dry run).
      session.applyLayers(manifest, steps, () => writeManifest(project, manifest));

      if (manifest.pending !== undefined) {
        const notes = session.notes();
        if (notes.length > 0) console.log(notes.join("\n"));
        session.printStopped(manifest.pending, ".");
        return 1;
      }
      // The layers are listed under the title: here only how many, as start.json lists them.
      const added = plural(manifest.layers.length - before.layers + manifest.mixins.length - before.mixins, "layer");
      if (dryRun) {
        const done = heading(ICON.skip, "Dry run: nothing was written");
        console.log(["", done, ...session.notes(), "", next(`Without --dry-run, this adds ${added}.`), ""].join("\n"));
      } else {
        const done = `${heading(ICON.ok, "Done")}${style.dim(` · added ${added}`)}`;
        const then = next("Review the changes (`git diff`), then install the dependencies.");
        console.log(["", done, ...session.notes(), "", then, ""].join("\n"));
      }
      return 0;
    },
    { dryRun, name: manifest.name },
  );
}
