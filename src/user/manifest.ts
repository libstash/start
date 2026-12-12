/*
 * start.json, the manifest of a User's project: the layers it was built from, in the order they were applied.
 *
 *   {
 *     "layers": ["solid/base", "solid/tailwindcss", "solid/pwa@1.2.3"],
 *     "mixins": ["docker/node", "docker/node", "docker/python"]
 *   }
 *
 * layers: the first is always the base (<base>/base), followed by its features (<base>/<feature>), and the
 * features of a base the project imports (e.g. cloudflare/hono, after solid/worker, which imports cloudflare/base;
 * see "Imports" in docs/imports.md). The imported base itself is not listed: it comes with the feature that imports it.
 * mixins (left out when there are none): the mixin features (<mixin>/<feature>) added, once per time they were
 * added, so the same one can appear more than once. Mixin bases are not listed: a mixin's base is in the project
 * when any of its features is. No mixin has the project's base name.
 * A layer without a version was downloaded from the tip of its branch; <layer>@<version> is a release (the tag of
 * that name, see version.ts).
 * Both lists hold every layer of a run from its start, before the first is added. If a layer then stops the run
 * with conflicts (see pending.ts), pending says which of them are not done: the layer with the conflicts first, then
 * the ones not added yet, in the order they will be added; and the files to fix by hand:
 *
 *     "pending": { "layers": ["solid/pwa", "solid/env", "docker/node"], "files": ["vite.config.js"] }
 *
 * pending is there only while a layer waits for its conflicts to be fixed.
 *
 * A combination (<base>/<a>+<b>, see shared/combination.ts) is listed right after the feature it was added with,
 * in layers and in pending.layers alike: "solid/tailwindcss", "solid/prettier+tailwindcss".
 *
 * Not to be confused with a layer's own start.json (see shared/layer-config.ts), which never reaches the project.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { joinedFeatures } from "../shared/combination.ts";
import { StartError } from "../shared/errors.ts";
import { NAME } from "../shared/name.ts";
import { VERSION } from "../shared/version.ts";

export const MANIFEST = "start.json";

export interface Layer {
  base: string;
  /** "base" for the base itself, else the feature name. */
  layer: string;
  version?: string;
}

/** The layer's name without its version, e.g. solid/tailwindcss. */
export function layerName({ base, layer }: Layer): string {
  return `${base}/${layer}`;
}

/** e.g. solid/tailwindcss or solid/tailwindcss@1.2.0. */
export function formatLayer(layer: Layer): string {
  return layer.version === undefined ? layerName(layer) : `${layerName(layer)}@${layer.version}`;
}

/** Whether the layer is a combination of two features, e.g. solid/prettier+tailwindcss. */
export function isCombination(layer: Layer): boolean {
  return joinedFeatures(layer.layer) !== undefined;
}

/**
 * Splits pending.layers (or the layers of a run from some point on) into the first layer, with the combination it
 * was added with, if any, and the rest. A combination always follows the feature it came with.
 */
export function splitStep(layers: Layer[]): { step: Layer[]; rest: Layer[] } {
  const length = layers.length > 1 && isCombination(layers[1]!) ? 2 : 1;
  return { step: layers.slice(0, length), rest: layers.slice(length) };
}

/** A step's layers for messages: solid/tailwindcss, or solid/tailwindcss (as solid/prettier+tailwindcss). */
export function formatStep([layer, combination]: Layer[]): string {
  const name = formatLayer(layer!);
  return combination === undefined ? name : `${name} (as ${formatLayer(combination)})`;
}

/**
 * The layers to name to add them again, e.g. after continue --abort: combinations are left out, as they come by
 * themselves with their features.
 */
export function namesToAdd(layers: Layer[]): string[] {
  return layers.filter((layer) => !isCombination(layer)).map(formatLayer);
}

/** Parses <base>/<layer>[@<version>]; the layer may be a combination (<a>+<b>). */
export function parseLayer(spec: string): Layer {
  const match = /^([^/@]+)\/([^/@]+)(?:@(.+))?$/.exec(spec);
  if (!match) throw new StartError(`invalid layer "${spec}": expected <base>/<layer>[@<version>]`);
  const [, base, layer, version] = match as unknown as [string, string, string, string | undefined];
  if (!NAME.test(base) || !(NAME.test(layer) || joinedFeatures(layer) !== undefined))
    throw new StartError(`invalid layer "${spec}": invalid name`);
  if (version !== undefined && !VERSION.test(version)) {
    throw new StartError(`invalid layer "${spec}": invalid version "${version}"`);
  }
  return version === undefined ? { base, layer } : { base, layer, version };
}

/**
 * Checks that the base comes first, no other layer is a base, and no layer appears twice. Features of another base
 * are those of an imported base.
 */
function checkLayers(layers: Layer[]): void {
  const [first, ...features] = layers;
  if (first?.layer !== "base") throw new StartError(`${MANIFEST}: the first layer must be a base (<base>/base)`);
  const seen = new Set<string>();
  for (const layer of features) {
    if (layer.layer === "base") throw new StartError(`${MANIFEST}: only the first layer can be a base`);
    if (seen.has(layerName(layer))) throw new StartError(`${MANIFEST}: ${layerName(layer)} appears twice`);
    seen.add(layerName(layer));
  }
}

/** Checks that every mixin is a mixin feature, not a mixin base, and none is named as the project's base. */
function checkMixins(base: string, mixins: Layer[]): void {
  for (const mixin of mixins) {
    const name = formatLayer(mixin);
    if (mixin.layer === "base")
      throw new StartError(`${MANIFEST}: ${name}: mixin bases are not listed, only their features`);
    if (mixin.base === base) throw new StartError(`${MANIFEST}: mixin ${name} has the name of the project's base`);
  }
}

/** A run that stopped at a layer with conflicts, until continue goes on with it or takes the layer out again. */
export interface Pending {
  /**
   * The layers of the run that are not done, all listed in the manifest's layers or mixins too: first the one
   * that was added with conflicts, then the ones not added yet, in the order they will be added.
   */
  layers: [Layer, ...Layer[]];
  /** The files of the first layer to fix by hand, relative to the project. */
  files: string[];
}

export interface Manifest {
  layers: Layer[];
  mixins: Layer[];
  pending?: Pending;
}

/** Checks both lists, as checkLayers and checkMixins do. */
function checkManifest({ layers, mixins }: Manifest): void {
  checkLayers(layers);
  checkMixins(layers[0]!.base, mixins);
}

export function writeManifest(project: string, manifest: Manifest): void {
  checkManifest(manifest);
  const { layers, mixins, pending } = manifest;
  const data = {
    layers: layers.map(formatLayer),
    ...(mixins.length > 0 && { mixins: mixins.map(formatLayer) }),
    ...(pending !== undefined && {
      pending: { layers: pending.layers.map(formatLayer), files: pending.files },
    }),
  };
  writeFileSync(join(project, MANIFEST), JSON.stringify(data, null, 2) + "\n");
}

/** readManifest(), with a message for a folder that has no manifest, which ends with `hint`. */
export function readProjectManifest(project: string, hint: string): Manifest {
  if (!existsSync(join(project, MANIFEST))) throw new StartError(`no ${MANIFEST} here; ${hint}`);
  return readManifest(project);
}

export function readManifest(project: string): Manifest {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(join(project, MANIFEST), "utf8"));
  } catch (error) {
    throw new StartError(`cannot read ${MANIFEST}: ${(error as Error).message}`);
  }
  const { layers, mixins = [], pending } = (data ?? {}) as { layers?: unknown; mixins?: unknown; pending?: unknown };
  const manifest: Manifest = { layers: parseList("layers", layers), mixins: parseList("mixins", mixins) };
  checkManifest(manifest);
  if (pending !== undefined) manifest.pending = parsePending(pending);
  return manifest;
}

function parsePending(data: unknown): Pending {
  const { layers, files } = (data ?? {}) as { layers?: unknown; files?: unknown };
  const [first, ...rest] = parseList("pending.layers", layers);
  const fileList = stringList("pending.files", files);
  if (first === undefined) throw new StartError(`${MANIFEST}: "pending.layers" must name a layer`);
  return { layers: [first, ...rest], files: fileList };
}

/**
 * Takes layers out of the manifest's layers and mixins. A mixin feature listed more than once loses its last
 * entry, once for each time it is given. A layer the manifest does not list stops with an error, or is passed
 * over when `strict` is false.
 */
export function removeLayers(manifest: Manifest, layers: Layer[], strict = true): void {
  const base = manifest.layers[0]!.base;
  for (const layer of [...layers].reverse()) {
    // Features of an imported base are in layers too; a base and a mixin never share a name.
    const imported = layer.base !== base && manifest.layers.some((other) => layerName(other) === layerName(layer));
    const list = layer.base === base || imported ? manifest.layers : manifest.mixins;
    const index = list.map(formatLayer).lastIndexOf(formatLayer(layer));
    // The base is never taken out.
    const isBase = list === manifest.layers && index === 0;
    if (index === -1 || isBase) {
      if (!strict) continue;
      throw new StartError(`${MANIFEST}: ${formatLayer(layer)} is pending, but not in the list of layers`);
    }
    list.splice(index, 1);
  }
}

function parseList(key: string, list: unknown): Layer[] {
  return stringList(key, list).map(parseLayer);
}

function stringList(key: string, value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new StartError(`${MANIFEST}: "${key}" must be a list of strings`);
  }
  return value;
}
