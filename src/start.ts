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

await run("start", async ([name, ...argv]) => {
  const command = name === undefined ? undefined : commands[name];
  if (command === undefined) {
    if (name === "-h" || name === "--help") {
      console.log(USAGE);
      return 0;
    }
    throw new StartError(`${name === undefined ? "" : `unknown command "${name}"\n\n`}${USAGE}`);
  }
  return command(argv);
});
