/*
 * continue: after a run of create or add stopped at a layer with conflicts (see pending.ts), either goes on with
 * the layers that were not added, or takes the layer with the conflicts out again.
 *
 * Usage, in the project's folder:
 *   npx @libstash/start continue [options]    the conflicts are fixed: add the layers left, in order
 *   npx @libstash/start continue --abort      put the files back as they were before the layer, and forget the rest
 *
 * continue:
 *   1. The manifest's "pending" names the layer with the conflicts, the layers not added yet, and the files to fix.
 *   2. Every file must be fixed: no conflict markers, no <file>.rej or <file>.start-new left.
 *   3. The layers left are downloaded and checked, then added as add does. One of them may stop the run again.
 *
 * continue --abort also undoes a run that was killed while a layer was being added (no "pending" in the manifest,
 * but .start-pending is there): the files that layer changed are put back, and it and the layers after it leave
 * the manifest. Plain continue refuses then, as the layer may be half added.
 *
 * continue --abort:
 *   1. The project's files are put back from .start-pending, as they were before the layer was added.
 *   2. "pending" is removed from the manifest, and so are its layers, from the lists of layers and mixins: the
 *      layer with the conflicts and the ones not added yet. The layers before it stay. The others are not in the
 *      project, and can be added later with add, one by one.
 */
import { parseArgs } from "node:util";
import { looksLikeCombination } from "../shared/combination.ts";
import { StartError } from "../shared/errors.ts";
import { heading, helpText, ICON, item, labelled, next, plural, style, title } from "../shared/output.ts";
import { parseFeatureList, withSession } from "./apply.ts";
import { helpSteps, SOURCE_OPTIONS, SOURCE_USAGE, sourceFrom } from "./cli.ts";
import { START } from "./config.ts";
import { openRow, rerun } from "./invocation.ts";
import {
  formatLayer,
  formatStep,
  namesToAdd,
  parseLayer,
  readProjectManifest,
  removeLayers,
  splitStep,
  writeManifest,
} from "./manifest.ts";
import { Backup, interruptedLayers, unresolved } from "./pending.ts";

export const CONTINUE_USAGE = `usage: ${START} continue [--abort] [options]

After create or add stopped at a layer with conflicts:
  continue            the conflicts are fixed: go on with the layers that were not added
  continue --abort    take the layer with the conflicts out again: its files are put back as they were, and it
                      and the layers after it can be added later with ${START} add

options:
${SOURCE_USAGE}

Give the same --repo and --mode as for the run that stopped.`;

const REVIEW = "Review the changes (`git diff`), then install the dependencies.";

export async function continueCommand(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      abort: { type: "boolean" },
      ...SOURCE_OPTIONS,
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(`\n${helpText(CONTINUE_USAGE)}\n`);
    return 0;
  }
  if (positionals.length > 0) {
    throw new StartError(
      `continue takes no arguments: ${positionals.join(" ")}`,
      helpSteps(`${START} continue --help`),
    );
  }

  const source = sourceFrom(values);
  const how = rerun(source.args);
  const abort = values.abort ?? false;
  /** The notes of the layers added after the one with the conflicts, as the session prints them, if any. */
  let notes: string[] = [];
  // A ✅ line with its detail (then the notes), the lines after it, and the vscode:// link of a dev:continue run last.
  const done = (text: string, detail: string, ...after: string[]) => {
    const open = labelled(openRow());
    const lines = ["", `${heading(ICON.ok, text)}${style.dim(` · ${detail}`)}`, ...notes, ...after];
    console.log([...lines, ...(open.length > 0 ? ["", ...open] : []), ""].join("\n"));
  };
  // The layers taken out, and how to add them again.
  const takenOut = (layers: string, toAdd: string[]) => [
    "",
    item(ICON.skip, `Not in the project: ${layers}`),
    "",
    next(
      toAdd.length === 1 ? "To add it later, run:" : "To add them later, one by one or together, run:",
      how.add(toAdd.join(",")),
    ),
  ];
  const project = process.cwd();
  const manifest = readProjectManifest(project, `run ${START} continue from the root of the project`);
  const pending = manifest.pending;
  console.log(["", title(abort ? ICON.undo : ICON.continue, "Continue", abort ? "abort" : undefined)].join("\n"));
  if (pending === undefined) {
    // No layer stopped with conflicts; but a run may have been killed while a layer was being added.
    const interrupted = interruptedLayers(project);
    if (interrupted === undefined) {
      done("Nothing to continue", "no layer is waiting for its conflicts to be fixed");
      return 0;
    }
    const names = interrupted.join(", ") || "a layer";
    if (!abort) {
      throw new StartError(
        `an earlier run broke off while ${interrupted[0] ?? "a layer"} was being added, so it may be half added`,
        { text: "Take its changes out, then add it again:", commands: [how.abort] },
      );
    }
    Backup.restore(project);
    // As far as the manifest lists them: the run may have been killed before it was written.
    const layers = interrupted.flatMap((layer) => {
      try {
        return [parseLayer(layer)];
      } catch {
        return [];
      }
    });
    removeLayers(manifest, layers, false);
    writeManifest(project, manifest);
    // Combinations come by themselves with their features.
    const toAdd = interrupted.filter((name) => !looksLikeCombination(name));
    done("Took out the run that broke off", "the files are as they were before it", ...takenOut(names, toAdd));
    return 0;
  }
  // The layer with the conflicts (with the combination it was added as, if any), and the layers not added yet.
  const { step, rest } = splitStep(pending.layers);
  const layer = formatStep(step);
  const remaining = namesToAdd(rest);

  if (abort) {
    // Checked before any file is put back: every pending layer must be in the manifest's lists.
    removeLayers(manifest, pending.layers);
    delete manifest.pending;
    Backup.restore(project);
    writeManifest(project, manifest);
    const layers = pending.layers.map(formatLayer).join(", ");
    done(`Took ${layer} out`, "the files are as they were before it", ...takenOut(layers, namesToAdd(pending.layers)));
    return 0;
  }

  const open = unresolved(project, pending.files);
  if (open.length > 0) {
    throw new StartError(`${layer} still has ${plural(open.length, "file")} to fix:\n${open.join("\n")}`, {
      text: `Fix ${open.length === 1 ? "it" : "them"}, then run again:`,
      commands: [how.continue],
      others: [[ICON.undo, "Or take it out:", how.abort]],
    });
  }

  const finish = () => {
    Backup.drop(project);
    delete manifest.pending;
  };
  if (rest.length === 0) {
    finish();
    writeManifest(project, manifest);
    done("Done", `${layer} is in the project`, "", next(REVIEW));
    return 0;
  }
  // The layers not added yet are in the manifest's lists already; applyLayers() puts them there again, and
  // prepareLayers() finds their combinations again.
  removeLayers(manifest, rest);
  const requested = parseFeatureList(manifest.layers[0]!.base, remaining, manifest.layers);

  return withSession(
    project,
    source,
    async (session) => {
      console.log(""); // then the layers, as prepareLayers() lists them
      const before = { layers: manifest.layers.length, mixins: manifest.mixins.length };
      // Everything is downloaded and checked before the pending state is given up.
      const steps = await session.prepareLayers(manifest, requested);
      finish();
      session.applyLayers(manifest, steps, () => writeManifest(project, manifest));

      if (manifest.pending !== undefined) {
        const notes = session.notes();
        if (notes.length > 0) console.log(notes.join("\n"));
        session.printStopped(manifest.pending, ".");
        return 1;
      }
      notes = session.notes();
      // The layers are listed under the title: here only how many, as add does.
      const added = plural(manifest.layers.length - before.layers + manifest.mixins.length - before.mixins, "layer");
      done("Done", `${layer} is in the project; added ${added}`, "", next(REVIEW));
      return 0;
    },
    { name: manifest.name },
  );
}
