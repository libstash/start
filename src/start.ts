#!/usr/bin/env node
/*
 * npx @libstash/start: the User CLI.
 *
 * Usage:
 *   npx @libstash/start create <base> [<dir>] [--with <feature>,<mixin>/<feature>,...] [options]   the same as npm create @libstash/start
 *   npx @libstash/start add <feature>[,<mixin>/<feature>,...] [options]
 *   npx @libstash/start continue [--abort] [options]
 *   node src/start.ts <command> [args...]       (from this repo)
 *
 * See user/create.ts and user/add.ts.
 */
import { StartError } from "./shared/errors.ts";
import { helpText } from "./shared/output.ts";
import { add } from "./user/add.ts";
import { run } from "./user/cli.ts";
import { CREATE, START } from "./user/config.ts";
import { continueCommand } from "./user/continue.ts";
import { create } from "./user/create.ts";

const USAGE = `usage: ${START} <command> [args...]

commands:
  create <base> [<dir>] [--with <features>]   start a new project (the same as ${CREATE})
  add <features>                              add features and mixins to the project in this folder
  continue [--abort]                          after fixing conflicts: go on with the layers left, or take the
                                              layer with the conflicts out again

Run ${START} <command> --help for its options.`;

const commands: Record<string, (argv: string[]) => Promise<number>> = {
  create: (argv) => create(argv, `${START} create`),
  add,
  continue: continueCommand,
};

const help = (name?: string) => (name !== undefined && name in commands ? `${START} ${name} --help` : `${START} help`);

await run(
  ([name]) => (name !== undefined && name in commands ? name : "start"),
  async ([name, ...argv]) => {
    const command = name === undefined ? undefined : commands[name];
    if (command === undefined) {
      // help as a command too: npx takes a --help right after the package name for itself.
      if (name === "help" || name === "-h" || name === "--help") {
        console.log(`\n${helpText(USAGE)}\n`);
        return 0;
      }
      const what = name === undefined ? "give a command: create, add or continue" : `unknown command "${name}"`;
      throw new StartError(what, { text: "For the commands, run:", commands: [help()] });
    }
    return command(argv);
  },
  ([name]) => help(name),
);
