/*
 * The git merge driver for files a layer's start.json marks "strategy": "json", e.g. package.json, and for the layer's
 * start.json itself. dev:update gives it to git merge (see withMergeConfig() in commands/update.ts), so a feature is
 * updated from its base the way the User CLI merges the file: key by key, with mergeJson(). A base that bumps a
 * dependency and a feature that adds one on the next line then merge without a conflict.
 *
 * Run by git, never by hand:
 *   node merge-driver.ts [--layer-config] <ancestor> <ours> <theirs> <ours label> <theirs label>
 * (git's %O %A %B). The result goes to <ours>. Exits 0 when merged. When both sides changed the same value, or a
 * side is not valid JSON, it falls back to git merge-file, which writes conflict markers into <ours>, and exits 1,
 * so git reports the file as a conflict.
 *
 * With --layer-config, for a layer's start.json: merged as text, as git would, except that where both sides changed
 * "description", ours is kept. Every feature sets its own description (see "Catalog" in docs/dev.md), so a base that
 * changes its own would otherwise conflict in every feature built on it.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeJson } from "../user/merge.ts";

const args = process.argv.slice(2);
const layerConfig = args[0] === "--layer-config";
const [ancestorPath, oursPath, theirsPath, oursLabel = "ours", theirsLabel = "theirs"] = layerConfig
  ? args.slice(1)
  : args;
if (ancestorPath === undefined || oursPath === undefined || theirsPath === undefined) {
  console.error("usage: merge-driver.ts [--layer-config] <ancestor> <ours> <theirs> [<ours label> <theirs label>]");
  process.exit(2);
}

if (layerConfig) process.exit(mergeLayerConfig(ancestorPath, oursPath, theirsPath));

const ancestor = readFileSync(ancestorPath);
// Without a common ancestor (both sides added the file), git passes an empty file.
const merged = mergeJson(readFileSync(oursPath), ancestor.length === 0 ? null : ancestor, readFileSync(theirsPath));
if (merged !== null) {
  writeFileSync(oursPath, merged);
  process.exit(0);
}

process.exit(mergeText(ancestorPath, oursPath, theirsPath));

/** A text merge into ours, as git would have done without the driver: 0 if clean, 1 with conflict markers. */
function mergeText(ancestor: string, ours: string, theirs: string): number {
  const text = spawnSync(
    "git",
    ["merge-file", "-L", oursLabel, "-L", "merge base", "-L", theirsLabel, ours, ancestor, theirs],
    { stdio: "inherit" },
  );
  return text.status === 0 ? 0 : 1;
}

/**
 * A layer's start.json: a text merge, but where both sides changed "description", theirs gets ours' line first, so
 * that line is the same change on both sides. Any other conflict is left with markers, as git leaves it.
 */
function mergeLayerConfig(ancestor: string, ours: string, theirs: string): number {
  const descriptions = [ancestor, ours, theirs].map((path) => {
    try {
      const value: unknown = JSON.parse(readFileSync(path, "utf8"));
      const description = (value as { description?: unknown } | null)?.description;
      return typeof description === "string" ? description : undefined;
    } catch {
      return undefined;
    }
  });
  const [base, mine, other] = descriptions;
  const theirsText = readFileSync(theirs, "utf8");
  const quoted = JSON.stringify(other);
  if (
    mine === undefined ||
    other === undefined ||
    mine === base ||
    other === base ||
    mine === other ||
    theirsText.split(quoted).length !== 2
  ) {
    return mergeText(ancestor, ours, theirs);
  }
  const temp = mkdtempSync(join(tmpdir(), "sk-driver-"));
  try {
    const kept = join(temp, "theirs");
    writeFileSync(kept, theirsText.replace(quoted, JSON.stringify(mine)));
    return mergeText(ancestor, ours, kept);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
