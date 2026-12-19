#!/usr/bin/env node
// Usage: node src/dev/index.ts <command> [args...]
import { StartError } from "../shared/errors.ts";
import { requireGit } from "../shared/git.ts";
import { error as errorLine } from "../shared/output.ts";
import cascadeCommand from "./commands/cascade.ts";
import catalogCommand from "./commands/catalog.ts";
import checkCommand from "./commands/check.ts";
import clearCommand from "./commands/clear.ts";
import continueCommand from "./commands/continue.ts";
import createCommand from "./commands/create.ts";
import linkCommand from "./commands/link.ts";
import newCommand from "./commands/new.ts";
import openCommand from "./commands/open.ts";
import releaseCommand from "./commands/release.ts";
import removeCommand from "./commands/remove.ts";
import updateCommand from "./commands/update.ts";

const commands: Record<string, (args: string[]) => void> = {
  cascade: cascadeCommand,
  catalog: catalogCommand,
  check: checkCommand,
  clear: clearCommand,
  continue: continueCommand,
  create: createCommand,
  link: linkCommand,
  new: newCommand,
  open: openCommand,
  release: releaseCommand,
  remove: removeCommand,
  update: updateCommand,
};

const [name, ...args] = process.argv.slice(2);
const command = name === undefined ? undefined : commands[name];
if (command === undefined) {
  console.error(`usage: node src/dev/index.ts <command> [args...]\ncommands: ${Object.keys(commands).join(", ")}`);
  process.exit(1);
}

try {
  // 2.38: git merge-tree --write-tree, for dev:update's dry run.
  requireGit("2.38");
  command(args);
} catch (error) {
  if (!(error instanceof StartError)) throw error;
  console.error(errorLine(`dev:${name}: ${error.message}`, error.next));
  process.exit(1);
}
