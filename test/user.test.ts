/*
 * The User CLI from source: npx @libstash/start create / add and npm create @libstash/start, against the test layers.
 * Each case gets its own project folder under .test/run/user/cases, kept for inspection.
 */
import assert from "node:assert/strict";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { before, describe, test } from "node:test";
import type { FileOptions } from "../src/shared/layer-config.ts";
import { npxSpec } from "../src/user/invocation.ts";
import { prepareLayer } from "../src/user/layer.ts";
import { mergeFeature } from "../src/user/merge.ts";
import {
  added,
  addedFor,
  count,
  fails,
  files,
  has,
  ok,
  read,
  readJson,
  run,
  sameDirs,
  Sandbox,
  write,
} from "./helpers.ts";
import { buildCombinations, buildImports, buildLayers, buildStacked } from "./layers.ts";

const sb = new Sandbox("user");
const p = (name: string) => sb.project(name);
const manifest = (dir: string) => readJson(join(dir, "start.json"));

/** A small tree of files for merge(): { path: content }, or with a file mode, e.g. for an executable script. */
type Tree = Record<string, string | { content: string; mode: number }>;

/**
 * Runs mergeFeature on three small trees in the case folder `name` (e.g. "c52/folder"), with `strategy` for every
 * file if given, and returns the results and the project's files.
 */
const merge = (name: string, trees: { project: Tree; ancestor: Tree; theirs: Tree }, strategy?: FileOptions) => {
  const root = join(sb.cases, name);
  for (const [dir, tree] of Object.entries(trees)) {
    mkdirSync(join(root, dir), { recursive: true });
    for (const [path, file] of Object.entries(tree)) {
      write(join(root, dir, path), typeof file === "string" ? file : file.content);
      if (typeof file !== "string") chmodSync(join(root, dir, path), file.mode);
    }
  }
  mkdirSync(join(root, "scratch"));
  const paths = [...Object.keys(trees.ancestor), ...Object.keys(trees.theirs)];
  const results = mergeFeature({
    project: join(root, "project"),
    ancestor: { dir: join(root, "ancestor"), files: Object.keys(trees.ancestor), label: "t/base" },
    theirs: { dir: join(root, "theirs"), files: Object.keys(trees.theirs), label: "t/feature" },
    scratch: join(root, "scratch"),
    ...(strategy !== undefined && { options: new Map(paths.map((path) => [path, strategy])) }),
  });
  const project = join(root, "project");
  return {
    actions: results.map((r) => `${r.action} ${r.path}`),
    notes: results.map((r) => r.note ?? ""),
    files: Object.fromEntries(files(project).map((f) => [f, read(join(project, f))])),
  };
};

before(() => buildLayers(sb));

describe("create", () => {
  test("c71: the base alone", () => {
    has(ok(sb.create("test", p("c71"))), "(5 files)");
    assert.deepEqual(files(p("c71")), [
      "README.md",
      "assets/logo.bin",
      "package.json",
      "src/app.js",
      "src/comp.js",
      "start.json",
    ]);
    has(read(join(p("c71"), "README.md")), "Updated.");
    has(read(join(p("c71"), "src/app.js")), `footer = "base v2"`);
    assert.deepEqual(manifest(p("c71")), { layers: ["test/base"] });
  });

  test("c11: one feature, merged up to its base", () => {
    const r = ok(sb.create("test", p("c11"), "--with", "feature-1"));
    assert.deepEqual(addedFor(r.out, "test/feature-1"), [
      "write package.json",
      "write src/app.js",
      "delete src/comp.js",
      "write src/one.js",
    ]);
    assert.deepEqual(manifest(p("c11")).layers, ["test/base", "test/feature-1"]);
  });

  test("c12: two features changing the same files", () => {
    const r = ok(sb.create("test", p("c12"), "--with", "feature-1,feature-2"));
    assert.deepEqual(addedFor(r.out, "test/feature-2").sort(), [
      "merge package.json",
      "merge src/app.js",
      "write assets/logo.bin",
      "write src/two.js",
    ]);
    const deps = readJson(join(p("c12"), "package.json")).dependencies;
    assert.deepEqual(Object.keys(deps).sort(), ["base-lib", "lib-one", "lib-two"]);
    const app = read(join(p("c12"), "src/app.js"));
    for (const text of ["Hello feature-1", "one()", `footer = "two"`]) has(app, text);
    assert.doesNotMatch(app, /<<<<<<<|>>>>>>>/);
  });

  test("c13: a mixin feature twice", () => {
    const r = ok(sb.create("test", p("c13"), "--with", "test-mixin/node,test-mixin/node"));
    const blocks = added(r.out);
    assert.deepEqual(
      blocks.filter((b) => b.layer === "test-mixin/base").map((b) => b.entries),
      [["write compose.yaml"]],
    );
    assert.deepEqual(
      blocks.filter((b) => b.layer === "test-mixin/node").map((b) => b.entries),
      [
        ["merge compose.yaml", "write node.Dockerfile"],
        ["merge compose.yaml", "skip node.Dockerfile"],
      ],
    );
    assert.equal(count(read(join(p("c13"), "compose.yaml")), "  node:"), 2);
    assert.deepEqual(manifest(p("c13")), {
      layers: ["test/base"],
      mixins: ["test-mixin/node", "test-mixin/node"],
    });
  });

  test("c14: a feature given twice is added once", () => {
    const r = ok(sb.create("test", p("c14"), "--with", "feature-1,test/feature-1"));
    has(r, "Skipping test/feature-1: already given");
    assert.deepEqual(manifest(p("c14")).layers, ["test/base", "test/feature-1"]);
  });

  test("c15: create --with is the same as create, then add", () => {
    const all = "feature-1,feature-2,test-mixin/node,test-mixin/node";
    ok(sb.create("test", p("c15a"), "--with", all));
    ok(sb.create("test", p("c15b")));
    sb.init(p("c15b"));
    ok(sb.add(p("c15b"), all));
    sameDirs(p("c15a"), p("c15b"));
  });

  test("c16: npm create is the same as npx create", () => {
    ok(sb.npmCreate("test", p("c16a"), "--with", "feature-1"));
    ok(sb.create("test", p("c16b"), "--with", "feature-1"));
    sameDirs(p("c16a"), p("c16b"));
  });

  test("c17: refuses a folder that is not empty", () => {
    ok(sb.create("test", p("c17")));
    const before = files(p("c17"));
    fails(sb.create("test", p("c17"), "--with", "feature-1"), /is not empty; .*--force/);
    assert.deepEqual(files(p("c17")), before);
  });

  test("c18: --force over an existing project (known gap: use add instead)", () => {
    ok(sb.create("test", p("c18"), "--with", "test-mixin/node"));
    appendFileSync(join(p("c18"), "src/app.js"), "// mine\n");
    ok(sb.create("test", p("c18"), "--with", "feature-1", "--force"));
    // The current behaviour, not the wanted one: the edit is lost, and the manifest forgets the mixin.
    assert.doesNotMatch(read(join(p("c18"), "src/app.js")), /\/\/ mine/);
    assert.equal(manifest(p("c18")).mixins, undefined);
    assert.ok(existsSync(join(p("c18"), "compose.yaml")));
  });

  test("c19: wrong base names", () => {
    fails(sb.create("test/base", p("c19")), `invalid name "test/base"`);
    fails(sb.create("test-mixin", p("c19")), "test-mixin/base is a mixin, not a base");
    fails(sb.create("test", p("c19"), "--with", "nosuch"), "ref test/nosuch not found");
  });

  test("c20: wrong feature names", () => {
    const cases: [string, string][] = [
      ["base", `"base" is the base`],
      ["test-mixin/base", "a mixin base is added with its features"],
      ["a/b/c", "invalid name"],
      ["Upper", "invalid name"],
    ];
    for (const [feature, message] of cases) {
      fails(sb.create("test", p("c20"), "--with", feature), message);
      assert.ok(!existsSync(p("c20")), `${feature}: a folder was created`);
    }
  });
});

describe("add", () => {
  test("c21: works without git, and over uncommitted changes: that is the User's call", () => {
    ok(sb.create("test", p("c21")));
    ok(sb.add(p("c21"), "feature-1"));
    assert.ok(existsSync(join(p("c21"), "src/one.js")));
    sb.init(p("c21"));
    writeFileSync(join(p("c21"), "x"), "x\n");
    ok(sb.add(p("c21"), "feature-2"));
    assert.ok(existsSync(join(p("c21"), "src/two.js")));
  });

  test("c49: a wrong name later in the list writes nothing", () => {
    // create: no folder is left behind, so the same command can be run again.
    fails(
      sb.create("test", p("c49-create"), "--with", "feature-1,test-mixin/node,nosuch"),
      "ref test/nosuch not found",
    );
    assert.ok(!existsSync(p("c49-create")), "a folder was created");
    ok(sb.create("test", p("c49-create"), "--with", "feature-1,test-mixin/node"));

    // add: the project and its start.json stay as they were.
    ok(sb.create("test", p("c49-add")));
    sb.init(p("c49-add"));
    fails(sb.add(p("c49-add"), "feature-1,test-mixin/node,nosuch"), "ref test/nosuch not found");
    sb.assertClean(p("c49-add"));
  });

  test("c22: --dry-run writes nothing", () => {
    ok(sb.create("test", p("c22")));
    sb.init(p("c22"));
    const r = ok(sb.add(p("c22"), "feature-1,test-mixin/node", "--dry-run"));
    has(r, "Would add test/feature-1:");
    has(r, "Dry run: nothing was written");
    // As in the real run: the mixin base's frame is there by the time the feature is patched in.
    assert.deepEqual(addedFor(r.out, "test-mixin/node"), ["merge compose.yaml", "write node.Dockerfile"]);
    sb.assertClean(p("c22"));
  });

  test("c23: a feature already in the project is skipped", () => {
    ok(sb.create("test", p("c23"), "--with", "feature-1"));
    sb.init(p("c23"));
    const r = ok(sb.add(p("c23"), "feature-1"));
    has(r, "Skipping test/feature-1: already in the project");
    has(r, "Nothing to add.");
    sb.assertClean(p("c23"));
  });

  test("c24: a mixin feature again", () => {
    ok(sb.create("test", p("c24"), "--with", "test-mixin/node"));
    sb.init(p("c24"));
    const r = ok(sb.add(p("c24"), "test-mixin/node"));
    assert.ok(!r.out.includes("Added test-mixin/base"), r.out);
    assert.deepEqual(addedFor(r.out, "test-mixin/node"), ["merge compose.yaml", "skip node.Dockerfile"]);
    assert.equal(count(read(join(p("c24"), "compose.yaml")), "  node:"), 2);
    assert.deepEqual(manifest(p("c24")).mixins, ["test-mixin/node", "test-mixin/node"]);
  });

  test("c25: package.json, marked json in the layer's start.json, is merged as JSON", () => {
    ok(sb.create("test", p("c25")));
    const pkg = join(p("c25"), "package.json");
    writeFileSync(pkg, read(pkg).replace(`"name": "test-app"`, `"name": "mine"`));
    sb.init(p("c25"));
    const r = ok(sb.add(p("c25"), "feature-1"));
    assert.ok(addedFor(r.out, "test/feature-1").includes("merge package.json"), r.out);
    const json = readJson(pkg);
    assert.equal(json.name, "mine");
    assert.ok("lib-one" in json.dependencies);
  });

  test("c26: a text conflict gets conflict markers", () => {
    ok(sb.create("test", p("c26")));
    const app = join(p("c26"), "src/app.js");
    writeFileSync(app, read(app).replace("Hello world", "Hello mine"));
    sb.init(p("c26"));
    const r = fails(sb.add(p("c26"), "feature-1"), "1 file(s) to fix by hand");
    assert.ok(addedFor(r.out, "test/feature-1").includes("conflict src/app.js"), r.out);
    const text = read(app);
    for (const marker of ["<<<<<<< your project", "||||||| test/base", ">>>>>>> test/feature-1"]) has(text, marker);
    assert.deepEqual(manifest(p("c26")).layers, ["test/base", "test/feature-1"]);
  });

  test("c27: a deleted file the User changed is kept; a missing file is written", () => {
    ok(sb.create("test", p("c27")));
    appendFileSync(join(p("c27"), "src/comp.js"), "// mine\n");
    run("rm", [join(p("c27"), "src/app.js")], sb.dir);
    sb.init(p("c27"));
    const r = fails(
      sb.add(p("c27"), "feature-1"),
      "keep     src/comp.js (deleted by the feature, but changed in your project)",
    );
    assert.ok(addedFor(r.out, "test/feature-1").includes("write src/app.js"), r.out);
    assert.ok(existsSync(join(p("c27"), "src/comp.js")));
    assert.equal(read(join(p("c27"), "src/app.js")), sb.git("show", "test/feature-1:src/app.js") + "\n");
  });

  test("c28: a binary file changed on both sides goes to .start-new", () => {
    ok(sb.create("test", p("c28")));
    const logo = join(p("c28"), "assets/logo.bin");
    writeFileSync(logo, Buffer.from("LOGO\0mine\n"));
    sb.init(p("c28"));
    const r = fails(sb.add(p("c28"), "feature-2"), "binary file changed on both sides");
    assert.ok(addedFor(r.out, "test/feature-2").includes("start-new assets/logo.bin"), r.out);
    assert.deepEqual(readFileSync(logo), Buffer.from("LOGO\0mine\n"));
    assert.deepEqual(readFileSync(`${logo}.start-new`), Buffer.from("LOGO\0two\n"));
  });

  test("c29: a mixin base keeps the project's own file", () => {
    ok(sb.create("test", p("c29")));
    const compose = join(p("c29"), "compose.yaml");
    writeFileSync(compose, "services:\n  db:\n    image: postgres\n");
    sb.init(p("c29"));
    const r = ok(sb.add(p("c29"), "test-mixin/node"));
    has(r, "skip     compose.yaml (kept the project's file)");
    assert.ok(addedFor(r.out, "test-mixin/node").includes("merge compose.yaml"), r.out);
    for (const service of ["  db:", "  node:"]) has(read(compose), service);
  });

  test("c30: a patch that cannot be placed goes to .rej", () => {
    ok(sb.create("test", p("c30"), "--with", "test-mixin/node"));
    const compose = join(p("c30"), "compose.yaml");
    writeFileSync(compose, read(compose).replace("services:", "services: # mine"));
    sb.init(p("c30"));
    const r = fails(sb.add(p("c30"), "test-mixin/node"), "the rest are in compose.yaml.rej");
    assert.ok(addedFor(r.out, "test-mixin/node").includes("conflict compose.yaml"), r.out);
    has(read(`${compose}.rej`), "node:");
    assert.equal(count(read(compose), "  node:"), 1);
  });
});

describe("usage and dev:create", () => {
  test("c31: usage, errors and dev:create", () => {
    mkdirSync(p("c31"));
    fails(sb.add(p("c31"), "test-mixin/node"), "no start.json here");
    has(fails(sb.sk(), "commands:"), "create <base>");
    fails(sb.sk("foo"), `unknown command "foo"`);

    const createHelp = ok(sb.sk("create", "-h"));
    has(createHelp, "usage: npx @libstash/start create <base>[@<version>] [<dir>] [--with <features>]");
    const npmCreateHelp = ok(sb.npmCreate("-h"));
    has(npmCreateHelp, "usage: npm create @libstash/start <base>[@<version>] [<dir>] -- [--with <features>]");
    has(ok(sb.sk("add", "-h")), "usage: npx @libstash/start add <features>");

    // dev:create writes to .test/<datetime> in the repo it runs in: here, the throwaway repo.
    const r = ok(sb.dev("create", "test", "--with", "feature-1"));
    has(r, "vscode://");
    const made = readdirSync(join(sb.repo, ".test"));
    assert.equal(made.length, 1);
    ok(sb.create("test", p("c31-ref"), "--with", "feature-1"));
    sameDirs(join(sb.repo, ".test", made[0]!), p("c31-ref"));
  });
});

describe("git", () => {
  test("c50: every command stops before doing anything without git, or with a git too old for the Dev commands", () => {
    const cli = (file: string, args: string[], path: string) =>
      run(process.execPath, [join(sb.repo, "src", file), ...args], sb.repo, { PATH: path });

    // No git on PATH (node is run by its full path).
    const noGit = p("c50-bin-none");
    mkdirSync(noGit, { recursive: true });
    const missing = "git is required but could not be run";
    fails(cli("start.ts", ["create", "test", p("c50"), "--repo", sb.repo], noGit), missing);
    fails(cli("create.ts", ["test", p("c50"), "--repo", sb.repo], noGit), missing);
    fails(cli("start.ts", ["add", "feature-1", "--repo", sb.repo], noGit), missing);
    fails(cli("dev/index.ts", ["new", "test/c50"], noGit), missing);
    assert.ok(!existsSync(p("c50")), "a folder was created");

    // A git older than 2.38: enough for the User CLI, not for the Dev commands.
    const oldGit = p("c50-bin-old");
    mkdirSync(oldGit, { recursive: true });
    writeFileSync(join(oldGit, "git"), `#!/bin/sh\necho "git version 2.30.1"\n`, { mode: 0o755 });
    fails(cli("dev/index.ts", ["new", "test/c50"], oldGit), "git 2.38 or later is required, found git version 2.30.1");
    has(ok(cli("start.ts", ["--help"], oldGit)), "usage:");
  });
});

describe("releases and legacy", () => {
  before(() => {
    // Releases as dev:release makes them: 1.0.0 before the base's README and footer changes, 1.1.0 after.
    // feature-x^1 is the feature's own commit, before it was merged up to the later base.
    sb.git("tag", "test/base@1.0.0", "test/base~2");
    sb.git("tag", "test/feature-1@1.0.0", "test/feature-1^1");
    // Patch releases of feature-1 on 1.0 (the same files will do): 1.0.10 is the latest, not 1.0.2 or a prerelease.
    sb.git("tag", "test/feature-1@1.0.2", "test/feature-1^1");
    sb.git("tag", "test/feature-1@1.0.10", "test/feature-1^1");
    sb.git("tag", "test/feature-1@1.0.11-beta.1", "test/feature-1^1");
    sb.git("tag", "test/feature-2@1.0.0", "test/feature-2^1");
    sb.git("tag", "test/base@1.1.0", "test/base");
    sb.git("tag", "test/feature-1@1.1.0", "test/feature-1");
    sb.git("tag", "test-mixin/base@1.0.0", "test-mixin/base");
    sb.git("tag", "test-mixin/node@1.0.0", "test-mixin/node");
    // A legacy feature.
    ok(sb.dev("new", "test/old"));
    writeFileSync(join(sb.worktree("test/old"), "start.json"), `{ "legacy": "use feature-1" }\n`);
    writeFileSync(join(sb.worktree("test/old"), "old.js"), "old\n");
    sb.lc("test/old", "test/old: content");
  });

  test("c41: a base release, with its features at their latest patch release", () => {
    const r = ok(sb.create("test@1.0.0", p("c41"), "--with", "feature-1"));
    has(r, "Created test/base@1.0.0");
    assert.ok(!r.out.includes("Warning"), r.out);
    assert.doesNotMatch(read(join(p("c41"), "README.md")), /Updated/);
    const app = read(join(p("c41"), "src/app.js"));
    for (const text of ["Hello feature-1", `footer = "base"`]) has(app, text);
    has(r, "Added test/feature-1@1.0.10:");
    assert.deepEqual(manifest(p("c41")).layers, ["test/base@1.0.0", "test/feature-1@1.0.10"]);
  });

  test("c42: an older feature release on the tip of the base keeps the base's later changes", () => {
    const r = ok(sb.create("test", p("c42"), "--with", "feature-1@1.0.0"));
    has(r, "Warning: test/feature-1@1.0.0 was built on test/base@1.0.0, but the project started from test/base;");
    // The ancestor is test/base@1.0.0, so the base's README and footer changes are not taken for the feature's.
    has(read(join(p("c42"), "README.md")), "Updated.");
    const app = read(join(p("c42"), "src/app.js"));
    for (const text of ["Hello feature-1", `footer = "base v2"`]) has(app, text);
    assert.deepEqual(manifest(p("c42")).layers, ["test/base", "test/feature-1@1.0.0"]);
  });

  test("c43: add to a project started from a release, and a mixin release", () => {
    ok(sb.create("test@1.0.0", p("c43"), "--with", "test-mixin/node@1.0.0"));
    sb.init(p("c43"));
    const r = ok(sb.add(p("c43"), "feature-2"));
    assert.ok(addedFor(r.out, "test/feature-2@1.0.0").includes("write src/app.js"), r.out);
    has(r, "Done: added test/feature-2@1.0.0.");
    has(read(join(p("c43"), "src/app.js")), `footer = "two"`);
    assert.deepEqual(manifest(p("c43")), {
      layers: ["test/base@1.0.0", "test/feature-2@1.0.0"],
      mixins: ["test-mixin/node@1.0.0"],
    });
    assert.equal(count(read(join(p("c43"), "compose.yaml")), "  node:"), 1);
  });

  test("c44: legacy layers warn; bad or missing versions fail", () => {
    const r = ok(sb.create("test", p("c44"), "--with", "old"));
    has(r, "Warning: test/old is legacy, no longer maintained: use feature-1");
    assert.ok(existsSync(join(p("c44"), "old.js")));
    assert.ok(!("legacy" in manifest(p("c44"))), "the layer's start.json does not reach the project");

    fails(sb.create("test", p("c44-bad"), "--with", "feature-1@x"), `invalid version "x"`);
    fails(sb.create("test@1", p("c44-bad")), `invalid version "1"`);
    fails(sb.create("test@9.0.0", p("c44-bad")), "ref test/base@9.0.0 not found");
    // test/feature-2 has no 1.1.0 release.
    fails(
      sb.create("test@1.1.0", p("c44-bad"), "--with", "feature-2"),
      "test/feature-2 has no 1.1.x release to go with test/base@1.1.0",
    );
  });
});

describe("symlinks", () => {
  test("c46: symlinks within a layer are copied as regular files", () => {
    ok(sb.dev("new", "links"));
    const wt = sb.worktree("links/base");
    mkdirSync(join(wt, "shared/sub"), { recursive: true });
    writeFileSync(join(wt, "shared/config.js"), "export default 1;\n");
    writeFileSync(join(wt, "shared/sub/deep.js"), "export default 2;\n");
    mkdirSync(join(wt, "app"));
    symlinkSync("../shared/config.js", join(wt, "app/config.js"));
    symlinkSync("shared", join(wt, "lib"));
    symlinkSync("/etc/hostname", join(wt, "dev-only.txt"));
    writeFileSync(join(wt, ".startignore"), "dev-only.txt\n");
    sb.lc("links/base", "links: content");

    ok(sb.create("links", p("c46")));
    const dir = p("c46");
    for (const path of ["app/config.js", "lib", "lib/sub/deep.js"]) {
      assert.ok(!lstatSync(join(dir, path)).isSymbolicLink(), `${path} is a symlink`);
    }
    assert.equal(read(join(dir, "app/config.js")), "export default 1;\n");
    assert.equal(read(join(dir, "lib/sub/deep.js")), "export default 2;\n");
    assert.ok(!existsSync(join(dir, "dev-only.txt")));
  });

  test("c47: symlinks to outside the layer, to nothing, or in a loop stop with an error", () => {
    const layer = (name: string, make: (dir: string) => void) => {
      const dir = join(p("c47"), name);
      mkdirSync(join(dir, "src"), { recursive: true });
      make(dir);
      return () => prepareLayer(dir, `t/${name}`);
    };
    const throws = (fn: () => unknown, message: string) =>
      assert.throws(fn, (error: Error) => error.message.includes(message), message);

    throws(
      layer("outside", (d) => symlinkSync("/etc/hostname", join(d, "host"))),
      "outside the layer",
    );
    throws(
      layer("escape", (d) => symlinkSync("../../..", join(d, "src/up"))),
      "outside the layer",
    );
    throws(
      layer("dangling", (d) => symlinkSync("nope.js", join(d, "src/a.js"))),
      "which does not exist",
    );
    throws(
      layer("loop", (d) => symlinkSync("..", join(d, "src/root"))),
      "holds a symlink to a folder",
    );
  });
});

describe("strategies", () => {
  test("c48: package.json is merged as JSON only when the layer marks it json", () => {
    const pkg = (deps: string[]) =>
      `{\n  "dependencies": {\n${deps.map((d) => `    "${d}": "^1.0.0"`).join(",\n")}\n  }\n}\n`;
    const trees = {
      project: { "package.json": pkg(["a", "mine"]) },
      ancestor: { "package.json": pkg(["a"]) },
      theirs: { "package.json": pkg(["a", "theirs"]) },
    };

    assert.deepEqual(merge("c48/text", trees).actions, ["conflict package.json"]); // neighbouring lines, merged as text
    const json = merge("c48/json", trees, { strategy: "json" });
    assert.deepEqual(json.actions, ["merge package.json"]);
    assert.deepEqual(Object.keys(JSON.parse(json.files["package.json"]!).dependencies), ["a", "mine", "theirs"]);
  });
});

describe("edge cases", () => {
  test("c51: a feature that turns a file into a folder, and a folder into a file", () => {
    ok(sb.dev("new", "shape"));
    const base = sb.worktree("shape/base");
    mkdirSync(join(base, "dir"));
    writeFileSync(join(base, "dir/inner.js"), "inner\n");
    writeFileSync(join(base, "file.js"), "file\n");
    sb.lc("shape/base", "shape: content");
    ok(sb.dev("new", "shape/swap"));
    const swap = sb.worktree("shape/swap");
    rmSync(join(swap, "dir"), { recursive: true });
    writeFileSync(join(swap, "dir"), "now a file\n");
    rmSync(join(swap, "file.js"));
    mkdirSync(join(swap, "file.js"));
    writeFileSync(join(swap, "file.js/inner"), "now a folder\n");
    sb.lc("shape/swap", "shape/swap: content");

    const expected = ["write dir", "delete dir/inner.js", "delete file.js", "write file.js/inner"];
    const r = ok(sb.create("shape", p("c51"), "--with", "swap"));
    assert.deepEqual(addedFor(r.out, "shape/swap"), expected);
    assert.deepEqual(files(p("c51")), ["dir", "file.js/inner", "start.json"]);

    // The dry run says the same, and writes nothing.
    ok(sb.create("shape", p("c51b")));
    sb.init(p("c51b"));
    assert.deepEqual(addedFor(ok(sb.add(p("c51b"), "swap", "--dry-run")).out, "shape/swap"), expected);
    sb.assertClean(p("c51b"));

    // A file of the User's in the folder is in the way: it is kept, and nothing is written over it.
    appendFileSync(join(p("c51b"), "dir/inner.js"), "// mine\n");
    sb.snap(p("c51b"));
    const blocked = fails(sb.add(p("c51b"), "swap"), "2 file(s) to fix by hand");
    has(blocked, "dir: your project has a folder here, where the feature has a file");
    has(blocked, "dir/inner.js: deleted by the feature, but changed in your project");
    const left = files(p("c51b")).filter((file) => !file.startsWith(".start-pending/"));
    assert.deepEqual(left, ["dir/inner.js", "file.js/inner", "start.json"]);
    // Taken out again, the file that became a folder is a file again.
    ok(sb.cont(p("c51b"), "--abort"));
    sb.assertClean(p("c51b"));
  });

  test("c52: a folder or a file of the User's in the way of a new file is a conflict, not a crash", () => {
    const folder = merge("c52/folder", { project: { "x/mine": "mine\n" }, ancestor: {}, theirs: { x: "theirs\n" } });
    assert.deepEqual(folder.actions, ["conflict x"]);
    has(folder.notes[0]!, "your project has a folder here");
    assert.deepEqual(folder.files, { "x/mine": "mine\n" });

    const file = merge("c52/file", { project: { x: "mine\n" }, ancestor: {}, theirs: { "x/inner": "theirs\n" } });
    assert.deepEqual(file.actions, ["conflict x/inner"]);
    has(file.notes[0]!, "your project has a file at x, where the feature has a folder");
    assert.deepEqual(file.files, { x: "mine\n" });
  });

  test("c53: a project with CRLF line endings merges as one with LF, and keeps CRLF", () => {
    ok(sb.create("test", p("c53"), "--with", "test-mixin/node"));
    for (const file of files(p("c53"))) {
      const path = join(p("c53"), file);
      const content = readFileSync(path);
      if (!content.includes(0)) writeFileSync(path, content.toString().replaceAll("\n", "\r\n"));
    }
    // One change of the User's own, away from the feature's.
    const app = join(p("c53"), "src/app.js");
    writeFileSync(app, read(app).replace(`footer = "base v2"`, `footer = "mine"`));
    sb.init(p("c53"));

    const r = ok(sb.add(p("c53"), "feature-1,test-mixin/node"));
    assert.deepEqual(addedFor(r.out, "test/feature-1"), [
      "write package.json",
      "merge src/app.js",
      "delete src/comp.js",
      "write src/one.js",
    ]);
    assert.deepEqual(addedFor(r.out, "test-mixin/node"), ["merge compose.yaml", "skip node.Dockerfile"]);
    for (const file of ["package.json", "src/app.js", "compose.yaml", "node.Dockerfile"]) {
      assert.ok(!/(^|[^\r])\n/.test(read(join(p("c53"), file))), `${file} has LF line endings`);
    }
    has(read(app), "Hello feature-1");
    has(read(app), `footer = "mine"`);
    assert.equal(count(read(join(p("c53"), "compose.yaml")), "  node:"), 2);
    // Files new to the project come as the layer has them.
    assert.equal(read(join(p("c53"), "src/one.js")), `export default () => "one";\n`);
  });

  test("c54: a dry run of several layers lists the same actions as the real run", () => {
    ok(sb.create("test", p("c54")));
    const app = join(p("c54"), "src/app.js");
    writeFileSync(app, read(app).replace("Hello world", "Hello mine"));
    sb.init(p("c54"));
    // feature-1 comes last: it conflicts with the User's change, which stops the run.
    const list = "feature-2,test-mixin/node,test-mixin/node,feature-1";
    const actions = (out: string) => added(out).map((block) => [block.layer, ...block.entries]);

    const dry = fails(
      sb.add(p("c54"), list, "--dry-run"),
      "Would stop at test/feature-1, with 1 file(s) to fix by hand",
    );
    sb.assertClean(p("c54"));
    assert.deepEqual(manifest(p("c54")), { layers: ["test/base"] });
    const real = fails(sb.add(p("c54"), list), "Stopped at test/feature-1, with 1 file(s) to fix by hand");
    assert.deepEqual(actions(dry.out), actions(real.out));
    assert.equal(actions(real.out).length, 5); // the mixin base, too
    // Each layer is merged into what the ones before it left, in both: the second mixin patches the first's file.
    assert.deepEqual(added(dry.out).at(-2)!.entries, ["merge compose.yaml", "skip node.Dockerfile"]);
    assert.ok(addedFor(dry.out, "test/feature-1").includes("merge package.json"), dry.out);
  });

  test("c56: file system errors are messages, not stack traces", () => {
    writeFileSync(p("c56"), "a file\n");
    const r = fails(sb.create("test", p("c56")), "is a file, not a folder");
    assert.ok(!r.out.includes("    at "), r.out);
    // Any other error of the file system: here, a file where the project needs a folder.
    const inside = fails(sb.create("test", join(p("c56"), "sub")), /ENOTDIR|EEXIST/);
    assert.ok(!inside.out.includes("    at "), inside.out);
  });

  test("c57: json: keys such as __proto__ and constructor are data", () => {
    const json = (deps: string) => `{\n  "name": "app",\n  "dependencies": {${deps}}\n}\n`;
    const r = merge(
      "c57",
      {
        project: { "package.json": json(` "a": "1", "mine": "1" `) },
        ancestor: { "package.json": json(` "a": "1" `) },
        theirs: { "package.json": json(` "a": "1", "constructor": "2", "__proto__": "3", "toString": "4" `) },
      },
      { strategy: "json" },
    );
    assert.deepEqual(r.actions, ["merge package.json"]);
    const text = r.files["package.json"]!;
    for (const key of ["a", "mine", "constructor", "__proto__", "toString"]) has(text, `"${key}": `);
  });

  test("c59: a script the feature makes executable is executable in the project", () => {
    merge("c59", {
      project: { "run.sh": "echo 1\n" },
      ancestor: { "run.sh": "echo 1\n" },
      theirs: {
        "run.sh": { content: "#!/bin/sh\necho 1\n", mode: 0o755 },
        "new.sh": { content: "#!/bin/sh\n", mode: 0o755 },
      },
    });
    const root = p("c59");
    for (const file of ["run.sh", "new.sh"]) {
      assert.equal(statSync(join(root, "project", file)).mode & 0o111, 0o111, `${file} is not executable`);
    }
  });
});

describe("union, and stop and continue", () => {
  /** Keeps the project's side of every conflict in a file. */
  const keepOurs = (path: string) =>
    writeFileSync(
      path,
      read(path).replace(/<<<<<<< your project\n([^]*?)\|\|\|\|\|\|\| [^]*?\n=======\n[^]*?>>>>>>> .*\n/g, "$1"),
    );

  before(() => {
    // test/clash changes the same line as test/feature-1; both add a line at the end of .gitignore, which the
    // feature marks union.
    ok(sb.dev("new", "test/clash"));
    const clash = sb.worktree("test/clash");
    writeFileSync(join(clash, "src/app.js"), read(join(clash, "src/app.js")).replace("Hello world", "Hello clash"));
    writeFileSync(join(clash, "clash.js"), "clash\n");
    sb.lc("test/clash", "test/clash: content");
  });

  test("c61: union keeps the lines of both sides, without a conflict", () => {
    const root = p("c61");
    const trees = {
      project: { ".gitignore": "node_modules\ndist\nmine\n" },
      ancestor: { ".gitignore": "node_modules\ndist\n" },
      theirs: { ".gitignore": "node_modules\ndist\n.env\n" },
    };
    assert.deepEqual(merge("c61/text", trees).actions, ["conflict .gitignore"]);
    const union = merge("c61/union", trees, { strategy: "union" });
    assert.deepEqual(union.actions, ["merge .gitignore"]);
    assert.equal(union.files[".gitignore"], "node_modules\ndist\nmine\n.env\n");

    // A layer's start.json takes it, and still refuses a strategy it does not know.
    mkdirSync(join(root, "layer"));
    writeFileSync(join(root, "layer/start.json"), `{ "files": { ".gitignore": { "strategy": "union" } } }`);
    assert.equal(prepareLayer(join(root, "layer"), "t/layer").config.files.get(".gitignore")?.strategy, "union");
    mkdirSync(join(root, "bad"));
    writeFileSync(join(root, "bad/start.json"), `{ "files": { "a": { "strategy": "both" } } }`);
    assert.throws(() => prepareLayer(join(root, "bad"), "t/bad"), /"strategy" must be one of .*"union", not "both"/);
  });

  test("c62: a layer with conflicts stops the run; continue goes on with the rest", () => {
    const dir = p("c62");
    const r = fails(
      sb.create("test", dir, "--with", "feature-1,clash,feature-2,test-mixin/node"),
      "Stopped at test/clash, with 1 file(s) to fix by hand:\n  src/app.js: 1 conflict(s)",
    );
    // As the run was started: the --repo it was given is repeated, as it is not stored.
    has(
      r,
      `Keep test/clash and add the rest (test/feature-2, test-mixin/node):\n    npx @libstash/start continue --repo ${sb.repo}\n`,
    );
    has(
      r,
      `Take test/clash out again, and leave the rest out too:\n    npx @libstash/start continue --abort --repo ${sb.repo}\n`,
    );
    assert.deepEqual(
      added(r.out).map((block) => block.layer),
      ["test/feature-1", "test/clash"],
    );
    // start.json lists every layer of the run from the start; pending says which are not done, the one with the
    // conflicts first.
    assert.deepEqual(manifest(dir), {
      layers: ["test/base", "test/feature-1", "test/clash", "test/feature-2"],
      mixins: ["test-mixin/node"],
      pending: { layers: ["test/clash", "test/feature-2", "test-mixin/node"], files: ["src/app.js"] },
    });
    assert.ok(existsSync(join(dir, "clash.js")) && !existsSync(join(dir, "src/two.js")));

    // A guide for fixing them, e.g. by an AI agent, next to the backup.
    has(
      r,
      "To have an AI agent fix them, start it in ../cases/c62 and tell it:\n" +
        "  Fix the conflicts as .start-pending/CONFLICTS.md describes.\n",
    );
    const guide = read(join(dir, ".start-pending/CONFLICTS.md"));
    for (const text of [
      "- Layers already in the project: `test/base`, `test/feature-1`",
      "- Stopped at: `test/clash`, merged against its ancestor `test/base`",
      "- Not added yet: `test/feature-2`, `test-mixin/node`",
      "| `src/app.js` | 1 conflict(s) |",
      "||||||| test/base\nthe lines of the base the feature was built on\n=======\nthe feature's lines\n>>>>>>> test/clash",
      `npx @libstash/start continue --repo ${sb.repo}\n`,
      `npx @libstash/start continue --abort --repo ${sb.repo}\n`,
    ]) {
      assert.ok(guide.includes(text), `expected ${JSON.stringify(text)} in:\n${guide}`);
    }

    // Nothing else is added, and continue waits, until the file is fixed.
    fails(sb.add(dir, "feature-2"), "test/clash is waiting for its conflicts to be fixed");
    fails(sb.cont(dir), "test/clash still has 1 thing(s) to fix:\n  src/app.js: still has conflict markers");
    assert.ok(existsSync(join(dir, ".start-pending/backup.json")));

    keepOurs(join(dir, "src/app.js"));
    const c = ok(sb.cont(dir));
    has(c, "Done: added test/feature-2, test-mixin/node.");
    assert.deepEqual(
      added(c.out).map((block) => block.layer),
      ["test/feature-2", "test-mixin/base", "test-mixin/node"],
    );
    assert.deepEqual(manifest(dir), {
      layers: ["test/base", "test/feature-1", "test/clash", "test/feature-2"],
      mixins: ["test-mixin/node"],
    });
    assert.ok(!existsSync(join(dir, ".start-pending")) && existsSync(join(dir, "src/two.js")));
    has(ok(sb.cont(dir)), "Nothing to continue");

    // The last layer of a run stops it too: continue then only finishes.
    const last = p("c62b");
    has(
      fails(sb.create("test", last, "--with", "feature-1,clash"), "Stopped at test/clash"),
      `Keep test/clash and finish:\n    npx @libstash/start continue --repo ${sb.repo}\n`,
    );
    keepOurs(join(last, "src/app.js"));
    assert.deepEqual(manifest(last).pending, { layers: ["test/clash"], files: ["src/app.js"] });
    has(ok(sb.cont(last)), "Done: test/clash is in the project.");
    assert.deepEqual(manifest(last), { layers: ["test/base", "test/feature-1", "test/clash"] });
  });

  test("c65: start.json lists every layer before the first is added; an error takes the ones not added out", () => {
    // A folder where start.json goes: the base is written, the manifest cannot be.
    const dir = p("c65");
    mkdirSync(join(dir, "start.json"), { recursive: true });
    fails(sb.create("test", dir, "--with", "feature-1", "--force"), "EISDIR");
    assert.ok(existsSync(join(dir, "README.md")) && !existsSync(join(dir, "src/one.js")), "feature-1 was added");

    assert.ok(!existsSync(join(dir, ".start-pending")));

    // An error in the middle of a layer: what it has written so far is taken out again, and it and the layers
    // after it leave the list. As root nothing fails, and there is nothing to check.
    const project = p("c65b");
    ok(sb.create("test", project));
    sb.init(project);
    // feature-2 changes assets/logo.bin, package.json and src/app.js, then cannot create src/two.js.
    run("chmod", ["a-w", join(project, "src")], sb.dir);
    const r = sb.add(project, "feature-2,test-mixin/node");
    run("chmod", ["u+w", join(project, "src")], sb.dir);
    if (process.getuid?.() !== 0) {
      fails(r, /EACCES|EPERM/);
      has(r, "test/feature-2 could not be added; the changes it had made are taken out again.");
      has(r, "Not added: test/feature-2, test-mixin/node");
      sb.assertClean(project);
      assert.deepEqual(manifest(project), { layers: ["test/base"] });
      ok(sb.add(project, "feature-2,test-mixin/node"));
    }
  });

  test("c66: a run that was killed while a layer was being added is undone with continue --abort", () => {
    // As a kill leaves it: feature-1 is in; clash is partly written; start.json lists every layer, without pending.
    const dir = p("c66");
    fails(sb.create("test", dir, "--with", "feature-1,clash,feature-2"), "Stopped at test/clash");
    const json = manifest(dir);
    delete json.pending;
    writeFileSync(join(dir, "start.json"), JSON.stringify(json, null, 2) + "\n");

    fails(sb.add(dir, "test-mixin/node"), "an earlier run broke off while test/clash was being added");
    fails(sb.cont(dir), `it may be half added; run npx @libstash/start continue --abort --repo ${sb.repo} to take`);
    const r = ok(sb.cont(dir, "--abort"));
    has(r, "Not in the project: test/clash, test/feature-2.");
    ok(sb.create("test", p("c66ref"), "--with", "feature-1"));
    sameDirs(dir, p("c66ref"));
    has(ok(sb.cont(dir)), "Nothing to continue");
  });

  test("c63: continue --abort takes the layer out again, with the layers after it", () => {
    fails(sb.create("test", p("c63"), "--with", "feature-1,clash,feature-2"), "Stopped at test/clash");
    const r = ok(sb.cont(p("c63"), "--abort"));
    has(r, "Took test/clash out again");
    has(r, "Not in the project: test/clash, test/feature-2.");
    has(r, "with npx @libstash/start add test/clash,test/feature-2");
    // As if only feature-1 had been asked for: the same files, and the same manifest.
    ok(sb.create("test", p("c63ref"), "--with", "feature-1"));
    sameDirs(p("c63"), p("c63ref"));

    // The layers after it can be added later.
    sb.init(p("c63"));
    ok(sb.add(p("c63"), "feature-2"));
    assert.deepEqual(manifest(p("c63")).layers, ["test/base", "test/feature-1", "test/feature-2"]);

    // A mixin feature whose patch does not fit: its .rej goes too, and only that one entry of mixins.
    const dir = p("c63b");
    ok(sb.create("test", dir, "--with", "test-mixin/node"));
    const compose = join(dir, "compose.yaml");
    writeFileSync(compose, read(compose).replace("services:", "services: # mine"));
    sb.init(dir);
    fails(sb.add(dir, "test-mixin/node,feature-1"), "Stopped at test-mixin/node");
    assert.ok(existsSync(`${compose}.rej`));
    assert.deepEqual(manifest(dir), {
      layers: ["test/base", "test/feature-1"],
      mixins: ["test-mixin/node", "test-mixin/node"],
      pending: { layers: ["test-mixin/node", "test/feature-1"], files: ["compose.yaml"] },
    });
    fails(sb.cont(dir), "compose.yaml: compose.yaml.rej is still there");
    ok(sb.cont(dir, "--abort"));
    sb.assertClean(dir);
    assert.deepEqual(manifest(dir), { layers: ["test/base"], mixins: ["test-mixin/node"] });
  });

  test("c72: npx's spec is read back from its cache, for the commands printed for going on", () => {
    // npx keeps the specs it was given in <cache>/_npx/<hash>/package.json; the package is in its node_modules.
    const npx = (packages: string[]) => {
      const hash = join(p("c72"), "_npx", String(packages.length) + packages.join("").length);
      const file = join(hash, "node_modules/@libstash/start/dist/user/invocation.js");
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "");
      writeFileSync(join(hash, "package.json"), JSON.stringify({ _npx: { packages } }));
      return npxSpec(file);
    };
    assert.equal(npx(["github:libstash/start#main"]), "github:libstash/start#main");
    assert.equal(npx(["@libstash/create-start"]), "@libstash/start");
    assert.equal(npx(["@libstash/create-start@1.2.3"]), "@libstash/start@1.2.3");
    assert.equal(npx(["cowsay", "@libstash/start@2"]), "@libstash/start@2");
    assert.equal(npx(["cowsay", "github:x/y"]), undefined);
    assert.equal(npxSpec(join(sb.repo, "src/user/invocation.ts")), undefined);
  });
});

describe("stacked features", () => {
  before(() => buildStacked(sb));

  test("c68: a feature built on another brings it, and adds only its own changes", () => {
    let r = ok(sb.create("stk", p("c68"), "--with", "motion"));
    has(r, "stk/motion is built on stk/css, which is added first");
    assert.deepEqual(addedFor(r.out, "stk/css"), ["write css.js"]);
    assert.deepEqual(addedFor(r.out, "stk/motion"), ["write css.js"]);
    assert.deepEqual(manifest(p("c68")), { layers: ["stk/base", "stk/css", "stk/motion"] });
    assert.deepEqual(files(p("c68")), ["app.js", "css.js", "start.json"]);
    assert.equal(read(join(p("c68"), "css.js")), "css\nmotion\n");

    // The parent given too, before or after it: the same project.
    r = ok(sb.create("stk", p("c68b"), "--with", "motion,css,other"));
    has(r, "Skipping stk/css: already added, as another feature is built on it");
    assert.deepEqual(manifest(p("c68b")).layers, ["stk/base", "stk/css", "stk/motion", "stk/other"]);
    r = ok(sb.create("stk", p("c68c"), "--with", "css,motion"));
    assert.ok(!r.out.includes("added first"), r.out);
    sameDirs(p("c68"), p("c68c"));

    // A chain, added to a project that has the first of it, with the User's own change to the parent's file.
    ok(sb.create("stk", p("c68d"), "--with", "css"));
    writeFileSync(join(p("c68d"), "css.js"), "mine\ncss\n");
    sb.init(p("c68d"));
    r = ok(sb.add(p("c68d"), "deep", "--dry-run"));
    has(r, "Without --dry-run, this adds stk/motion, stk/deep.");
    r = ok(sb.add(p("c68d"), "deep"));
    assert.deepEqual(addedFor(r.out, "stk/motion"), ["merge css.js"]);
    assert.deepEqual(addedFor(r.out, "stk/deep"), ["write deep.js"]);
    assert.equal(read(join(p("c68d"), "css.js")), "mine\ncss\nmotion\n");
    assert.deepEqual(manifest(p("c68d")).layers, ["stk/base", "stk/css", "stk/motion", "stk/deep"]);
  });

  test("c69: a stacked feature has no releases, and its parent must be a feature that exists", () => {
    sb.git("tag", "stk/base@1.0.0", "stk/base");
    sb.git("tag", "stk/motion@1.0.0", "stk/motion");
    fails(sb.create("stk", p("c69"), "--with", "motion@1.0.0"), "stk/motion is built on stk/css, and such features");
    fails(sb.create("stk@1.0.0", p("c69"), "--with", "motion"), "stk/motion is built on stk/css, and such features");
    assert.ok(!existsSync(p("c69")));

    // A parent that leads back to the feature, or names nothing.
    const css = sb.worktree("stk/css");
    writeFileSync(join(css, "start.json"), `{ "parent": "deep" }\n`);
    sb.lc("stk/css", "stk/css: a cycle");
    fails(
      sb.create("stk", p("c69"), "--with", "motion"),
      `its "parent" leads back to itself: motion → css → deep → motion`,
    );
    writeFileSync(join(css, "start.json"), `{ "parent": "base" }\n`);
    sb.lc("stk/css", "stk/css: not a feature");
    fails(sb.create("stk", p("c69"), "--with", "css"), `"parent" must be the name of a feature of the same base`);
    assert.ok(!existsSync(p("c69")));
  });
});

describe("combinations", () => {
  before(() => buildCombinations(sb));
  const LIST = `export default [\n  "base",\n  "a",\n  "b",\n];\n`;

  test("c73: two features with a combination get it, in either order, instead of a conflict", () => {
    let r = ok(sb.create("cmb", p("c73"), "--with", "a,b"));
    has(r, "cmb/a+b joins cmb/b with cmb/a; cmb/b is added as cmb/a+b");
    assert.deepEqual(addedFor(r.out, "cmb/a+b"), ["write b.js", "write glue.js", "write list.js"]);
    assert.deepEqual(manifest(p("c73")), { layers: ["cmb/base", "cmb/a", "cmb/b", "cmb/a+b"] });
    assert.deepEqual(files(p("c73")), ["a.js", "b.js", "glue.js", "list.js", "start.json"]);
    assert.equal(read(join(p("c73"), "list.js")), LIST);

    r = ok(sb.create("cmb", p("c73b"), "--with", "b,a"));
    has(r, "cmb/a+b joins cmb/a with cmb/b; cmb/a is added as cmb/a+b");
    assert.deepEqual(manifest(p("c73b")).layers, ["cmb/base", "cmb/b", "cmb/a", "cmb/a+b"]);
    assert.equal(read(join(p("c73b"), "list.js")), LIST);
    assert.equal(read(join(p("c73b"), "glue.js")), "a and b\n");

    // Without the pair: no combination.
    r = ok(sb.create("cmb", p("c73c"), "--with", "a,c"));
    assert.ok(!r.out.includes("cmb/a+b"), r.out);
    assert.deepEqual(manifest(p("c73c")).layers, ["cmb/base", "cmb/a", "cmb/c"]);

    // A combination is never named by the User.
    fails(sb.create("cmb", p("c73d"), "--with", "a+b"), `"a+b" is a combination; it is added by itself`);
    assert.ok(!existsSync(p("c73d")));
  });

  test("c74: add brings the combination to a project that has the other feature, keeping the User's edits", () => {
    ok(sb.create("cmb", p("c74"), "--with", "a"));
    writeFileSync(join(p("c74"), "a.js"), "a\nmine\n");
    sb.init(p("c74"));
    let r = ok(sb.add(p("c74"), "b", "--dry-run"));
    has(r, "Without --dry-run, this adds cmb/b, cmb/a+b.");
    r = ok(sb.add(p("c74"), "b"));
    assert.deepEqual(addedFor(r.out, "cmb/a+b"), ["write b.js", "write glue.js", "write list.js"]);
    assert.equal(read(join(p("c74"), "a.js")), "a\nmine\n");
    assert.equal(read(join(p("c74"), "list.js")), LIST);
    assert.deepEqual(manifest(p("c74")).layers, ["cmb/base", "cmb/a", "cmb/b", "cmb/a+b"]);

    has(ok(sb.add(p("c74"), "b")), "Skipping cmb/b: already in the project");
    fails(sb.add(p("c74"), "a+b"), `"a+b" is a combination`);
  });

  test("c75: a combination that conflicts stops the run; continue and continue --abort handle both layers", () => {
    ok(sb.create("cmb", p("c75"), "--with", "a"));
    // The User's change next to the line the combination adds.
    writeFileSync(join(p("c75"), "list.js"), `export default [\n  "base",\n  "a-mine",\n];\n`);
    sb.init(p("c75"));
    let r = fails(sb.add(p("c75"), "b,c"), "Stopped at cmb/b (as cmb/a+b), with 1 file(s) to fix by hand:");
    has(r, "Keep cmb/b (as cmb/a+b) and add the rest (cmb/c):");
    has(r, "Take cmb/b (as cmb/a+b) out again, and leave the rest out too:");
    assert.deepEqual(manifest(p("c75")), {
      layers: ["cmb/base", "cmb/a", "cmb/b", "cmb/a+b", "cmb/c"],
      pending: { layers: ["cmb/b", "cmb/a+b", "cmb/c"], files: ["list.js"] },
    });
    has(read(join(p("c75"), ".start-pending/CONFLICTS.md")), "- Not added yet: `cmb/c`");

    r = ok(sb.cont(p("c75"), "--abort"));
    has(r, "Took cmb/b (as cmb/a+b) out again");
    has(r, "Not in the project: cmb/b, cmb/a+b, cmb/c.");
    has(r, "add cmb/b,cmb/c");
    assert.deepEqual(manifest(p("c75")), { layers: ["cmb/base", "cmb/a"] });
    assert.deepEqual(files(p("c75")), ["a.js", "list.js", "start.json"]);

    // Again, fixed by hand this time: continue adds c, and keeps both layers of the step.
    fails(sb.add(p("c75"), "b,c"), "Stopped at cmb/b (as cmb/a+b)");
    writeFileSync(join(p("c75"), "list.js"), `export default [\n  "base",\n  "a-mine",\n  "b",\n];\n`);
    r = ok(sb.cont(p("c75")));
    has(r, "Done: added cmb/c.");
    assert.deepEqual(manifest(p("c75")), { layers: ["cmb/base", "cmb/a", "cmb/b", "cmb/a+b", "cmb/c"] });
    assert.deepEqual(files(p("c75")), ["a.js", "b.js", "c.js", "glue.js", "list.js", "start.json"]);
  });

  test("c76: no combination for releases, nor when the project has the other feature at a release", () => {
    for (const feature of ["base", "a", "b", "a+b"]) sb.git("tag", `cmb/${feature}@1.0.0`, `cmb/${feature}`);
    // Started from a release: the features come from theirs, and a and b conflict as they are.
    let r = fails(sb.create("cmb@1.0.0", p("c76"), "--with", "a,b"), "Stopped at cmb/b@1.0.0, with 1 file(s)");
    assert.ok(!r.out.includes("cmb/a+b"), r.out);

    r = fails(sb.create("cmb", p("c76b"), "--with", "a@1.0.0,b"), "Stopped at cmb/b, with 1 file(s)");
    has(r, "Warning: cmb/a+b is not added: it was built on the tip of cmb/a, but the project has cmb/a@1.0.0");
  });
});

describe("imports", () => {
  before(() => buildImports(sb));
  const DEPS = { "imp-lib": "^1.0.0" };

  test("c80: a feature that imports another base brings its listed files, renamed, and its listed keys", () => {
    const r = ok(sb.create("ib", p("c80"), "--with", "worker"));
    assert.deepEqual(addedFor(r.out, "ib/worker"), ["write imp.json", "write package.json"]);
    assert.deepEqual(addedFor(r.out, "imp/base"), [
      "write .dev.vars.example",
      "merge package.json",
      "write worker/index.js",
      "write worker/lib.js",
    ]);
    // imp's own README, config, name and scripts stay out.
    assert.deepEqual(files(p("c80")), [
      ".dev.vars.example",
      "imp.json",
      "package.json",
      "src/app.js",
      "start.json",
      "worker/index.js",
      "worker/lib.js",
    ]);
    assert.deepEqual(readJson(join(p("c80"), "package.json")), {
      name: "ib-app",
      scripts: { dev: "vite", deploy: "imp deploy" },
      dependencies: DEPS,
    });
    assert.equal(read(join(p("c80"), "imp.json")), `{ "main": "worker/index.js" }\n`);
    assert.deepEqual(manifest(p("c80")), { layers: ["ib/base", "ib/worker"] });
  });

  test("c81: a feature of the imported base is added by its full name, after the feature that imports", () => {
    let r = ok(sb.create("ib", p("c81"), "--with", "worker,imp/extra"));
    assert.deepEqual(addedFor(r.out, "imp/extra"), [
      "merge package.json",
      "write worker/extra.js",
      "write worker/index.js",
    ]);
    assert.deepEqual(readJson(join(p("c81"), "package.json")).dependencies, { ...DEPS, "extra-lib": "^2.0.0" });
    assert.equal(readJson(join(p("c81"), "package.json")).scripts.dev, "vite");
    assert.ok(!existsSync(join(p("c81"), "README.md")));
    assert.deepEqual(manifest(p("c81")), { layers: ["ib/base", "ib/worker", "imp/extra"] });

    // Given first, it waits for the feature that imports; given twice, once.
    r = ok(sb.create("ib", p("c81b"), "--with", "imp/extra,worker,imp/extra"));
    has(r, "imp/extra needs the import of imp/base that ib/worker brings; it is added first");
    has(r, "Skipping ib/worker: already added, as a feature given before it needs the import it brings");
    has(r, "Skipping imp/extra: already given");
    assert.deepEqual(manifest(p("c81b")), { layers: ["ib/base", "ib/worker", "imp/extra"] });
    sameDirs(p("c81"), p("c81b"));
  });

  test("c82: add brings a feature of the imported base to a project that imports it, keeping the User's edits", () => {
    ok(sb.create("ib", p("c82"), "--with", "worker"));
    appendFileSync(join(p("c82"), "worker/index.js"), "// mine\n");
    sb.init(p("c82"));
    let r = ok(sb.add(p("c82"), "imp/extra", "--dry-run"));
    has(r, "Without --dry-run, this adds imp/extra.");
    r = ok(sb.add(p("c82"), "imp/extra"));
    assert.deepEqual(addedFor(r.out, "imp/extra"), [
      "merge package.json",
      "write worker/extra.js",
      "merge worker/index.js",
    ]);
    const index = read(join(p("c82"), "worker/index.js"));
    assert.ok(index.includes(`import extra from "./extra.js";`) && index.endsWith("// mine\n"), index);
    assert.deepEqual(manifest(p("c82")).layers, ["ib/base", "ib/worker", "imp/extra"]);
    has(ok(sb.add(p("c82"), "imp/extra")), "Skipping imp/extra: already in the project");

    // Without the import, or with a version: no.
    const without = "imp/extra is a feature of the base imp: it can only be added to a ib project that has a feature";
    fails(sb.create("ib", p("c82b"), "--with", "imp/extra"), without);
    assert.ok(!existsSync(p("c82b")));
    ok(sb.create("ib", p("c82c")));
    fails(sb.add(p("c82c"), "imp/extra"), without);
    sb.git("tag", "imp/extra@1.0.0", "imp/extra");
    fails(
      sb.create("ib", p("c82d"), "--with", "worker,imp/extra@1.0.0"),
      "features of an imported base come from the tip only",
    );
  });

  test("c83: imported keys that conflict go to <file>.start-new; continue and continue --abort", () => {
    ok(sb.create("ib", p("c83")));
    const mine = `{\n  "name": "ib-app",\n  "scripts": { "dev": "vite" },\n  "dependencies": { "imp-lib": "^0.1.0" }\n}\n`;
    writeFileSync(join(p("c83"), "package.json"), mine);
    sb.init(p("c83"));
    let r = fails(sb.add(p("c83"), "worker"), "Stopped at ib/worker, with 1 file(s) to fix by hand:");
    has(r, "package.json: the imported keys conflict with your project's; they are in package.json.start-new");
    assert.deepEqual(readJson(join(p("c83"), "package.json.start-new")), { dependencies: DEPS });
    assert.deepEqual(manifest(p("c83")).pending, { layers: ["ib/worker"], files: ["package.json"] });
    has(read(join(p("c83"), ".start-pending/CONFLICTS.md")), "the imported keys conflict");
    fails(sb.cont(p("c83")), "still has 1 thing(s) to fix");

    r = ok(sb.cont(p("c83"), "--abort"));
    has(r, "Took ib/worker out again");
    assert.deepEqual(files(p("c83")), ["package.json", "src/app.js", "start.json"]);
    assert.equal(read(join(p("c83"), "package.json")), mine);
    assert.deepEqual(manifest(p("c83")), { layers: ["ib/base"] });

    fails(sb.add(p("c83"), "worker"), "Stopped at ib/worker");
    rmSync(join(p("c83"), "package.json.start-new"));
    has(ok(sb.cont(p("c83"))), "Done: ib/worker is in the project.");
    assert.deepEqual(manifest(p("c83")), { layers: ["ib/base", "ib/worker"] });
    assert.ok(existsSync(join(p("c83"), "worker/index.js")));
  });

  test("c84: an inherited import is not a second one; an import of the same base in another way stops", () => {
    let r = ok(sb.create("ib", p("c84"), "--with", "sub"));
    has(r, "ib/sub is built on ib/worker, which is added first");
    assert.equal(added(r.out).filter((block) => block.layer === "imp/base").length, 1);
    assert.deepEqual(manifest(p("c84")).layers, ["ib/base", "ib/worker", "ib/sub"]);

    ok(sb.create("ib", p("c84b"), "--with", "worker"));
    r = ok(sb.add(p("c84b"), "sub"));
    assert.equal(added(r.out).filter((block) => block.layer === "imp/base").length, 0);
    assert.deepEqual(addedFor(r.out, "ib/sub"), ["write sub.js"]);

    fails(
      sb.create("ib", p("c84c"), "--with", "worker,other"),
      "ib/other imports imp/base, which ib/worker imports already, in another way",
    );
    assert.ok(!existsSync(p("c84c")));
  });

  test("c85: mixins are still told apart; releases import the tip; import links and paths are checked", () => {
    ok(sb.create("ib", p("c85"), "--with", "imx/svc"));
    assert.deepEqual(manifest(p("c85")), { layers: ["ib/base"], mixins: ["imx/svc"] });

    for (const layer of ["ib/base", "ib/worker"]) sb.git("tag", `${layer}@1.0.0`, layer);
    const r = ok(sb.create("ib@1.0.0", p("c85b"), "--with", "worker"));
    has(r, "Warning: ib/worker@1.0.0 imports the tip of imp/base; imports have no releases");
    assert.ok(existsSync(join(p("c85b"), "worker/index.js")));

    // A link that leads elsewhere is not an import: the usual rules for links apply.
    const other = sb.worktree("ib/other");
    const relink = (path: string, target: string, message: string) => {
      rmSync(join(other, "api"), { force: true });
      mkdirSync(dirname(join(other, path)), { recursive: true });
      symlinkSync(target, join(other, path));
      sb.lc("ib/other", `ib/other: ${message}`);
    };
    relink("api", "../../imp/extra/src", "a link elsewhere");
    fails(sb.create("ib", p("c85c"), "--with", "other"), "ib/other: api is a symlink to ../../imp/extra/src, which");
    // A link into the imported base is checked as a path the CLI writes to.
    relink("api", "../../imp/base/../out", "a path out of the base");
    fails(sb.create("ib", p("c85c"), "--with", "other"), `"../out" must be a path relative to the root`);
    relink(".start-pending/x", "../../../imp/base/src", "into .start-pending");
    fails(sb.create("ib", p("c85c"), "--with", "other"), `".start-pending/x" cannot be imported`);
    assert.ok(!existsSync(p("c85c")));
  });
});
