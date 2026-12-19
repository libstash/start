/*
 * JSON written as Prettier writes it, keeping the style of the file it replaces: for start.json, by the merge driver
 * (merge-driver.ts) and dev:link (imports.ts).
 */

/**
 * JSON with two spaces, as Prettier writes it, keeping each object or list on one line where one of `sides` has it
 * so ({ "strategy": "json" }, ["compose.yaml"]); the root is never on one line.
 */
export function formatJson(value: unknown, sides: string[], depth = 0): string {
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
