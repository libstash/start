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
 * changes its own would otherwise conflict in every feature built on it. And where either side added or changed
 * "notes" and the text merge conflicts, the whole file is merged key by key (mergeJson()), so a base adding a note
 * merges cleanly into a feature that added a note, an "import" or a "parent" at the same place; a note both changed
 * differently still conflicts. The merged file keeps the style of the sides: an object or list written on one line
 * there stays on one line.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
 * that line is the same change on both sides. When the text merge conflicts and both sides changed "notes", the file
 * is merged key by key instead, if that merges. Any other conflict is left with markers, as git leaves it.
 */
function mergeLayerConfig(ancestor: string, ours: string, theirs: string): number {
  const [base, mine, other] = [ancestor, ours, theirs].map((path) => {
    try {
      return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown> | null;
    } catch {
      return undefined;
    }
  });
  const description = (value: Record<string, unknown> | null | undefined) =>
    typeof value?.description === "string" ? value.description : undefined;
  const temp = mkdtempSync(join(tmpdir(), "sk-driver-"));
  try {
    // Theirs, with ours' description where both changed it.
    let theirsFile = theirs;
    const theirsText = readFileSync(theirs, "utf8");
    const [baseText, mineText, otherText] = [base, mine, other].map(description);
    const quoted = JSON.stringify(otherText);
    if (
      mineText !== undefined &&
      otherText !== undefined &&
      mineText !== baseText &&
      otherText !== baseText &&
      mineText !== otherText &&
      theirsText.split(quoted).length === 2
    ) {
      theirsFile = join(temp, "theirs");
      writeFileSync(theirsFile, theirsText.replace(quoted, JSON.stringify(mineText)));
    }
    const notes = (value: Record<string, unknown> | null | undefined) => JSON.stringify(value?.notes);
    const changedNotes = notes(mine) !== notes(base) || notes(other) !== notes(base);
    if (changedNotes && mine !== undefined && other !== undefined) {
      // The text merge on a copy first: only if it conflicts is the file merged key by key.
      const copy = join(temp, "ours");
      copyFileSync(ours, copy);
      const text = spawnSync("git", ["merge-file", "--quiet", copy, ancestor, theirsFile]);
      if (text.status === 0) {
        copyFileSync(copy, ours);
        return 0;
      }
      const ancestorText = readFileSync(ancestor);
      const merged = mergeJson(
        readFileSync(ours),
        ancestorText.length === 0 ? null : ancestorText,
        readFileSync(theirsFile),
      );
      if (merged !== null) {
        const sides = [readFileSync(ours, "utf8"), readFileSync(theirsFile, "utf8")];
        writeFileSync(ours, formatJson(JSON.parse(merged), sides) + "\n");
        return 0;
      }
    }
    return mergeText(ancestor, ours, theirsFile);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/**
 * JSON with two spaces, as Prettier writes it, keeping each object or list on one line where one of `sides` has it
 * so ({ "strategy": "json" }, ["compose.yaml"]); the root is never on one line.
 */
function formatJson(value: unknown, sides: string[], depth = 0): string {
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  const single = oneLine(value);
  if (depth > 0 && sides.some((side) => side.includes(single))) return single;
  const list = Array.isArray(value);
  const entries = list ? value.map((item): [string | undefined, unknown] => [undefined, item]) : Object.entries(value);
  if (entries.length === 0) return single;
  const pad = "  ".repeat(depth + 1);
  const lines = entries.map(([key, item]) => `${pad}${keyText(key)}${formatJson(item, sides, depth + 1)}`);
  return `${list ? "[" : "{"}\n${lines.join(",\n")}\n${"  ".repeat(depth)}${list ? "]" : "}"}`;
}

/** A JSON value on one line, as Prettier writes short ones: { "a": 1 }, ["a", "b"], {}. */
function oneLine(value: unknown): string {
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(oneLine).join(", ")}]`;
  const entries = Object.entries(value);
  return entries.length === 0 ? "{}" : `{ ${entries.map(([key, item]) => keyText(key) + oneLine(item)).join(", ")} }`;
}

function keyText(key: string | undefined): string {
  return key === undefined ? "" : `${JSON.stringify(key)}: `;
}
