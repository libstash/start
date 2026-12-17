/*
 * The project name: layers write the placeholder start-app wherever the app's name goes (package.json "name",
 * <title>, wrangler.toml, compose service names, ...), and every layer the User CLI downloads has it replaced by
 * the project's name before anything is merged. As the ancestor and theirs get the same name as the project, the
 * diff from base to feature is the same as before, and the name never causes conflicts.
 *
 * The name: create --name <name>, else the project folder's name, made to fit APP_NAME. It is kept as "name" in the
 * project's start.json, so add and continue replace the placeholder with the same name. A manifest without one
 * (older projects) gets no replacement.
 *
 * Not a template: the CLI replaces one fixed word by a name checked against APP_NAME, in file contents only (not in
 * file names, and not in binary files). No code from a layer runs.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { StartError } from "../shared/errors.ts";

/** The word layers write for the app's name. A valid name as it is, so every layer stays a runnable project. */
export const APP_PLACEHOLDER = "start-app";

/** A project name: lowercase letters, digits and single hyphens, as npm, Docker and Cloudflare all accept. */
export const APP_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The placeholder as a whole word: not part of a longer name such as my-start-app or start-app2. */
const PLACEHOLDER_WORD = new RegExp(`(?<![A-Za-z0-9_-])${APP_PLACEHOLDER}(?![A-Za-z0-9_-])`, "g");

/** The project name from --name, checked, or from the project folder's name, made to fit (My_Shop → my-shop). */
export function appName(project: string, given: string | undefined): string {
  if (given !== undefined) {
    if (!APP_NAME.test(given)) {
      throw new StartError(`invalid name "${given}": use lowercase letters, digits and single hyphens, e.g. my-app`);
    }
    return given;
  }
  const name = basename(project)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!APP_NAME.test(name)) {
    throw new StartError(`cannot make a project name from the folder "${basename(project)}"`, {
      text: "Give one with --name, e.g. --name my-app",
    });
  }
  return name;
}

/** Replaces the placeholder by the name in the given files of a folder. Files with a NUL byte are taken as binary. */
export function replaceAppName(dir: string, files: string[], name: string): void {
  if (name === APP_PLACEHOLDER) return;
  for (const file of files) {
    const path = join(dir, file);
    const data = readFileSync(path);
    if (data.includes(0)) continue;
    const text = data.toString("utf8");
    PLACEHOLDER_WORD.lastIndex = 0;
    if (!PLACEHOLDER_WORD.test(text)) continue;
    writeFileSync(path, text.replace(PLACEHOLDER_WORD, name)); // keeps the file mode
  }
}
