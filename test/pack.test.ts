/*
 * The packed npm packages (@libstash/start and @libstash/create-start), installed in a folder and run as Users run them.
 * Slow: builds with tsc, packs, and npm install fetches the dependencies from the registry.
 *
 * npm and npx run in .test/run/pack/pkg with their own cache there, so test tarballs never reach ~/.npm.
 * pkg/repo.git is a bare clone of the throwaway repo, so the test layers are read from there.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, describe, test } from "node:test";
import { count, has, ok, read, readJson, run, sameDirs, Sandbox, type Result } from "./helpers.ts";
import { buildLayers } from "./layers.ts";

const sb = new Sandbox("pack");
const P = join(sb.dir, "pkg");
const repoGit = join(P, "repo.git");
const npmFlags = ["--cache", join(P, ".npm"), "--logs-dir", join(P, ".npm/_logs"), "--no-update-notifier"];

/** npm or npx in a folder, with the cache in P. */
const pk = (cwd: string, command: "npm" | "npx", ...args: string[]): Result =>
  run(command, [...npmFlags, ...args], cwd);

/** The files in a tarball, without the leading package/. */
const tarball = (prefix: string): string[] => {
  const name = readdirSync(P).find((f) => f.startsWith(prefix) && f.endsWith(".tgz"));
  assert.ok(name, `no ${prefix}*.tgz in ${P}`);
  const list = run("tar", ["tzf", join(P, name)], P).stdout;
  return list
    .split("\n")
    .filter(Boolean)
    .map((f) => f.replace(/^package\//, ""))
    .sort();
};

before(() => {
  buildLayers(sb);
  mkdirSync(P);
  sb.gitIn(P, "clone", "--quiet", "--bare", sb.repo, repoGit);
});

describe("packed npm packages", () => {
  test("c32: npm pack holds only the User CLI", () => {
    ok(pk(sb.repo, "npm", "pack", "--pack-destination", P));
    ok(pk(sb.repo, "npm", "pack", "./packages/create-start", "--pack-destination", P));

    const js = (dir: string) =>
      readdirSync(join(sb.repo, "src", dir)).map((f) => `dist/${dir}/${f.replace(/\.ts$/, ".js")}`);
    const expected = [
      "LICENSE.md",
      "README.md",
      "package.json",
      "dist/start.js",
      "dist/create.js",
      ...js("shared"),
      ...js("user"),
    ].sort();
    assert.deepEqual(tarball("libstash-start-"), expected);
    assert.deepEqual(tarball("libstash-create-start-"), ["README.md", "index.js", "package.json"]);
  });

  test("c33: both tarballs install together", () => {
    writeFileSync(join(P, "package.json"), `{"private":true}\n`);
    const tgz = readdirSync(P)
      .filter((f) => f.endsWith(".tgz"))
      .map((f) => join(P, f));
    ok(pk(P, "npm", "install", ...tgz));
    for (const bin of ["start", "create-start"]) assert.ok(existsSync(join(P, "node_modules/.bin", bin)), bin);
  });

  test("c34: usage from the packages", () => {
    const list = pk(P, "npx", "@libstash/start");
    assert.equal(list.status, 1, list.out);
    has(list, "give a command: create, add or continue");
    has(list, "👉 For the commands, run:\n   npx @libstash/start help\n");
    has(ok(pk(P, "npx", "@libstash/start", "help")), "commands:");
    has(ok(pk(P, "npx", "@libstash/start", "add", "-h")), "usage: npx @libstash/start add <features>");
    has(
      ok(pk(P, "npm", "create", "@libstash/start", "--", "-h")),
      "npm create @libstash/start <base>[@<version>] [<dir>] -- [--with",
    );
  });

  // The same --name in both, as the project name defaults to the folder's and is recorded in start.json.
  test("c35: packed npm create is the same as the source", () => {
    const flags = ["--with", "feature-1,feature-2,test-mixin/node", "--name", "app"];
    ok(pk(P, "npm", "create", "@libstash/start", "test", "p35", "--", ...flags, "--repo", repoGit));
    ok(sb.create("test", sb.project("c35"), ...flags));
    sameDirs(join(P, "p35"), sb.project("c35"));
  });

  test("c36: packed npx add is the same as the source", () => {
    const pkg = join(P, "node_modules/@libstash/start");
    const bin = join(pkg, readJson(join(pkg, "package.json")).bin.start);
    sb.init(join(P, "p35"));
    ok(run(process.execPath, [bin, "add", "test-mixin/node", "--repo", repoGit], join(P, "p35")));
    sb.init(sb.project("c35"));
    ok(sb.add(sb.project("c35"), "test-mixin/node"));
    sameDirs(join(P, "p35"), sb.project("c35"));
    assert.equal(count(read(join(P, "p35/compose.yaml")), "  node:"), 2);
  });
});
