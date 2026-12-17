/*
 * What the Dev commands read from the layer branches: a layer's start.json, and the parent of a stacked feature
 * (see "Stacked features" in docs/layers.md).
 */
import { looksLikeCombination } from "../shared/combination.ts";
import { StartError } from "../shared/errors.ts";
import { tryGit } from "../shared/git.ts";
import { LAYER_CONFIG, parseLayerConfig, type LayerConfig } from "../shared/layer-config.ts";
import { ICON, layerIcon } from "../shared/output.ts";

/**
 * Splits a <base>[/<feature>] argument; the feature defaults to "base". Stops with `usage` when a part is empty or
 * there are more than two.
 */
export function parseLayerName(name: string, usage: string): { base: string; feature: string; branch: string } {
  const [base, feature = "base", ...rest] = name.split("/");
  if (rest.length > 0 || !base || !feature) throw new StartError(`invalid name "${name}"\n${usage}`);
  return { base, feature, branch: `${base}/${feature}` };
}

/** The layer's settings, from start.json at `ref` (default: the local branch). Throws a StartError if invalid. */
/**
 * The icon of a layer branch, as the User CLI lists layers: 🏠 base, 🧩 feature, 🔗 combination, 🔌 a mixin's
 * base or feature, or the one a rule in LAYER_ICON_RULES gives it. Reads its start.json, so call it while the
 * branch is there.
 */
export function branchIcon(root: string, branch: string): string {
  const layer = branch.split("/")[1] ?? "";
  let mixin = false;
  try {
    mixin = readLayerConfig(root, branch).type === "mixin";
  } catch (error) {
    if (!(error instanceof StartError)) throw error; // a start.json that is not valid: by its name only
  }
  const kind = mixin
    ? ICON.mixin
    : layer === "base"
      ? ICON.base
      : looksLikeCombination(layer)
        ? ICON.join
        : ICON.feature;
  return layerIcon(branch, kind);
}

export function readLayerConfig(root: string, branch: string, ref = `refs/heads/${branch}`): LayerConfig {
  const file = tryGit(["show", `${ref}:${LAYER_CONFIG}`], { cwd: root });
  return parseLayerConfig(file.ok ? file.stdout : undefined, branch);
}

/**
 * Orders features so that every stacked feature comes after its parent: by name, a parent's children right after
 * it. `parents` gives each feature's parent, if it has one. A feature whose parent is not among the features, or
 * that is part of a cycle, is placed as if it had none.
 */
export function parentsFirst(features: string[], parents: Map<string, string | undefined>): string[] {
  const sorted = [...features].sort();
  const result: string[] = [];
  const add = (feature: string) => {
    if (result.includes(feature)) return;
    result.push(feature);
    for (const child of sorted) if (parents.get(child) === feature) add(child);
  };
  for (const feature of sorted) {
    const parent = parents.get(feature);
    if (parent === undefined || !sorted.includes(parent)) add(feature);
  }
  for (const feature of sorted) add(feature); // cycles
  return result;
}

/** The features a stacked feature is built on, nearest first: its parent, the parent's parent, ... */
export function parentChain(feature: string, parents: Map<string, string | undefined>): string[] {
  const chain: string[] = [];
  for (let parent = parents.get(feature); parent !== undefined && !chain.includes(parent);) {
    chain.push(parent);
    parent = parents.get(parent);
  }
  return chain;
}
