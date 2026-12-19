#!/usr/bin/env node
/*
 * npm create @libstash/start: starts a new project from a base plus chosen features and mixins.
 * The same as npx @libstash/start create; see user/create.ts.
 *
 * Usage:
 *   npm create @libstash/start <base> [<dir>] -- [--with <feature>,<mixin>/<feature>,...] [options]
 *   node src/create.ts <base> [<dir>] [--with <feature>,...] [options]       (from this repo)
 */
import { run } from "./user/cli.ts";
import { CREATE } from "./user/config.ts";
import { create } from "./user/create.ts";

await run(
  "create-start",
  (argv) => create(argv, CREATE),
  () => `${CREATE} -- --help`,
);
