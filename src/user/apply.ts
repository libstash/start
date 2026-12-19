/*
 * Adding features and mixins to a project: the part shared by npm create @libstash/start (--with) and npx @libstash/start add.
 *
 *   <feature>            a feature of the project's base; its ancestor is the base download.
 *   <mixin>/<feature>    a mixin feature. The first one of a mixin in the project also adds its mixin base, against
 *                        an empty ancestor; files the project already has are kept. The feature's ancestor is the
 *                        mixin base download. It can be given more than once; files its start.json marks with
 *                        "strategy": "patch" get its change again each time.
 * Each layer's start.json sets how its files are merged ("files", see merge.ts).
 *
 * The manifest lists every layer of a run from its start. A layer that leaves files to fix by hand stops the run:
 * the layers after it are not added, and the manifest's "pending" names it and them for npx @libstash/start
 * continue (see pending.ts).
 *
 * Versions (see "Versioning" in docs/versioning.md and version.ts): a layer without a version is downloaded from the tip of
 * its branch, <layer>@<x.y.z> from the tag of that name. The ancestor of a feature is the base it was built on:
 *   tip                the tip of its base (dev:update keeps every feature merged up to it);
 *   <feature>@x.y.z    <base>/base@x.y.0.
 * A stacked feature (its start.json names a "parent", e.g. solid/motion on solid/tailwindcss) has the tip of that
 * feature as ancestor instead, and the parent is added before it when the project does not have it. Tips only.
 * A feature of the project's base given without a version, when the base has one (x.y.0), takes the feature's
 * latest release x.y.z, listed with git ls-remote (fetch.ts): solid@1.2.0 --with tailwindcss gets the latest
 * tailwindcss of 1.2. Offline, x.y.0. Mixin features have versions of their own.
 *
 * Combinations (see shared/combination.ts): a feature added to a project that has (or gets earlier in the run) a
 * feature it has a combination with, e.g. tailwindcss to a project with prettier, is added as that combination
 * instead (solid/prettier+tailwindcss), with the other feature's tip as ancestor. The diff is then the feature, plus
 * what the combination adds for the two, plus the Dev's fixes where the two would conflict. Both are listed in the
 * manifest, the combination right after the feature. Tips only; one combination per feature added.
 *
 * Imports (see "Imports" in docs/imports.md): a feature whose start.json has "import" (solid/worker, importing
 * cloudflare/base) brings, in the same step, the files of that other base that "paths" and "json" list, merged
 * against an empty ancestor, at the paths they give. The other base's features (cloudflare/hono) can then be added
 * by their full name, like a mixin feature, but once only: merged against their own base (or parent), limited and
 * renamed by the same import, and listed in the manifest's layers. Tips only. <x>/<feature> is told from a mixin
 * feature by its start.json's "type".
 *
 * Notes (see "Notes" in docs/layers.md): once the layers of a run are prepared, the "notes" of every layer the
 * project will have are read: from the downloads of the run, and for the layers it has already, their start.json
 * alone (fetchLayerConfig()). The notes that apply and are not in the manifest yet are recorded with the layers of
 * the run; once it is done, without conflicts left, all the project's notes are printed (formatNotes()). A layer's
 * notes never change a file.
 */
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { joinedFeatures, looksLikeCombination } from "../shared/combination.ts";
import { StartError } from "../shared/errors.ts";
import {
  CURRENT,
  parseLayerConfig,
  sameImport,
  within,
  type FileOptions,
  type ImportConfig,
  type LayerNote,
  type LayerType,
} from "../shared/layer-config.ts";
import { NAME } from "../shared/name.ts";
import { heading, ICON, indent, item, labelled, layerIcon, next, rows, style } from "../shared/output.ts";
import { baseRelease, formatVersion, latestVersion, requireVersion, splitVersion } from "../shared/version.ts";
import { replaceAppName } from "./app-name.ts";
import { fetchLayerConfig, fetchRelease, listCombinations, listReleases, type FetchOptions } from "./fetch.ts";
import { AGENT_PROMPT, GUIDE_PATH, writeGuide } from "./guide.ts";
import { openRow, rerun } from "./invocation.ts";
import { prepareLayer } from "./layer.ts";
import {
  formatLayer,
  formatStep,
  layerName,
  namesToAdd,
  noteApplies,
  removeLayers,
  splitStep,
  type Layer,
  type Manifest,
  type Pending,
  type ProjectNote,
} from "./manifest.ts";
import { changedPaths, mergeFeature, type FileResult, type MergeInput } from "./merge.ts";
import { Backup } from "./pending.ts";

/** Where layers are downloaded from, and how. */
export interface Source {
  repo: string;
  fetch: FetchOptions;
  /** The options that chose it, as given (--repo, --mode, --offline), repeated in the commands printed for going on. */
  args: string[];
}

/** A downloaded layer, after .startignore. */
export interface Download {
  dir: string;
  files: string[];
  label: string;
  /** Options by file path, from the layer's start.json. */
  options: Map<string, FileOptions>;
  /** The layer's type, from its start.json. */
  type: LayerType;
  /** For a stacked feature, the feature it was built on, from "parent" in its start.json. */
  parent?: string;
  /** For a feature that imports another base, from "import" in its start.json. */
  import?: ImportConfig;
  /** The layer's notes, from its start.json, by name. */
  notes?: Map<string, LayerNote>;
}

/**
 * One layer to add, downloaded and checked: a feature with the base it was built on as ancestor, or a mixin feature
 * with its mixin base, which is also added first when the project has no feature of that mixin yet.
 */
export interface PreparedStep {
  layer: Layer;
  /** The combination the feature is added as, if any: theirs is then the combination's download. */
  combination?: Layer;
  ancestor: Download;
  theirs: Download;
  mixin: boolean;
  /** The other base a feature imports, merged in the same step after the feature: theirs against an empty ancestor. */
  import?: { ancestor: Download; theirs: Download };
}

/** The layers a step puts in the manifest: the feature, and the combination it is added as, if any. */
function layersOf({ layer, combination }: PreparedStep): Layer[] {
  return combination === undefined ? [layer] : [layer, combination];
}

/** The base a feature (or mixin feature) was built on: the tip of its base, or <base>/base@x.y.0 for a release. */
function ancestorOf({ base, version }: Layer): Layer {
  return version === undefined ? { base, layer: "base" } : { base, layer: "base", version: baseRelease(version) };
}

/**
 * Parses a feature list (comma-separated, possibly given as several lists) into layers, e.g.
 * tailwindcss → <base>/tailwindcss, docker/node → docker/node. <base>/<feature> is taken as a plain feature.
 * A feature of the base given twice, or already in the project, is dropped (the first keeps its place);
 * repeated mixin features are kept, as each adds the mixin again.
 */
export function parseFeatureList(base: string, lists: string[], existing: Layer[] = []): Layer[] {
  const entries = lists
    .flatMap((list) => list.split(","))
    .map((entry) => entry.trim())
    .filter(Boolean);
  const layers: Layer[] = [];
  const inProject = new Set(existing.filter((layer) => layer.base === base).map((layer) => layer.layer));
  const seen = new Set(inProject);
  for (const entry of entries) {
    const { name, version } = splitVersion(entry);
    const parts = name.split("/");
    const joined = joinedFeatures(parts.at(-1)!);
    if (joined !== undefined) {
      throw new StartError(
        `"${entry}" is a combination; it is added by itself when the project has both ${joined.join(" and ")}`,
      );
    }
    if (parts.length > 2 || parts.some((part) => !NAME.test(part))) {
      throw new StartError(
        `invalid name "${entry}": expected <feature> or <mixin>/<feature>, optionally with @<version>`,
      );
    }
    const layer: Layer = parts.length === 1 ? { base, layer: parts[0]! } : { base: parts[0]!, layer: parts[1]! };
    if (version !== undefined) layer.version = version;
    if (layer.base === base && layer.layer === "base") {
      throw new StartError(`"${entry}" is the base; only features and mixins can be added`);
    }
    if (layer.layer === "base") {
      throw new StartError(
        `"${entry}": a mixin base is added with its features; name one, e.g. ${layer.base}/<feature>`,
      );
    }
    if (layer.base === base && seen.has(layer.layer)) {
      console.log(
        skipped(`Skipping ${formatLayer(layer)}: already ${inProject.has(layer.layer) ? "in the project" : "given"}`),
      );
      continue;
    }
    // A feature of an imported base in the project (mixin features are in the manifest's mixins, not here).
    if (layer.base !== base && existing.some((other) => layerName(other) === layerName(layer))) {
      console.log(skipped(`Skipping ${formatLayer(layer)}: already in the project`));
      continue;
    }
    seen.add(layer.layer);
    layers.push(layer);
  }
  return layers;
}

/** What findNotes() needs of a layer's start.json: its notes, and the base it imports, if any. */
interface LayerNotes {
  notes: Map<string, LayerNote>;
  import: ImportConfig | undefined;
}

/** What prepareLayers() builds up while it prepares the features of a run. */
interface PrepareContext {
  /** The project's base, as the manifest lists it. */
  projectBase: Layer;
  /** The layers the project has, before this run. */
  manifestLayers: Layer[];
  /** The features of the project's base that it has, or gets earlier in this run, by name. */
  present: Map<string, Layer>;
  /** Features of the project's base added earlier than given, for the import a later layer needs. */
  early: Set<string>;
  /** The features of imported bases that the project has, or gets earlier in this run, by full name. */
  imported: Map<string, Layer>;
  /** The imports the project has, or gets earlier in this run, by the imported base; once scanImports() ran. */
  imports: Map<string, { importer: Layer; config: ImportConfig }>;
  /** Whether the project's features were looked through for imports (scanImports()). */
  scanned: boolean;
  /** The layers to add, in order. */
  steps: PreparedStep[];
}

/**
 * One run of the User CLI on a project: a temp folder for downloads, which are reused within the run, and the
 * files left to fix by hand. Use with withSession(), which removes the temp folder at the end.
 */
export class Session {
  private readonly project: string;
  private readonly source: Source;
  private readonly dryRun: boolean;
  /** The project name that replaces the placeholder in every download, if the project has one (app-name.ts). */
  private readonly name: string | undefined;
  /** Files the layer being added leaves to fix by hand, by path. */
  private readonly conflicts = new Map<string, FileResult>();
  /** The project's files as they were before the layer being added; none in a dry run. */
  private backup: Backup | undefined;
  private readonly temp: string;
  /** Layers downloaded so far, by ref. Merges only read them, so a repeated mixin reuses its download. */
  private readonly downloads = new Map<string, Download>();
  /** The downloads the list of the run names so far, by ref; the rest are listed at the end of prepareLayers(). */
  private readonly listed = new Set<string>();
  /** Downloads cut down and renamed by an import (view()), by the download's folder. */
  private readonly views = new Map<string, Download>();
  private readonly empty: Download;
  /** The labels of the merge that left the conflicts, for the guide. */
  private conflictLabels: [string, string] = ["", ""];
  /** The combinations of the project's base in the repo (e.g. prettier+tailwindcss), once listed. */
  private combinations: string[] | undefined;
  /** The notes the last prepareLayers() found new for the project, recorded by applyLayers(). */
  private newNotes: ProjectNote[] = [];
  /**
   * Where merges write: the project, or in a dry run a shadow folder in temp that gets a copy of each project file
   * a layer touches. The merges then run for real on the copies, so a dry run of several layers shows what each
   * does to the files as the layers before it left them, exactly as the real run.
   */
  private readonly target: string;
  /** Dry run: the layer paths looked at so far, and what was copied from the project into the shadow folder. */
  private readonly shadowed = new Set<string>();
  private readonly copied = new Set<string>();

  constructor(project: string, source: Source, temp: string, dryRun: boolean, name: string | undefined) {
    this.project = project;
    this.source = source;
    this.temp = temp;
    this.dryRun = dryRun;
    this.name = name;
    this.empty = { dir: join(temp, "empty"), files: [], label: "empty", options: new Map(), type: "base" };
    mkdirSync(this.empty.dir);
    this.target = dryRun ? join(temp, "shadow") : project;
    if (dryRun) mkdirSync(this.target);
  }

  /**
   * Downloads a layer into its own temp folder and checks its type, if given: the tip of its branch, or the tag
   * <base>/<layer>@<version>. Warns once if the layer is legacy.
   */
  async download(layer: Layer, type?: LayerType): Promise<Download> {
    // The tag and the manifest entry have the same form: solid/tailwindcss or solid/tailwindcss@1.2.0.
    const ref = formatLayer(layer);
    const name = layerName(layer);
    const cached = this.downloads.get(ref) ?? (await this.fetch(layer));
    if (type !== undefined && cached.type !== type) {
      throw new StartError(
        type === "mixin"
          ? `${name} is not a mixin: its start.json has no "type": "mixin"`
          : `${name} is a mixin, not ${layer.layer === "base" ? "a base; a project must start from a base" : "a feature of a base"}`,
      );
    }
    return cached;
  }

  /**
   * download() without the check of the type: fetches the layer, applies its .startignore, and replaces the
   * placeholder by the project name. Every layer of a merge comes from here, so ancestor, theirs and the project
   * all have the same name.
   */
  private async fetch(layer: Layer): Promise<Download> {
    const ref = formatLayer(layer);
    const dir = join(this.temp, `layer-${this.downloads.size}`);
    await fetchRelease(this.source.repo, ref, dir, this.source.fetch);
    const { config, files } = prepareLayer(dir, ref);
    if (this.name !== undefined) replaceAppName(dir, files, this.name);
    if (config.legacy !== undefined) {
      console.log(warning(`${ref} is legacy, no longer maintained${config.legacy ? `: ${config.legacy}` : ""}`));
    }
    const result: Download = {
      dir,
      files,
      label: ref,
      options: config.files,
      type: config.type,
      ...(config.parent !== undefined && { parent: config.parent }),
      ...(config.import !== undefined && { import: config.import }),
      notes: config.notes,
    };
    this.downloads.set(ref, result);
    return result;
  }

  /**
   * Downloads and checks every layer to add (and the base each was built on), without writing to the project.
   * A wrong name, a missing release or a failed download stops here, before anything is written, so the project
   * is either left as it was or gets every layer. Pass the result to applyLayers().
   */
  async prepareLayers(manifest: Manifest, requested: Layer[]): Promise<PreparedStep[]> {
    const projectBase = manifest.layers[0]!;
    const own = (layer: Layer) => layer.base === projectBase.base;
    const ctx: PrepareContext = {
      projectBase,
      manifestLayers: [...manifest.layers],
      present: new Map(manifest.layers.filter(own).map((layer) => [layer.layer, layer])),
      early: new Set(),
      imported: new Map(manifest.layers.filter((layer) => !own(layer)).map((layer) => [layerName(layer), layer])),
      imports: new Map(),
      scanned: false,
      steps: [],
    };
    for (const [index, requestedLayer] of requested.entries()) {
      if (!own(requestedLayer)) {
        // A mixin feature, or a feature of a base the project imports: its start.json tells.
        if ((await this.download(requestedLayer)).type === "mixin") {
          this.addStep(ctx, await this.prepareMixin(requestedLayer));
        } else {
          await this.prepareImported(requestedLayer, [], ctx, requested.slice(index + 1));
        }
      } else if (ctx.present.has(requestedLayer.layer)) {
        // Given after a feature built on it, or one that needed the import it brings, which brought it in already.
        console.log(
          skipped(
            `Skipping ${formatLayer(requestedLayer)}: already added, as ` +
              (ctx.early.has(requestedLayer.layer)
                ? "a feature given before it needs the import it brings"
                : "another feature is built on it"),
          ),
        );
      } else {
        await this.prepareFeature(requestedLayer, [], ctx);
      }
    }
    this.listRest(ctx.steps, ctx.projectBase.base);
    this.newNotes = await this.findNotes(manifest, ctx.steps);
    return ctx.steps;
  }

  /**
   * The notes new for the project once the steps are added: those of every layer it will have that apply (see
   * noteApplies()) and whose text the manifest does not have yet. A note is credited to the first layer that has
   * its text, in the order base, features (a parent before the features built on it), imported bases, mixin bases,
   * mixins; so a note every feature inherits from its base is the base's. A layer whose start.json cannot be read
   * gives a warning, and no notes: notes never stop a run.
   */
  private async findNotes(manifest: Manifest, steps: PreparedStep[]): Promise<ProjectNote[]> {
    const after: Manifest = { ...manifest, layers: [...manifest.layers], mixins: [...manifest.mixins] };
    for (const step of steps) (step.mixin ? after.mixins : after.layers).push(...layersOf(step));
    const refs = new Set(after.layers.map(formatLayer));
    const configs = await this.readConfigs([...refs]);
    // The bases the project's features import, at their tip (imports have no releases).
    const imported = new Set<string>();
    for (const config of configs.values()) {
      if (config.import !== undefined) imported.add(`${config.import.base}/base`);
    }
    const more = [
      ...imported,
      ...after.mixins.map((mixin) => formatLayer(ancestorOf(mixin))),
      ...after.mixins.map(formatLayer),
    ].filter((ref) => !refs.has(ref));
    for (const [ref, config] of await this.readConfigs([...new Set(more)])) configs.set(ref, config);

    const shown = new Set((manifest.notes ?? []).map((note) => note.text));
    const texts = new Set<string>();
    const found: ProjectNote[] = [];
    for (const [ref, { notes }] of configs) {
      const from = ref.split("@")[0]!;
      for (const layerNote of notes.values()) {
        // {current} is the layer the note was read from, before anything else: an inherited copy is its own note.
        const note = withCurrent(layerNote, from);
        if (texts.has(note.text)) continue;
        texts.add(note.text);
        const entry: ProjectNote = {
          from,
          ...(note.with !== undefined && { with: note.with }),
          text: note.text,
          ...(note.files !== undefined && { files: note.files }),
          ...(note.check !== undefined && { check: note.check }),
        };
        if (!shown.has(note.text) && noteApplies(after, entry, imported)) found.push(entry);
      }
    }
    return found;
  }

  /**
   * The notes and import of each layer, by ref, in the order given: from its download if this run has it, else
   * from its start.json alone, read in parallel. The ones that cannot be read are left out, with one warning.
   */
  private async readConfigs(refs: string[]): Promise<Map<string, LayerNotes>> {
    const read = await Promise.all(
      refs.map(async (ref) => {
        const download = this.downloads.get(ref);
        if (download !== undefined) {
          return { ref, config: { notes: download.notes ?? new Map(), import: download.import } };
        }
        try {
          const scratch = mkdtempSync(join(this.temp, "config-"));
          const text = await fetchLayerConfig(this.source.repo, ref, scratch, this.source.fetch);
          const { notes, import: imports } = parseLayerConfig(text, ref);
          return { ref, config: { notes, import: imports } };
        } catch (error) {
          if (!(error instanceof StartError)) throw error;
          return { ref, error: error.message };
        }
      }),
    );
    const failed = read.flatMap((entry) => ("error" in entry ? [entry] : []));
    if (failed.length > 0) {
      const names = failed.map(({ ref }) => ref).join(", ");
      console.log(warning(`cannot read the notes of ${names}, so they are not shown: ${failed[0]!.error}`));
    }
    const configs = new Map<string, LayerNotes>();
    for (const entry of read) if ("config" in entry) configs.set(entry.ref, entry.config);
    return configs;
  }

  /** The line of the base a project starts from: create, before the layers it adds. */
  listBase(layer: Layer): void {
    this.list(ICON.base, formatLayer(layer));
  }

  /** Prints a line of the list, and counts the layer as listed. */
  private list(icon: string, ref: string, detail?: string): void {
    this.listed.add(ref);
    console.log(item(layerIcon(ref, icon), detail === undefined ? ref : `${ref}  ${style.dim(detail)}`));
  }

  /**
   * Adds a prepared step, and lists it, as it is ready: a line per layer, with an icon for its kind. The
   * combination a feature is added as, and the base an import brings, have a line of their own after it; the base
   * of a mixin is on the line of each of its features, muted.
   *
   *   🧩 solid/tailwindcss
   *   🧩 solid/prettier
   *   🔗 solid/prettier+tailwindcss
   *   🔌 docker/node  with docker/base
   *   🧩 solid/cloudflare
   *   📥 cloudflare/base  imported by solid/cloudflare
   *   📥 cloudflare/hono
   */
  private addStep(ctx: PrepareContext, step: PreparedStep): void {
    ctx.steps.push(step);
    const { layer, combination, mixin, ancestor, import: imported } = step;
    const name = formatLayer(layer);
    if (mixin) {
      this.listed.add(ancestor.label);
      this.list(ICON.mixin, name, `with ${ancestor.label}`);
    } else {
      // A feature of a base the project imports, or of its own base.
      this.list(layer.base !== ctx.projectBase.base ? ICON.import : ICON.feature, name);
    }
    if (combination !== undefined) this.list(ICON.join, formatLayer(combination));
    if (imported !== undefined) this.list(ICON.import, imported.theirs.label, `imported by ${layerName(layer)}`);
  }

  /**
   * Lists the downloads no step has named: layers only read, not added, e.g. the base a feature was built on when
   * the project has it already, or a feature of the project read for the import it brings. So every layer the run
   * downloads has a line.
   *
   *   🏠 solid/base  ancestor of solid/tailwindcss
   */
  private listRest(steps: PreparedStep[], projectBase: string): void {
    for (const [ref, download] of this.downloads) {
      if (this.listed.has(ref)) continue;
      const step = steps.find((step) => step.ancestor.label === ref || step.import?.ancestor.label === ref);
      const why = step === undefined ? "read for its start.json" : `ancestor of ${formatStep(layersOf(step))}`;
      const [base, layer] = ref.split("@")[0]!.split("/");
      const icon =
        download.type === "mixin"
          ? ICON.mixin
          : base !== projectBase
            ? ICON.import
            : layer === "base"
              ? ICON.base
              : ICON.feature;
      this.list(icon, ref, why);
    }
  }

  /** A feature of the project's base with its version: as given, or the one that goes with the project's base. */
  private withVersion(requestedLayer: Layer, projectBase: Layer): Layer {
    // Without a version, a feature goes with the base: the tip with the tip, the latest x.y.z with x.y.0.
    const version =
      requestedLayer.version ??
      (projectBase.version === undefined ? undefined : this.latestPatch(requestedLayer, projectBase.version));
    return version === undefined ? requestedLayer : { ...requestedLayer, version };
  }

  /**
   * Prepares the import of a feature that has one (`config`), or returns undefined when it has nothing to add: the
   * project has, or gets earlier in this run, the same import, e.g. from the feature it is stacked on, whose
   * start.json it inherits. A different import of the same base stops the run: only one feature imports a base.
   */
  private async prepareImport(
    layer: Layer,
    config: ImportConfig,
    ctx: PrepareContext,
  ): Promise<PreparedStep["import"]> {
    const name = layerName(layer);
    if (config.base === ctx.projectBase.base) {
      throw new StartError(`${name}: its start.json imports ${config.base}/base, its own base`);
    }
    await this.scanImports(ctx);
    const existing = ctx.imports.get(config.base);
    if (existing !== undefined) {
      if (sameImport(existing.config, config)) return undefined;
      throw new StartError(
        `${name} imports ${config.base}/base, which ${formatLayer(existing.importer)} imports already, in another ` +
          `way; only one feature of ${ctx.projectBase.base} can import ${config.base}`,
      );
    }
    if (layer.version !== undefined) {
      console.log(warning(`${formatLayer(layer)} imports the tip of ${config.base}/base; imports have no releases`));
    }
    const source = await this.download({ base: config.base, layer: "base" }, "base");
    if (source.import !== undefined) {
      throw new StartError(`${source.label}: an imported base cannot import another base itself`);
    }
    ctx.imports.set(config.base, { importer: layer, config });
    return { ancestor: this.empty, theirs: this.view(source, config) };
  }

  /**
   * Looks through the features the project has for the imports they brought, once per run: their start.json is
   * only in the layer, so each is downloaded again (as the manifest lists it). Only when a run needs to know.
   */
  private async scanImports(ctx: PrepareContext): Promise<void> {
    if (ctx.scanned) return;
    ctx.scanned = true;
    for (const layer of ctx.manifestLayers.slice(1)) {
      if (layer.base !== ctx.projectBase.base) continue;
      const config = (await this.download(layer, "base")).import;
      if (config !== undefined && !ctx.imports.has(config.base))
        ctx.imports.set(config.base, { importer: layer, config });
    }
  }

  /**
   * Prepares a feature of a base the project imports (e.g. cloudflare/hono), and adds it to ctx; `children` are the
   * stacked features that led to it, if any. The project must have the import, or get it in this run: a feature
   * among those given after it (`ahead`) that imports the base is then added first.
   */
  private async prepareImported(layer: Layer, children: string[], ctx: PrepareContext, ahead: Layer[]): Promise<void> {
    const name = layerName(layer);
    if (ctx.imported.has(name)) {
      const inProject = ctx.manifestLayers.some((other) => layerName(other) === name);
      console.log(skipped(`Skipping ${formatLayer(layer)}: already ${inProject ? "in the project" : "given"}`));
      return;
    }
    if (layer.version !== undefined) {
      throw new StartError(
        `${formatLayer(layer)}: features of an imported base come from the tip only; give ${name} without a version`,
      );
    }
    const { config } = await this.importFor(layer, ctx, ahead);
    const theirs = await this.download(layer, "base");
    if (theirs.import !== undefined) {
      throw new StartError(`${name}: a feature of an imported base cannot import another base itself`);
    }
    let ancestor: Layer = { base: layer.base, layer: "base" };
    if (theirs.parent !== undefined) {
      const parent: Layer = { base: layer.base, layer: theirs.parent };
      const chain = [...children, layer.layer];
      if (chain.includes(parent.layer)) {
        throw new StartError(`${name}: its "parent" leads back to itself: ${[...chain, parent.layer].join(" → ")}`);
      }
      if (!ctx.imported.has(layerName(parent))) {
        console.log(note(`${name} is built on ${layerName(parent)}, which is added first`));
        await this.prepareImported(parent, chain, ctx, ahead);
      }
      ancestor = parent;
    }
    this.addStep(ctx, {
      layer,
      ancestor: this.view(await this.download(ancestor, "base"), config),
      theirs: this.view(theirs, config),
      mixin: false,
    });
    ctx.imported.set(name, layer);
  }

  /**
   * The import that brings the base of `layer` into the project. If the project has none yet, the first feature
   * given after it (`ahead`) that imports the base is added first; without one, the run stops.
   */
  private async importFor(
    layer: Layer,
    ctx: PrepareContext,
    ahead: Layer[],
  ): Promise<{ importer: Layer; config: ImportConfig }> {
    const { base } = layer;
    await this.scanImports(ctx);
    const found = ctx.imports.get(base);
    if (found !== undefined) return found;
    for (const next of ahead) {
      if (next.base !== ctx.projectBase.base || ctx.present.has(next.layer)) continue;
      const download = await this.download(this.withVersion(next, ctx.projectBase), "base");
      if (download.import?.base !== base) continue;
      console.log(
        note(`${layerName(layer)} needs the import of ${base}/base that ${layerName(next)} brings; it is added first`),
      );
      await this.prepareFeature(next, [], ctx);
      ctx.early.add(next.layer);
      const imported = ctx.imports.get(base);
      if (imported !== undefined) return imported;
    }
    const project = ctx.projectBase.base;
    throw new StartError(
      `${layerName(layer)} is a feature of the base ${base}: it can only be added to a ${project} project that has ` +
        `a feature importing ${base}/base, or gets one in the same run`,
    );
  }

  /**
   * A download as an import brings it into the project: only the files of its "paths", each at the path it gives,
   * and the files of its "json", cut down to the keys listed. Options of the layer's start.json go with the files.
   */
  private view(download: Download, config: ImportConfig): Download {
    const cached = this.views.get(download.dir);
    if (cached !== undefined) return cached;
    const dir = join(this.temp, `view-${this.views.size}`);
    const files: string[] = [];
    const options = new Map<string, FileOptions>();
    for (const file of download.files) {
      const entry = config.paths.find(({ from }) => within(file, from));
      if (entry === undefined) continue;
      const to = entry.to + file.slice(entry.from.length);
      mkdirSync(dirname(join(dir, to)), { recursive: true });
      copyFileSync(join(download.dir, file), join(dir, to)); // keeps the file mode
      files.push(to);
      const fileOptions = download.options.get(file);
      if (fileOptions !== undefined) options.set(to, fileOptions);
    }
    for (const [file, keys] of config.json) {
      if (!download.files.includes(file)) continue;
      let data: unknown;
      try {
        data = JSON.parse(readFileSync(join(download.dir, file), "utf8"));
      } catch {
        data = undefined;
      }
      if (typeof data !== "object" || data === null || Array.isArray(data)) {
        throw new StartError(`${download.label}: ${file} is not a JSON object, so its keys cannot be imported`);
      }
      const object = data as Record<string, unknown>;
      const picked = keys.filter((key) => Object.hasOwn(object, key)).map((key) => [key, object[key]] as const);
      if (picked.length === 0) continue;
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), JSON.stringify(Object.fromEntries(picked), null, 2) + "\n");
      files.push(file);
      options.set(file, { strategy: "json", imported: true });
    }
    const view: Download = { ...download, dir, files: files.sort(), options };
    this.views.set(download.dir, view);
    return view;
  }

  /**
   * Prepares a feature of the project's base, and adds it to ctx; `children` are the stacked features that led to
   * it, if any. A stacked feature's parent is prepared first, unless the project has it.
   */
  private async prepareFeature(requestedLayer: Layer, children: string[], ctx: PrepareContext): Promise<void> {
    const { projectBase, present } = ctx;
    const base = projectBase.base;
    const layer = this.withVersion(requestedLayer, projectBase);
    const theirs = await this.download(layer, "base");
    let ancestor = ancestorOf(layer);

    if (theirs.parent !== undefined) {
      // A stacked feature: its parent is added first, and is its ancestor. Tips only (see "Stacked features" in docs/layers.md).
      const name = layerName({ base, layer: layer.layer });
      const parent: Layer = { base, layer: theirs.parent };
      if (layer.version !== undefined) {
        throw new StartError(
          `${formatLayer(layer)}: ${name} is built on ${formatLayer(parent)}, and such features have no ` +
            `releases yet; it can only be added without a version, to a project started without one`,
        );
      }
      const chain = [...children, layer.layer];
      if (chain.includes(parent.layer)) {
        throw new StartError(`${name}: its "parent" leads back to itself: ${[...chain, parent.layer].join(" → ")}`);
      }
      if (!present.has(parent.layer)) {
        console.log(note(`${name} is built on ${formatLayer(parent)}, which is added first`));
        await this.prepareFeature(parent, chain, ctx);
      }
      const inProject = present.get(parent.layer)!;
      if (inProject.version !== undefined) {
        console.log(
          warning(
            `${name} was built on the tip of ${formatLayer(parent)}, but the project has ` +
              `${formatLayer(inProject)}; check that the changes ${formatLayer(parent)} made since are still there`,
          ),
        );
      }
      ancestor = parent;
    } else if (formatLayer(ancestor) !== formatLayer(projectBase)) {
      console.log(
        warning(
          `${formatLayer(layer)} was built on ${formatLayer(ancestor)}, but the project started from ` +
            `${formatLayer(projectBase)}; check that the changes ${base}/base made in between are still there`,
        ),
      );
    }
    const combined = await this.combine(layer, ctx);
    const step: PreparedStep =
      combined !== undefined
        ? { layer, ...combined, mixin: false }
        : { layer, ancestor: await this.download(ancestor, "base"), theirs, mixin: false };
    // The layer applied decides: a combination has the start.json of the two features it joins.
    const config = step.theirs.import;
    const imported = config === undefined ? undefined : await this.prepareImport(layer, config, ctx);
    if (imported !== undefined) step.import = imported;
    this.addStep(ctx, step);
    if (combined !== undefined) present.set(combined.combination.layer, combined.combination);
    present.set(layer.layer, layer);
  }

  /**
   * The combination to add a feature as, if the repo has one that joins it with a feature the project has, or
   * gets earlier in this run: e.g. solid/prettier+tailwindcss for tailwindcss when the project has prettier. Its
   * ancestor is that other feature, so the diff is the feature plus what the combination adds. Tips only: none for
   * a project started from a base release, a feature given with a version, or another feature at a release.
   */
  private async combine(
    layer: Layer,
    { projectBase, present }: PrepareContext,
  ): Promise<{ combination: Layer; ancestor: Download; theirs: Download } | undefined> {
    if (projectBase.version !== undefined || layer.version !== undefined) return undefined;
    // With no other feature in the project, there is nothing to join, and no need to ask the repo.
    if (![...present.keys()].some((name) => name !== "base" && !looksLikeCombination(name))) return undefined;
    const base = projectBase.base;
    const candidates = this.combinationsOf(base).flatMap((name) => {
      const [a, b] = joinedFeatures(name)!;
      const other = a === layer.layer ? b : b === layer.layer ? a : undefined;
      return other !== undefined && present.has(other) && !present.has(name) ? [{ name, other }] : [];
    });
    const usable = candidates.filter(({ name, other }) => {
      const inProject = present.get(other)!;
      if (inProject.version === undefined) return true;
      console.log(
        warning(
          `${base}/${name} is not added: it was built on the tip of ${base}/${other}, but the project ` +
            `has ${formatLayer(inProject)}`,
        ),
      );
      return false;
    });
    const [chosen, ...more] = usable;
    if (chosen === undefined) return undefined;
    for (const { name } of more) {
      console.log(
        warning(
          `${base}/${name} is not added: ${layerName(layer)} is added as ${base}/${chosen.name}, and only ` +
            `one combination is added per feature`,
        ),
      );
    }
    const combination: Layer = { base, layer: chosen.name };
    return {
      combination,
      ancestor: await this.download({ base, layer: chosen.other }, "base"),
      theirs: await this.download(combination, "base"),
    };
  }

  /**
   * The combinations of the base in the repo, listed once per run. If they cannot be listed (offline, or the
   * listing fails), it warns, and no combination is added.
   */
  private combinationsOf(base: string): string[] {
    if (this.combinations === undefined) {
      try {
        this.combinations = listCombinations(this.source.repo, base, this.source.fetch);
        if (this.combinations === undefined) {
          console.log(warning(`offline, so the combinations of ${base} cannot be looked up; none are added`));
        }
      } catch (error) {
        if (!(error instanceof StartError)) throw error;
        console.log(warning(`${error.message}; no combinations are added`));
      }
      this.combinations ??= [];
    }
    return this.combinations;
  }

  /** Prepares a mixin feature: its mixin base, at the release it was built on, is both the frame and the ancestor. */
  private async prepareMixin(layer: Layer): Promise<PreparedStep> {
    const ancestor = await this.download(ancestorOf(layer), "mixin");
    const theirs = await this.download(layer, "mixin");
    if (theirs.parent !== undefined) {
      throw new StartError(
        `${layerName(layer)}: "parent" is not supported for mixin features (start.json names "${theirs.parent}")`,
      );
    }
    return { layer, ancestor, theirs, mixin: true };
  }

  /**
   * Adds the prepared layers to the project, in order. The manifest's mixins tell which mixin bases the project
   * already has.
   *
   * The manifest gets every layer of the run first, and is saved (`save`; not in a dry run) before the first one
   * is added, so start.json lists them all from the start. It is saved again only when a layer is not added
   * after all. A layer is never left half added (see pending.ts):
   * - A layer that leaves files to fix by hand stops the run. manifest.pending then holds that layer and the ones
   *   not added yet, and its files. The project's files as they were before that layer stay in .start-pending,
   *   for continue --abort.
   * - On an unexpected error, the files the layer has changed so far are put back, and it and the layers after it
   *   are taken out of the manifest again.
   */
  applyLayers(manifest: Manifest, steps: PreparedStep[], save: () => void): void {
    /** Mixins whose base is in the project. */
    const mixinBases = new Set(manifest.mixins.map((mixin) => mixin.base));
    const write = () => {
      if (!this.dryRun) save();
    };
    /** The layers from index on: the one being added, and the ones after it, each with its combination. */
    const layersFrom = (i: number) => steps.slice(i).flatMap(layersOf);
    /** The backup for the layer at index: it names that layer and the ones after it. */
    const backup = (index: number) => {
      const rest = layersFrom(index).map(formatLayer);
      this.backup = this.dryRun || rest.length === 0 ? undefined : new Backup(this.project, rest);
    };
    for (const step of steps) (step.mixin ? manifest.mixins : manifest.layers).push(...layersOf(step));
    if (this.newNotes.length > 0) manifest.notes = [...(manifest.notes ?? []), ...this.newNotes];
    let index = 0;
    try {
      // Before the manifest lists the layers: from here on, a run that is killed can be undone.
      backup(0);
      write();
      for (; index < steps.length; index++) {
        const { layer, combination, ancestor, theirs, mixin, import: imported } = steps[index]!;
        this.conflicts.clear();
        if (index > 0) backup(index);
        if (mixin && !mixinBases.has(layer.base)) {
          this.merge(ancestor.label, this.empty, ancestor, { existing: "keep" });
          mixinBases.add(layer.base);
        }
        this.merge(formatStep(layersOf(steps[index]!)), ancestor, theirs);
        if (imported !== undefined) this.merge(imported.theirs.label, imported.ancestor, imported.theirs);

        if (this.conflicts.size > 0) {
          const [first, ...rest] = layersFrom(index);
          const layers: Pending["layers"] = [first!, ...rest];
          const pending = { layers, files: [...this.conflicts.keys()] };
          manifest.pending = pending;
          write();
          if (!this.dryRun) this.writeGuide({ ...manifest, pending }, ...this.conflictLabels);
          return;
        }
      }
      if (!this.dryRun) Backup.drop(this.project);
    } catch (error) {
      this.rollBack(manifest, layersFrom(index), write);
      throw error;
    }
  }

  /**
   * After adding a layer failed: puts the project's files back as they were before it, if it has any, and takes it
   * and the layers after it (`rest`) out of the manifest again.
   */
  private rollBack(manifest: Manifest, rest: Layer[], write: () => void): void {
    if (!this.dryRun && rest.length > 0) {
      const names = rest.map(formatLayer).join(", ");
      try {
        Backup.restore(this.project);
        console.error(
          `\n${item(ICON.skip, `${formatLayer(rest[0]!)} could not be added; the changes it had made are taken out again. Not added: ${names}`)}`,
        );
      } catch {
        // .start-pending stays, so continue --abort can still take the changes out (see interruptedLayers()).
        console.error(
          `\n${item(ICON.warn, `${formatLayer(rest[0]!)} could not be added, and the changes it had made could not be taken out again. Not added: ${names}`)}\n` +
            next("Once the cause is gone, take them out with:", rerun(this.source.args).abort),
        );
      }
    }
    removeLayers(manifest, rest);
    try {
      write();
    } catch {
      // The manifest itself cannot be written; the error that brought us here says more.
    }
  }

  /**
   * The latest release x.y.z of a feature built on the base release x.y.0. Offline, the releases cannot be listed,
   * so it warns and takes x.y.0.
   */
  private latestPatch(layer: Layer, baseVersion: string): string {
    const name = layerName(layer);
    const base = requireVersion(baseVersion);
    const minor = `${base.major}.${base.minor}`;
    const versions = listReleases(this.source.repo, name, this.source.fetch);
    if (versions === undefined) {
      console.log(
        warning(
          `offline, so the latest ${minor}.x release of ${name} cannot be looked up; using ${baseVersion} ` +
            `(give ${layer.layer}@<version> for a later one)`,
        ),
      );
      return baseVersion;
    }
    const latest = latestVersion(versions, base);
    if (latest === undefined) {
      throw new StartError(`${name} has no ${minor}.x release to go with ${layer.base}/base@${baseVersion}`);
    }
    return formatVersion(latest);
  }

  /** Merges theirs into the project, against the ancestor, and prints what happened. */
  private merge(name: string, ancestor: Download, theirs: Download, options: Pick<MergeInput, "existing"> = {}): void {
    const scratch = mkdtempSync(join(this.temp, "scratch-"));
    if (this.dryRun) this.shadow([...ancestor.files, ...theirs.files]);
    this.backup?.add(changedPaths(ancestor, theirs));
    // The options of the layer being added decide how its files are merged.
    const results = mergeFeature({
      project: this.target,
      ancestor,
      theirs,
      scratch,
      options: theirs.options,
      ...options,
    });
    printResults(name, results, this.dryRun);
    for (const result of results) {
      if (STOPS.has(result.action)) {
        this.conflicts.set(result.path, result);
        this.conflictLabels = [ancestor.label, theirs.label];
      } else if (result.action === "delete") {
        this.conflicts.delete(result.path);
      }
    }
  }

  /**
   * Dry run: copies what the project has at each of the paths into the shadow folder, once: the file, or whatever
   * is in its way (a folder at the path, or a file where one of its folders should be). A path is never copied
   * again, so what an earlier layer did to it in the shadow folder stays.
   */
  private shadow(paths: string[]): void {
    for (const path of paths) {
      if (this.shadowed.has(path)) continue;
      this.shadowed.add(path);
      const parts = path.split("/");
      for (let i = 1; i <= parts.length; i++) {
        const part = parts.slice(0, i).join("/");
        const stat = statSync(join(this.project, part), { throwIfNoEntry: false });
        if (stat === undefined) break;
        if (stat.isDirectory() && i < parts.length) continue;
        if (this.copied.has(part)) break;
        this.copied.add(part);
        try {
          mkdirSync(dirname(join(this.target, part)), { recursive: true });
          cpSync(join(this.project, part), join(this.target, part), { recursive: true });
        } catch {
          // An earlier layer changed the shape of this path in the shadow folder (a file became a folder, or
          // the other way round); what it left there is what counts.
        }
        break;
      }
    }
  }

  /**
   * Leaves .start-pending/CONFLICTS.md, a guide to fixing the conflicts for the User or an AI agent. Only a help:
   * if it cannot be written, the run still stops as it should, with a warning.
   */
  private writeGuide(manifest: Manifest & { pending: Pending }, ancestorLabel: string, theirsLabel: string): void {
    try {
      writeGuide(this.project, {
        manifest,
        conflicts: [...this.conflicts.values()],
        ancestorLabel,
        theirsLabel,
        how: rerun(this.source.args),
      });
    } catch (error) {
      console.error(item(ICON.warn, `cannot write ${GUIDE_PATH}: ${error instanceof Error ? error.message : error}`));
    }
  }

  /**
   * Prints where the run stopped, and how to go on: the usual way first, the others as rows under it. The files to
   * fix are in the rows of the layer above, as conflict, keep or start-new.
   *
   *   ❌ Stopped at solid/pwa · 1 file to fix
   *
   *   👉 Fix it in my-app, then run there:
   *      npx @libstash/start continue
   *
   *      🤖 Fix with an AI agent:
   *         Fix the conflicts as .start-pending/CONFLICTS.md describes.
   *
   *      ↩️  Or take it out:
   *         npx @libstash/start continue --abort
   */
  printStopped(pending: Pending, where: string): void {
    const { step, rest } = splitStep(pending.layers);
    const layer = formatStep(step);
    const remaining = namesToAdd(rest).join(", ");
    const count = this.conflicts.size;
    const stopped = (verb: string) =>
      heading(ICON.fail, `${verb} at ${layer}`, undefined, "red") +
      style.dim(` · ${count} file${count === 1 ? "" : "s"} to fix`);
    if (this.dryRun) {
      const lines = ["", stopped("Would stop")];
      if (remaining !== "") lines.push("", item(ICON.skip, `Not reached: ${remaining}`));
      console.log([...lines, ""].join("\n"));
      return;
    }
    const how = rerun(this.source.args);
    const them = count === 1 ? "it" : "them";
    const folder = where === "." ? "" : ` in ${where}`;
    const there = how.inProject && where !== "." ? " there" : "";
    const addRest = remaining === "" ? "" : `, to add the rest (${remaining})`;
    const others = labelled([
      ...openRow(),
      [ICON.agent, "Fix with an AI agent:", AGENT_PROMPT],
      [ICON.undo, remaining === "" ? "Or take it out:" : "Or take it out, and the rest:", style.bold(how.abort)],
    ]);
    console.log(
      [
        "",
        stopped("Stopped"),
        "",
        next(`Fix ${them}${folder}, then run${there}${addRest}:`, how.continue),
        "",
        ...others,
        "",
      ].join("\n"),
    );
  }
}

/** Runs fn with a new Session, and removes its temp folder afterwards. */
export async function withSession<T>(
  project: string,
  source: Source,
  fn: (session: Session) => Promise<T>,
  { dryRun = false, name }: { dryRun?: boolean; name?: string | undefined } = {},
): Promise<T> {
  const temp = mkdtempSync(join(tmpdir(), "sk-"));
  try {
    return await fn(new Session(project, source, temp, dryRun, name));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/**
 * What a merge did, file by file:
 *
 *   ✅ Added solid/prettier (as solid/prettier+tailwindcss) · 2 files
 *
 *      write     src/index.css
 *      conflict  vite.config.ts  2 conflicts
 *
 * A layer that leaves files to fix is headed "❌ Added <layer> with conflicts" (or "with files to fix", when none of them
 * has conflict markers).
 */
function printResults(name: string, results: FileResult[], dryRun: boolean): void {
  const verb = dryRun ? "Would add" : "Added";
  const stops = results.some(({ action }) => STOPS.has(action));
  const count = results.length;
  const files = count === 0 ? "no file changes" : `${count} file${count === 1 ? "" : "s"}`;
  const fix = results.some(({ action }) => action === "conflict") ? " with conflicts" : " with files to fix";
  const head = (icon: string, color?: "red") =>
    `${heading(icon, `${verb} ${name}${color ? fix : ""}`, undefined, color)}${style.dim(` · ${files}`)}`;
  if (count === 0) {
    console.log(`\n${head(ICON.ok)}`);
    return;
  }
  const cells = results.map(({ path, action, note }) => [
    action === "conflict" ? style.red(action) : STOPS.has(action) ? style.yellow(action) : action,
    path,
    note === undefined ? "" : style.dim(note),
  ]);
  console.log(["", stops ? head(ICON.fail, "red") : head(ICON.ok), "", ...rows(cells)].join("\n"));
}

/**
 * A note with the fixed word {current} replaced by the name of the layer it was read from (e.g. docker/node), in
 * every field. So a mixin base can have a note every feature inherits, about that feature: "with": "{current}" is
 * then the feature added again. The name is checked by NAME; {current} is not a template language.
 */
function withCurrent(note: LayerNote, layer: string): LayerNote {
  const put = (text: string) => text.replaceAll(CURRENT, layer);
  return {
    text: put(note.text),
    ...(note.with !== undefined && { with: put(note.with) }),
    ...(note.files !== undefined && { files: note.files.map(put) }),
    ...(note.check !== undefined && { check: put(note.check) }),
  };
}

/**
 * All the notes of the project (the manifest's), grouped by the layer they come from and the one they are about,
 * with how to apply them with an AI agent; none: nothing. Starts with an empty line. Every text a layer wrote is printed without
 * its control characters, so a layer cannot send the terminal escape codes.
 *
 *   📝 Notes (1)
 *
 *      solid/base with docker/node
 *         Add `-- --host` to `npm run dev` in compose.yaml to make Vite reachable from outside the container.
 *         compose.yaml · check: `docker compose up`, then http://localhost:3000 shows the app.
 *
 *      🤖 Apply them with an AI agent:
 *         Apply the notes in start.json: make each change not made yet, and confirm its check.
 */
export function formatNotes(notes: ProjectNote[] | undefined): string[] {
  if (notes === undefined || notes.length === 0) return [];
  const groups = new Map<string, ProjectNote[]>();
  for (const note of notes) {
    const key = note.with === undefined ? note.from : `${note.from} with ${note.with}`;
    groups.set(key, [...(groups.get(key) ?? []), note]);
  }
  const lines = ["", heading(ICON.notes, "Notes", notes.length)];
  for (const [key, group] of groups) {
    lines.push("", ...indent([printable(key)]));
    for (const note of group) {
      const extra = [
        ...(note.files === undefined ? [] : [note.files.map(printable).join(", ")]),
        ...(note.check === undefined ? [] : [`check: ${printable(note.check)}`]),
      ];
      const body = [...printable(note.text).split("\n"), ...(extra.length === 0 ? [] : [style.dim(extra.join(" · "))])];
      lines.push(...indent(body, 6));
    }
  }
  return [...lines, "", ...labelled([[ICON.agent, "Apply them with an AI agent:", NOTES_PROMPT]])];
}

/** What the User tells an AI agent started in the project's folder, to apply the notes; on a line of its own. */
export const NOTES_PROMPT = "Apply the notes in start.json: make each change not made yet, and confirm its check.";

/** Text from a layer, without control characters other than newlines and tabs: no terminal escape codes. */
function printable(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
}

/** The actions that leave a file for the User to fix by hand. */
const STOPS = new Set<FileResult["action"]>(["conflict", "start-new", "keep"]);

/** A line while the layers are prepared: something the User should know, e.g. a feature added first. */
function note(text: string): string {
  return item(ICON.info, text);
}

/** A line while the layers are prepared: something that may need a look afterwards. */
function warning(text: string): string {
  return item(ICON.warn, text, "yellow");
}

/** A line while the layers are prepared: a layer given that is not added again. */
function skipped(text: string): string {
  return item(ICON.skip, text);
}
