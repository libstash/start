/*
 * How the commands print: a title, group headings at the left edge with their lines indented under them, aligned
 * rows, and a last line that says what to do next. Each function returns the text; the caller prints it.
 *
 *   🔄 Cascade solid/base · 9 features
 *
 *      ✅ solid/dexie        already up to date
 *      ❌ solid/pwa          2 conflicts
 *
 *   ❌ Conflicts (1)
 *
 *      solid/pwa
 *         vite.config.ts
 *
 *   👉 Fix the 1 above, then run again:
 *      npm run dev:cascade solid
 *
 * Bold for titles, headings and the commands to copy; dim for counts, details and links; color only for what needs
 * the reader. Styles only on a terminal, and never with NO_COLOR (node:util styleText checks the stream).
 */
import { styleText } from "node:util";
import type { NextSteps } from "./errors.ts";

/** The symbols, in one place, so every command means the same by each. */
export const ICON = {
  run: "🔄",
  open: "📂",
  catalog: "📖",
  clear: "🧹",
  link: "🔗",
  folder: "📁",
  file: "📄",
  remove: "🗑️",
  keep: "📌",
  check: "🔍",
  create: "🚀",
  new: "🆕",
  compose: "🐳",
  add: "➕",
  continue: "⏩",
  info: "ℹ️",
  notes: "📝",
  /** The other ways to go on, after 👉: open the project, fix it with an AI agent, take the layer out. */
  agent: "🤖",
  undo: "↩️",
  /** The kinds of layer, as a run lists them. */
  base: "🏠",
  feature: "🧩",
  join: "🔗",
  mixin: "🔌",
  import: "📥",
  /** Where the code of a User CLI run comes from, when it is not the package on npm. */
  local: "🛠️",
  public: "🌐",
  private: "🔒",
  package: "📦",
  ok: "✅",
  fail: "❌",
  warn: "⚠️",
  wait: "⏸️",
  skip: "➖",
  remote: "⬇️",
  next: "👉",
} as const;

/**
 * Icons for particular layers, in place of the one for their kind (ICON.base, ICON.feature, ...), in the list of
 * a run: the first rule whose pattern matches the layer's name, <base>/<layer> without a version, wins. E.g.
 * { pattern: /^docker\//, icon: "🐳" }. Use full-width emoji, so the names stay aligned.
 */
export const LAYER_ICON_RULES: { pattern: RegExp; icon: string }[] = [{ pattern: /^docker\//, icon: "🐋" }];

/** The icon for a layer in the list of a run: the first rule that matches its name, else `icon`, for its kind. */
export function layerIcon(name: string, icon: string, rules = LAYER_ICON_RULES): string {
  const plain = name.split("@")[0]!;
  return rules.find(({ pattern }) => pattern.test(plain))?.icon ?? icon;
}

type Format = Parameters<typeof styleText>[0];

function paint(format: Format, text: string, stream: NodeJS.WriteStream = process.stdout): string {
  return styleText(format, text, { stream });
}

/** Text styles, for stdout; pass process.stderr for text that goes there. */
export const style = {
  bold: (text: string, stream?: NodeJS.WriteStream) => paint("bold", text, stream),
  dim: (text: string, stream?: NodeJS.WriteStream) => paint("dim", text, stream),
  red: (text: string, stream?: NodeJS.WriteStream) => paint("red", text, stream),
  green: (text: string, stream?: NodeJS.WriteStream) => paint("green", text, stream),
  yellow: (text: string, stream?: NodeJS.WriteStream) => paint("yellow", text, stream),
  cyan: (text: string, stream?: NodeJS.WriteStream) => paint("cyan", text, stream),
  /**
   * A vscode:// or https:// link: dim and underlined. Where the terminal takes hyperlinks, it shows `label` (default:
   * the url) and opens the url on Ctrl+click; elsewhere it is the url itself, the only form that works there.
   */
  link: (url: string, label = url, stream: NodeJS.WriteStream = process.stdout) => {
    const text = paint("dim", paint("underline", hyperlinks(stream) ? label : url, stream), stream);
    return hyperlinks(stream) ? hyperlink(url, text, stream) : text;
  },
};

/**
 * `text` as it is, opening `url` on Ctrl+click where the terminal takes hyperlinks (OSC 8); elsewhere only `text`.
 * Unlike style.link(), neither styled nor replaced by the url: for text that reads the same with or without the link.
 */
export function hyperlink(url: string, text: string, stream: NodeJS.WriteStream = process.stdout): string {
  return hyperlinks(stream) ? `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\` : text;
}

/**
 * Whether to print hyperlinks (OSC 8): on a terminal that takes styles, as VS Code's and most others take them too.
 * FORCE_HYPERLINK=1 or 0 overrides it, for a terminal that shows the escape codes, or for tests.
 */
function hyperlinks(stream: NodeJS.WriteStream): boolean {
  const force = process.env.FORCE_HYPERLINK;
  if (force !== undefined && force !== "") return force !== "0";
  return stream.isTTY === true && stream.hasColors?.() === true && process.env.TERM !== "dumb";
}

export type Color = "red" | "green" | "yellow" | "cyan";

/** The first line of a run: 🔄 Cascade solid/base · 9 features */
export function title(icon: string, text: string, detail?: string): string {
  return `${lead(icon)}${style.bold(text)}${detail === undefined ? "" : style.dim(` · ${detail}`)}`;
}

/** A group heading, at the left edge: ❌ Conflicts (1). `color` for a group that needs the reader. */
export function heading(icon: string, text: string, count?: number, color?: Color): string {
  const label = style.bold(color === undefined ? text : style[color](text));
  return `${lead(icon)}${label}${count === undefined ? "" : style.dim(` (${count})`)}`;
}

/** The widths of all columns but the last, by display width: for row(), when rows are printed one at a time. */
export function columnWidths(cells: string[][]): number[] {
  const widths: number[] = [];
  for (const row of cells) {
    for (const [i, cell] of row.slice(0, -1).entries()) widths[i] = Math.max(widths[i] ?? 0, displayWidth(cell));
  }
  return widths;
}

/**
 * One row: each cell but the last padded to its column's width, two spaces apart; an icon cell, one space. Further
 * lines of the last cell are indented to where it starts:
 *
 *   chk/behind  not merged up to chk/base
 *               npm run dev:update chk/behind
 */
export function row(cells: string[], widths: number[], indent = 3): string {
  const padded = cells.map((cell, i) => {
    if (i === cells.length - 1) return cell;
    if (isIcon(cell)) return lead(cell); // 3 columns, as a narrow one (⬇️) is drawn 1 wide
    const gap = 2;
    return cell + " ".repeat(Math.max(0, (widths[i] ?? 0) - displayWidth(cell)) + gap);
  });
  const [first = "", ...rest] = padded.pop()?.split("\n") ?? [];
  const start = " ".repeat(indent + displayWidth(padded.join("")));
  return [
    " ".repeat(indent) + (padded.join("") + first).trimEnd(),
    ...rest.map((line) => (start + line).trimEnd()),
  ].join("\n");
}

/** Rows of columns, indented under their heading, each column padded to its widest cell. */
export function rows(cells: string[][], indent = 3): string[] {
  const widths = columnWidths(cells);
  return cells.map((cells) => row(cells, widths, indent));
}

/** One line under a title, printed as it happens: an icon and its text, in a color if it needs the reader. */
export function item(icon: string, text: string, color?: Color): string {
  return `   ${lead(icon)}${color === undefined ? text : style[color](text)}`;
}

/** A count and its word: 1 layer, 6 layers. */
export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** A value with its icon and label, for labelled(). */
export type Labelled = [icon: string, label: string, value: string];

/**
 * Labelled values, indented by n, so they read as the lesser options under a 👉: each an icon and a dim label on
 * a line of its own, and its value indented under it, so a triple-click copies the value alone:
 *
 *      🤖 Fix with an AI agent:
 *         Fix the conflicts as .start-pending/CONFLICTS.md describes.
 *
 *      ↩️  Or take it out:
 *         npm run dev:continue .test/x -- --abort
 */
export function labelled(entries: Labelled[], n = 3): string[] {
  return entries.flatMap(([icon, label, value], i) => [
    ...(i === 0 ? [] : [""]), // an empty line between options
    ...indent([`${lead(icon)}${style.dim(label)}`, ...indent(value.split("\n"))], n),
  ]);
}

/** Indents each line by n spaces. */
export function indent(lines: string[], n = 3): string[] {
  return lines.map((line) => (line === "" ? line : " ".repeat(n) + line));
}

/**
 * A command to run: its arguments, each quoted for the shell where it needs it; or a string, printed as it is, for
 * one with placeholders (npm run dev:open <base>[/<feature>]).
 */
export type Command = string[] | string;

/**
 * What to do next, and the commands for it, each bold on a line of its own, so a triple-click copies it whole:
 *
 *   👉 Fix the 1 above, then run again:
 *      npm run dev:cascade solid
 *
 * Text in backticks is a name to stand out (`git add`, `description`): bold, without the backticks. Further lines
 * of the text are indented under the first.
 */
export function next(text: string, ...commands: Command[]): string {
  const [first = "", ...rest] = text.replace(/`([^`]+)`/g, (_, name: string) => style.bold(name)).split("\n");
  const lines = commands.map((command) => style.bold(typeof command === "string" ? command : shellCommand(command)));
  return [`${lead(ICON.next)}${first}`, ...indent([...rest, ...lines])].join("\n");
}

/** The arguments as one line to paste into a shell: each quoted in '...' unless it is safe as it is. */
export function shellCommand(args: string[]): string {
  return args.map((arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`)).join(" ");
}

/**
 * An error, for stderr: ❌ and its first line in bold red, further lines (what to do) indented under it, and an
 * empty line after, as after a report, to set it off from the next prompt.
 */
export function error(message: string, steps?: NextSteps): string {
  const [first = "", ...rest] = message.split("\n");
  const stream = process.stderr;
  const lines = [`${lead(ICON.fail)}${style.bold(style.red(first, stream), stream)}`, ...indent(rest)];
  if (steps !== undefined) {
    lines.push("", next(steps.text, ...(steps.commands ?? [])));
    const others = (steps.others ?? []).map(([icon, label, value]): Labelled => [icon, label, style.bold(value)]);
    if (others.length > 0) lines.push("", ...labelled(others, 0));
  }
  return [...lines, ""].join("\n");
}

/**
 * A --help text: the usage line bold, and the lines that open a section (unindented, ending in ":") dim.
 */
export function helpText(text: string): string {
  return text
    .split("\n")
    .map((line) => (line.startsWith("usage:") ? style.bold(line) : /^\S.*:$/.test(line) ? style.dim(line) : line))
    .join("\n");
}

/**
 * The columns a string takes in a terminal: none for ANSI codes and joiners, 2 for an emoji shown as one by
 * default (✅), 1 for one that needs U+FE0F to be (⚠️), as most terminals draw it narrow.
 */
export function displayWidth(text: string): number {
  let width = 0;
  for (const char of text.replace(/\x1b\[[0-9;]*m|\x1b\]8;;[^\x1b]*\x1b\\/g, "")) {
    if (/[\u{200D}\u{FE0E}\u{FE0F}\p{Mn}]/u.test(char)) continue;
    width += /\p{Emoji_Presentation}/u.test(char) ? 2 : 1;
  }
  return width;
}

/** An icon and the space after it, 3 columns in all, as the lines under it are indented by 3. */
function lead(icon: string): string {
  return icon + " ".repeat(Math.max(1, 3 - displayWidth(icon)));
}

function isIcon(cell: string): boolean {
  return (Object.values(ICON) as string[]).includes(cell) || LAYER_ICON_RULES.some(({ icon }) => icon === cell);
}
