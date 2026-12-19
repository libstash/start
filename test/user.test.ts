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
import { parseLayerConfig, type FileOptions } from "../src/shared/layer-config.ts";
import { layerIcon } from "../src/shared/output.ts";
import { rawConfigUrl } from "../src/user/fetch.ts";
import { npxSpec, scriptOrigin } from "../src/user/invocation.ts";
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
    has(ok(sb.create("test", p("c71"))), "✅ Created test/base · 5 files");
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
    assert.deepEqual(manifest(p("c71")), { name: "c71", layers: ["test/base"] });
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
    has(
      r,
      "   🏠 test/base\n   🔌 test-mixin/node  with test-mixin/base\n   🔌 test-mixin/node  with test-mixin/base\n",
    );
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
      name: "c13",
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
    ok(sb.create("test", p("c15b"), "--name", "c15a"));
    sb.init(p("c15b"));
    ok(sb.add(p("c15b"), all));
    sameDirs(p("c15a"), p("c15b"));
  });

  test("c16: npm create is the same as npx create", () => {
    ok(sb.npmCreate("test", p("c16a"), "--with", "feature-1"));
    ok(sb.create("test", p("c16b"), "--name", "c16a", "--with", "feature-1"));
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
    has(r, "Would add test/feature-1 · ");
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
    has(r, "✅ Nothing to add");
    sb.assertClean(p("c23"));
  });

  test("c24: a mixin feature again", () => {
    ok(sb.create("test", p("c24"), "--with", "test-mixin/node"));
    sb.init(p("c24"));
    const r = ok(sb.add(p("c24"), "test-mixin/node"));
    has(r, "   🔌 test-mixin/node  with test-mixin/base\n");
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
    const r = fails(sb.add(p("c26"), "feature-1"), "1 file to fix");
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
      "keep   src/comp.js   deleted by the feature, but changed in your project",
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
    has(r, "skip  compose.yaml  kept the project's file");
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
    has(fails(sb.sk("foo"), `unknown command "foo"`), "👉 For the commands, run:\n   npx @libstash/start help\n");
    has(ok(sb.sk("--help")), "commands:\n  create <base>");
    has(ok(sb.sk("help")), "commands:\n  create <base>");
    // A usage error says what is missing, and where the options are; parseArgs' errors too.
    has(
      fails(sb.sk("create"), "give the base to start from"),
      "👉 For the options, run:\n   npx @libstash/start create --help\n",
    );
    has(fails(sb.npmCreate(), "give the base to start from"), "npm create @libstash/start -- --help\n");
    has(
      fails(sb.sk("create", "test", "--nope"), "❌ create: Unknown option '--nope'\n"),
      "npx @libstash/start create --help",
    );
    has(fails(sb.add(p("c31"), "--nope"), "❌ add: Unknown option '--nope'\n"), "npx @libstash/start add --help");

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
    ok(sb.create("test", p("c31-ref"), "--name", made[0]!.replace("_", "-"), "--with", "feature-1"));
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
    has(r, "Added test/feature-1@1.0.10 · ");
    assert.deepEqual(manifest(p("c41")).layers, ["test/base@1.0.0", "test/feature-1@1.0.10"]);
  });

  test("c42: an older feature release on the tip of the base keeps the base's later changes", () => {
    const r = ok(sb.create("test", p("c42"), "--with", "feature-1@1.0.0"));
    // Every layer downloaded has a line; one only read, muted, with what it was for.
    has(r, "   🧩 test/feature-1@1.0.0\n   🏠 test/base@1.0.0  ancestor of test/feature-1@1.0.0\n");
    has(r, "⚠️  test/feature-1@1.0.0 was built on test/base@1.0.0, but the project started from test/base;");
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
    has(r, "✅ Done · added 1 layer\n");
    has(read(join(p("c43"), "src/app.js")), `footer = "two"`);
    assert.deepEqual(manifest(p("c43")), {
      name: "c43",
      layers: ["test/base@1.0.0", "test/feature-2@1.0.0"],
      mixins: ["test-mixin/node@1.0.0"],
    });
    assert.equal(count(read(join(p("c43"), "compose.yaml")), "  node:"), 1);
  });

  test("c44: legacy layers warn; bad or missing versions fail", () => {
    const r = ok(sb.create("test", p("c44"), "--with", "old"));
    has(r, "⚠️  test/old is legacy, no longer maintained: use feature-1");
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
    const blocked = fails(sb.add(p("c51b"), "swap"), "2 files to fix");
    assert.match(blocked.out, /\n   conflict +dir +your project has a folder here, where the feature has a file\n/);
    assert.match(blocked.out, /\n   keep +dir\/inner\.js +deleted by the feature, but changed in your project\n/);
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

    const dry = fails(sb.add(p("c54"), list, "--dry-run"), "Would stop at test/feature-1 · 1 file to fix");
    sb.assertClean(p("c54"));
    assert.deepEqual(manifest(p("c54")), { name: "c54", layers: ["test/base"] });
    const real = fails(sb.add(p("c54"), list), "Stopped at test/feature-1 · 1 file to fix");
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
      "❌ Stopped at test/clash · 1 file to fix\n",
    );
    // The file is in the rows of the layer, not listed again.
    assert.match(r.out, /\n   conflict +src\/app\.js +1 conflict\n/);
    assert.ok(!r.out.slice(r.out.indexOf("Stopped at")).includes("src/app.js"), r.out);
    // As the run was started: the --repo it was given is repeated, as it is not stored.
    has(
      r,
      "👉 Fix it in ../cases/c62, then run there, to add the rest (test/feature-2, test-mixin/node):\n" +
        `   npx @libstash/start continue --repo ${sb.repo}\n`,
    );
    has(r, `\n   ↩️  Or take it out, and the rest:\n      npx @libstash/start continue --abort --repo ${sb.repo}\n`);
    assert.deepEqual(
      added(r.out).map((block) => block.layer),
      ["test/feature-1", "test/clash"],
    );
    // start.json lists every layer of the run from the start; pending says which are not done, the one with the
    // conflicts first.
    assert.deepEqual(manifest(dir), {
      name: "c62",
      layers: ["test/base", "test/feature-1", "test/clash", "test/feature-2"],
      mixins: ["test-mixin/node"],
      pending: { layers: ["test/clash", "test/feature-2", "test-mixin/node"], files: ["src/app.js"] },
    });
    assert.ok(existsSync(join(dir, "clash.js")) && !existsSync(join(dir, "src/two.js")));

    // A guide for fixing them, e.g. by an AI agent, next to the backup.
    has(r, "   🤖 Fix with an AI agent:\n      Fix the conflicts as .start-pending/CONFLICTS.md describes.\n");
    const guide = read(join(dir, ".start-pending/CONFLICTS.md"));
    for (const text of [
      "- Layers already in the project: `test/base`, `test/feature-1`",
      "- Stopped at: `test/clash`, merged against its ancestor `test/base`",
      "- Not added yet: `test/feature-2`, `test-mixin/node`",
      "| `src/app.js` | 1 conflict |",
      "||||||| test/base\nthe lines of the base the feature was built on\n=======\nthe feature's lines\n>>>>>>> test/clash",
      `npx @libstash/start continue --repo ${sb.repo}\n`,
      `npx @libstash/start continue --abort --repo ${sb.repo}\n`,
    ]) {
      assert.ok(guide.includes(text), `expected ${JSON.stringify(text)} in:\n${guide}`);
    }

    // Nothing else is added, and continue waits, until the file is fixed.
    has(
      fails(sb.add(dir, "feature-2"), "test/clash is waiting for its conflicts to be fixed\n"),
      `👉 Fix them, then run:\n   npx @libstash/start continue --repo ${sb.repo}\n`,
    );
    has(
      fails(
        sb.cont(dir),
        "❌ continue: test/clash still has 1 file to fix:\n   src/app.js: still has conflict markers\n",
      ),
      `\n👉 Fix it, then run again:\n   npx @libstash/start continue --repo ${sb.repo}\n\n↩️  Or take it out:\n   npx @libstash/start continue --abort --repo ${sb.repo}\n`,
    );
    assert.ok(existsSync(join(dir, ".start-pending/backup.json")));

    keepOurs(join(dir, "src/app.js"));
    const c = ok(sb.cont(dir));
    has(c, "\n⏩ Continue\n");
    has(c, "✅ Done · test/clash is in the project; added 2 layers\n");
    assert.deepEqual(
      added(c.out).map((block) => block.layer),
      ["test/feature-2", "test-mixin/base", "test-mixin/node"],
    );
    assert.deepEqual(manifest(dir), {
      name: "c62",
      layers: ["test/base", "test/feature-1", "test/clash", "test/feature-2"],
      mixins: ["test-mixin/node"],
    });
    assert.ok(!existsSync(join(dir, ".start-pending")) && existsSync(join(dir, "src/two.js")));
    has(ok(sb.cont(dir)), "Nothing to continue");

    // The last layer of a run stops it too: continue then only finishes.
    const last = p("c62b");
    has(
      fails(sb.create("test", last, "--with", "feature-1,clash"), "Stopped at test/clash"),
      `then run there:\n   npx @libstash/start continue --repo ${sb.repo}\n`,
    );
    keepOurs(join(last, "src/app.js"));
    assert.deepEqual(manifest(last).pending, { layers: ["test/clash"], files: ["src/app.js"] });
    has(ok(sb.cont(last)), "✅ Done · test/clash is in the project\n");
    assert.deepEqual(manifest(last), { name: "c62b", layers: ["test/base", "test/feature-1", "test/clash"] });

    // npm create exits with 0 on a stop: npm would report any other code as its own failure, under the next steps.
    const npm = p("c62c");
    has(ok(sb.npmCreate("test", npm, "--with", "feature-1,clash")), "❌ Stopped at test/clash · 1 file to fix\n");
    assert.deepEqual(manifest(npm).pending, { layers: ["test/clash"], files: ["src/app.js"] });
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
      assert.deepEqual(manifest(project), { name: "c65b", layers: ["test/base"] });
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
    has(
      fails(sb.cont(dir), "it may be half added\n"),
      `👉 Take its changes out, then add it again:\n   npx @libstash/start continue --abort --repo ${sb.repo}\n`,
    );
    const r = ok(sb.cont(dir, "--abort"));
    has(r, "✅ Took out the run that broke off · the files are as they were before it\n");
    has(r, "   ➖ Not in the project: test/clash, test/feature-2\n");
    ok(sb.create("test", p("c66ref"), "--name", "c66", "--with", "feature-1"));
    sameDirs(dir, p("c66ref"));
    has(ok(sb.cont(dir)), "Nothing to continue");
  });

  test("c63: continue --abort takes the layer out again, with the layers after it", () => {
    fails(sb.create("test", p("c63"), "--with", "feature-1,clash,feature-2"), "Stopped at test/clash");
    const r = ok(sb.cont(p("c63"), "--abort"));
    has(r, "\n↩️  Continue · abort\n");
    has(r, "✅ Took test/clash out · the files are as they were before it\n");
    has(r, "   ➖ Not in the project: test/clash, test/feature-2\n");
    has(r, "run:\n   npx @libstash/start add test/clash,test/feature-2");
    // As if only feature-1 had been asked for: the same files, and the same manifest.
    ok(sb.create("test", p("c63ref"), "--name", "c63", "--with", "feature-1"));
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
      name: "c63b",
      layers: ["test/base", "test/feature-1"],
      mixins: ["test-mixin/node", "test-mixin/node"],
      pending: { layers: ["test-mixin/node", "test/feature-1"], files: ["compose.yaml"] },
    });
    fails(sb.cont(dir), "compose.yaml: compose.yaml.rej is still there");
    ok(sb.cont(dir, "--abort"));
    sb.assertClean(dir);
    assert.deepEqual(manifest(dir), { name: "c63b", layers: ["test/base"], mixins: ["test-mixin/node"] });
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

    // Where the code comes from, said before a run that is not the package on npm.
    const origin = (packages: string[]) => {
      npx(packages);
      const hash = join(p("c72"), "_npx", String(packages.length) + packages.join("").length);
      return scriptOrigin(join(hash, "node_modules/@libstash/start/dist/user/invocation.js"), "libstash/start");
    };
    assert.equal(origin(["@libstash/start@1.2.3"]), undefined);
    assert.equal(origin(["@libstash/create-start"]), undefined);
    assert.deepEqual(origin(["github:libstash/start#main"]), { kind: "public", spec: "github:libstash/start#main" });
    assert.deepEqual(origin(["git+ssh://git@github.com/LibStash/start.git"]), {
      kind: "public",
      spec: "git+ssh://git@github.com/LibStash/start.git",
    });
    assert.deepEqual(origin(["github:kf5v/skeletons"]), {
      kind: "private",
      spec: "github:kf5v/skeletons",
      repo: "kf5v/skeletons",
    });
    assert.deepEqual(origin(["./start-0.1.1.tgz"]), { kind: "other", spec: "./start-0.1.1.tgz" });
    // A checkout of the repo, as the tests run it; an install of the package, without .git, says nothing.
    assert.deepEqual(scriptOrigin(join(sb.repo, "src/user/invocation.ts"), "libstash/start"), {
      kind: "local",
      root: sb.repo,
    });
    const installed = join(p("c72"), "node_modules/@libstash/start/dist/user/invocation.js");
    mkdirSync(dirname(installed), { recursive: true });
    writeFileSync(installed, "");
    assert.equal(scriptOrigin(installed, "libstash/start"), undefined);
    has(ok(sb.create("test", p("c72b"))), "🛠️  Local scripts · ");
  });
});

describe("stacked features", () => {
  before(() => buildStacked(sb));

  test("c68: a feature built on another brings it, and adds only its own changes", () => {
    let r = ok(sb.create("stk", p("c68"), "--with", "motion"));
    has(r, "stk/motion is built on stk/css, which is added first");
    assert.deepEqual(addedFor(r.out, "stk/css"), ["write css.js"]);
    assert.deepEqual(addedFor(r.out, "stk/motion"), ["write css.js"]);
    assert.deepEqual(manifest(p("c68")), { name: "c68", layers: ["stk/base", "stk/css", "stk/motion"] });
    assert.deepEqual(files(p("c68")), ["app.js", "css.js", "start.json"]);
    assert.equal(read(join(p("c68"), "css.js")), "css\nmotion\n");

    // The parent given too, before or after it: the same project.
    r = ok(sb.create("stk", p("c68b"), "--with", "motion,css,other"));
    has(r, "Skipping stk/css: already added, as another feature is built on it");
    assert.deepEqual(manifest(p("c68b")).layers, ["stk/base", "stk/css", "stk/motion", "stk/other"]);
    r = ok(sb.create("stk", p("c68c"), "--name", "c68", "--with", "css,motion"));
    assert.ok(!r.out.includes("added first"), r.out);
    sameDirs(p("c68"), p("c68c"));

    // A chain, added to a project that has the first of it, with the User's own change to the parent's file.
    ok(sb.create("stk", p("c68d"), "--with", "css"));
    writeFileSync(join(p("c68d"), "css.js"), "mine\ncss\n");
    sb.init(p("c68d"));
    r = ok(sb.add(p("c68d"), "deep", "--dry-run"));
    has(r, "   🧩 stk/motion\n   🧩 stk/deep\n");
    has(r, "Without --dry-run, this adds 2 layers.");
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
    has(r, "   🏠 cmb/base\n   🧩 cmb/a\n   🧩 cmb/b\n   🔗 cmb/a+b\n");
    has(r, "✅ Added cmb/b (as cmb/a+b) · 3 files");
    assert.deepEqual(addedFor(r.out, "cmb/b"), ["write b.js", "write glue.js", "write list.js"]);
    assert.deepEqual(manifest(p("c73")), { name: "c73", layers: ["cmb/base", "cmb/a", "cmb/b", "cmb/a+b"] });
    assert.deepEqual(files(p("c73")), ["a.js", "b.js", "glue.js", "list.js", "start.json"]);
    assert.equal(read(join(p("c73"), "list.js")), LIST);

    r = ok(sb.create("cmb", p("c73b"), "--with", "b,a"));
    has(r, "   🧩 cmb/b\n   🧩 cmb/a\n   🔗 cmb/a+b\n");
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
    has(r, "   🧩 cmb/b\n   🔗 cmb/a+b\n");
    has(r, "Without --dry-run, this adds 2 layers.");
    r = ok(sb.add(p("c74"), "b"));
    has(r, "   🧩 cmb/b\n   🔗 cmb/a+b\n   🧩 cmb/a  ancestor of cmb/b (as cmb/a+b)\n");
    assert.deepEqual(addedFor(r.out, "cmb/b"), ["write b.js", "write glue.js", "write list.js"]);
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
    let r = fails(sb.add(p("c75"), "b,c"), "Stopped at cmb/b (as cmb/a+b) · 1 file to fix");
    has(r, "then run, to add the rest (cmb/c):");
    has(r, "Or take it out, and the rest:");
    assert.deepEqual(manifest(p("c75")), {
      name: "c75",
      layers: ["cmb/base", "cmb/a", "cmb/b", "cmb/a+b", "cmb/c"],
      pending: { layers: ["cmb/b", "cmb/a+b", "cmb/c"], files: ["list.js"] },
    });
    has(read(join(p("c75"), ".start-pending/CONFLICTS.md")), "- Not added yet: `cmb/c`");

    r = ok(sb.cont(p("c75"), "--abort"));
    has(r, "Took cmb/b (as cmb/a+b) out · ");
    has(r, "Not in the project: cmb/b, cmb/a+b, cmb/c\n");
    has(r, "add cmb/b,cmb/c");
    assert.deepEqual(manifest(p("c75")), { name: "c75", layers: ["cmb/base", "cmb/a"] });
    assert.deepEqual(files(p("c75")), ["a.js", "list.js", "start.json"]);

    // Again, fixed by hand this time: continue adds c, and keeps both layers of the step.
    fails(sb.add(p("c75"), "b,c"), "Stopped at cmb/b (as cmb/a+b)");
    writeFileSync(join(p("c75"), "list.js"), `export default [\n  "base",\n  "a-mine",\n  "b",\n];\n`);
    r = ok(sb.cont(p("c75")));
    has(r, "✅ Done · cmb/b (as cmb/a+b) is in the project; added 1 layer\n");
    assert.deepEqual(manifest(p("c75")), { name: "c75", layers: ["cmb/base", "cmb/a", "cmb/b", "cmb/a+b", "cmb/c"] });
    assert.deepEqual(files(p("c75")), ["a.js", "b.js", "c.js", "glue.js", "list.js", "start.json"]);
  });

  test("c76: no combination for releases, nor when the project has the other feature at a release", () => {
    for (const feature of ["base", "a", "b", "a+b"]) sb.git("tag", `cmb/${feature}@1.0.0`, `cmb/${feature}`);
    // Started from a release: the features come from theirs, and a and b conflict as they are.
    let r = fails(sb.create("cmb@1.0.0", p("c76"), "--with", "a,b"), "Stopped at cmb/b@1.0.0 · 1 file");
    assert.ok(!r.out.includes("cmb/a+b"), r.out);

    r = fails(sb.create("cmb", p("c76b"), "--with", "a@1.0.0,b"), "Stopped at cmb/b · 1 file");
    has(r, "⚠️  cmb/a+b is not added: it was built on the tip of cmb/a, but the project has cmb/a@1.0.0");
  });
});

describe("imports", () => {
  before(() => buildImports(sb));
  const DEPS = { "imp-lib": "^1.0.0" };

  test("c80: a feature that imports another base brings its listed files, renamed, and its listed keys", () => {
    const r = ok(sb.create("ib", p("c80"), "--with", "worker"));
    has(r, "   🏠 ib/base\n   🧩 ib/worker\n   📥 imp/base  imported by ib/worker\n");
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
    assert.deepEqual(manifest(p("c80")), { name: "c80", layers: ["ib/base", "ib/worker"] });
  });

  test("c81: a feature of the imported base is added by its full name, after the feature that imports", () => {
    let r = ok(sb.create("ib", p("c81"), "--with", "worker,imp/extra"));
    has(r, "   📥 imp/base  imported by ib/worker\n   📥 imp/extra\n");
    assert.deepEqual(addedFor(r.out, "imp/extra"), [
      "merge package.json",
      "write worker/extra.js",
      "write worker/index.js",
    ]);
    assert.deepEqual(readJson(join(p("c81"), "package.json")).dependencies, { ...DEPS, "extra-lib": "^2.0.0" });
    assert.equal(readJson(join(p("c81"), "package.json")).scripts.dev, "vite");
    assert.ok(!existsSync(join(p("c81"), "README.md")));
    assert.deepEqual(manifest(p("c81")), { name: "c81", layers: ["ib/base", "ib/worker", "imp/extra"] });

    // Given first, it waits for the feature that imports; given twice, once.
    r = ok(sb.create("ib", p("c81b"), "--name", "c81", "--with", "imp/extra,worker,imp/extra"));
    has(r, "imp/extra needs the import of imp/base that ib/worker brings; it is added first");
    has(r, "Skipping ib/worker: already added, as a feature given before it needs the import it brings");
    has(r, "Skipping imp/extra: already given");
    assert.deepEqual(manifest(p("c81b")), { name: "c81", layers: ["ib/base", "ib/worker", "imp/extra"] });
    sameDirs(p("c81"), p("c81b"));
  });

  test("c82: add brings a feature of the imported base to a project that imports it, keeping the User's edits", () => {
    ok(sb.create("ib", p("c82"), "--with", "worker"));
    appendFileSync(join(p("c82"), "worker/index.js"), "// mine\n");
    sb.init(p("c82"));
    let r = ok(sb.add(p("c82"), "imp/extra", "--dry-run"));
    has(r, "   📥 imp/extra\n");
    has(r, "Without --dry-run, this adds 1 layer.");
    r = ok(sb.add(p("c82"), "imp/extra"));
    has(r, "   📥 imp/extra\n   🧩 ib/worker  read for its start.json\n   📥 imp/base  ancestor of imp/extra\n");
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
    let r = fails(sb.add(p("c83"), "worker"), "Stopped at ib/worker · 1 file to fix");
    assert.match(
      r.out,
      /\n   start-new +package\.json +the imported keys conflict with your project's; they are in package\.json\.start-new\n/,
    );
    assert.deepEqual(readJson(join(p("c83"), "package.json.start-new")), { dependencies: DEPS });
    assert.deepEqual(manifest(p("c83")).pending, { layers: ["ib/worker"], files: ["package.json"] });
    has(read(join(p("c83"), ".start-pending/CONFLICTS.md")), "the imported keys conflict");
    fails(sb.cont(p("c83")), "still has 1 file to fix");

    r = ok(sb.cont(p("c83"), "--abort"));
    has(r, "Took ib/worker out · ");
    assert.deepEqual(files(p("c83")), ["package.json", "src/app.js", "start.json"]);
    assert.equal(read(join(p("c83"), "package.json")), mine);
    assert.deepEqual(manifest(p("c83")), { name: "c83", layers: ["ib/base"] });

    fails(sb.add(p("c83"), "worker"), "Stopped at ib/worker");
    rmSync(join(p("c83"), "package.json.start-new"));
    has(ok(sb.cont(p("c83"))), "✅ Done · ib/worker is in the project\n");
    assert.deepEqual(manifest(p("c83")), { name: "c83", layers: ["ib/base", "ib/worker"] });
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

  test("c85: mixins are still told apart; releases import the tip; the paths come from start.json, checked", () => {
    ok(sb.create("ib", p("c85"), "--with", "imx/svc"));
    assert.deepEqual(manifest(p("c85")), { name: "c85", layers: ["ib/base"], mixins: ["imx/svc"] });

    for (const layer of ["ib/base", "ib/worker"]) sb.git("tag", `${layer}@1.0.0`, layer);
    const r = ok(sb.create("ib@1.0.0", p("c85b"), "--with", "worker"));
    has(r, "⚠️  ib/worker@1.0.0 imports the tip of imp/base; imports have no releases");
    assert.ok(existsSync(join(p("c85b"), "worker/index.js")));

    // The paths come from start.json, not the links: a download without them (as degit's tarball drops links to
    // outside the layer) imports the same, and a link at a listed path is removed unread, wherever it leads.
    const other = sb.worktree("ib/other");
    rmSync(join(other, "api"));
    sb.lc("ib/other", "ib/other: no link");
    ok(sb.create("ib", p("c85c"), "--with", "other"));
    assert.equal(read(join(p("c85c"), "api/lib.js")), `export default "lib";\n`);
    symlinkSync("../../imp/extra/src", join(other, "api"));
    sb.lc("ib/other", "ib/other: a link elsewhere");
    ok(sb.create("ib", p("c85d"), "--name", "c85c", "--with", "other"));
    assert.ok(!existsSync(join(p("c85d"), "api/extra.js")));
    sameDirs(p("c85c"), p("c85d"));

    // A link into the imported base at a path not listed, or a file at a listed path, stops.
    symlinkSync("../../imp/base/src", join(other, "server"));
    sb.lc("ib/other", "ib/other: a link not in paths");
    fails(
      sb.create("ib", p("c85e"), "--with", "other"),
      `ib/other: server is a symlink to ../../imp/base/src, but "server" is not in the "paths"`,
    );
    rmSync(join(other, "server"));
    rmSync(join(other, "api"));
    write(join(other, "api/mine.js"), "mine\n");
    sb.lc("ib/other", "ib/other: a file at a listed path");
    fails(sb.create("ib", p("c85e"), "--with", "other"), `ib/other: holds api/mine.js, but "api" is in the "paths"`);

    // The paths are checked as paths the CLI writes to.
    const paths = (entries: string, message: string) => {
      writeFileSync(join(other, "start.json"), `{ "import": { "from": "imp/base", "paths": { ${entries} } } }\n`);
      sb.lc("ib/other", `ib/other: ${message}`);
    };
    paths(`"api": "../out"`, "a path out of the base");
    fails(sb.create("ib", p("c85e"), "--with", "other"), `"../out" must be a path relative to the root`);
    paths(`".start-pending/x": "src"`, "into .start-pending");
    fails(sb.create("ib", p("c85e"), "--with", "other"), `".start-pending/x" cannot be imported`);
    paths(`"api": "src", "api/x": "README.md"`, "two paths to one place");
    fails(sb.create("ib", p("c85e"), "--with", "other"), `"api" and "api/x" lead to the same place`);
    assert.ok(!existsSync(p("c85e")));
  });
});

test("c92: a layer whose name matches a rule gets its icon in the list, else the one for its kind", () => {
  const rules = [
    { pattern: /^docker\//, icon: "🐳" },
    { pattern: /\/tailwindcss$/, icon: "🎨" },
    { pattern: /^docker\/node$/, icon: "🟩" },
  ];
  assert.equal(layerIcon("docker/node", "🔌", rules), "🐳"); // the first that matches
  assert.equal(layerIcon("solid/tailwindcss@1.2.0", "🧩", rules), "🎨"); // without the version
  assert.equal(layerIcon("solid/prettier", "🧩", rules), "🧩");
  assert.equal(layerIcon("solid/prettier", "🧩"), "🧩");
});

describe("project name", () => {
  /**
   * app/base writes the placeholder start-app; app/one (README.md) and app/two (src/main.js) each change a line
   * next to it, which would conflict with the project's name unless ancestor and theirs get the name too.
   */
  before(() => {
    ok(sb.dev("new", "app"));
    const base = sb.worktree("app/base");
    write(join(base, "README.md"), "# start-app\nintro\n");
    write(join(base, "src/main.js"), `export const name = "start-app";\nexport const other = "my-start-app";\n`);
    write(join(base, "logo.bin"), Buffer.from("start-app\0\n"));
    sb.lc("app/base", "app: base");
    for (const feature of ["one", "two"]) {
      ok(sb.dev("new", `app/${feature}`));
      const dir = sb.worktree(`app/${feature}`);
      if (feature === "one") writeFileSync(join(dir, "README.md"), "# start-app\nintro, with one\n");
      else writeFileSync(join(dir, "src/main.js"), `export const name = "start-app";\nexport const two = 2;\n`);
      write(join(dir, `${feature}.js`), `export default "start-app ${feature}";\n`);
      sb.lc(`app/${feature}`, `app/${feature}: content`);
    }
  });

  test("c94: the folder's name replaces start-app in every layer, so features next to it merge cleanly", () => {
    const dir = join(sb.cases, "My_Shop");
    ok(sb.create("app", dir, "--with", "one"));
    assert.equal(manifest(dir).name, "my-shop");
    assert.equal(read(join(dir, "README.md")), "# my-shop\nintro, with one\n");
    assert.equal(read(join(dir, "one.js")), `export default "my-shop one";\n`);
    // Only the whole word, and never in a binary file.
    has(read(join(dir, "src/main.js")), `name = "my-shop";\nexport const other = "my-start-app";`);
    assert.equal(read(join(dir, "logo.bin")), "start-app\0\n");

    // add takes the name from start.json: the ancestor and the feature get it too.
    const r = ok(sb.add(dir, "two"));
    assert.ok(!r.out.includes("conflict"), r.out);
    assert.equal(read(join(dir, "two.js")), `export default "my-shop two";\n`);
    assert.equal(read(join(dir, "src/main.js")), `export const name = "my-shop";\nexport const two = 2;\n`);
  });

  test("c94b: --name; a name that does not fit stops before anything is written", () => {
    ok(sb.create("app", p("c94b"), "--name", "shop-2"));
    assert.equal(manifest(p("c94b")).name, "shop-2");
    assert.equal(read(join(p("c94b"), "README.md")), "# shop-2\nintro\n");
    fails(sb.create("app", p("c94b-bad"), "--name", "My Shop"), `invalid name "My Shop"`);
    fails(sb.create("app", join(sb.cases, "___")), `cannot make a project name from the folder "___"`);
    assert.ok(!existsSync(p("c94b-bad")));
  });

  test("c94c: a project without a name in start.json gets no replacement, so the line next to it conflicts", () => {
    const dir = p("c94c");
    ok(sb.create("app", dir));
    const json = manifest(dir);
    delete json.name;
    writeFileSync(join(dir, "start.json"), JSON.stringify(json, null, 2) + "\n");
    fails(sb.add(dir, "one"), "README.md");
    assert.equal(read(join(dir, "one.js")), `export default "start-app one";\n`);
  });
});

describe("notes", () => {
  /**
   * nb/base has a note with the mixin feature nmx/node (at its release 1.0.0 with another text); nb/one inherits
   * it and adds one of its own with nmx/node and one alone; nb/bare has no start.json; nb/clash changes app.js.
   * nmx/node has a note alone (with a control character) and one for being added again.
   */
  const host = (version: string) =>
    `{ "notes": { "host": { "with": "nmx/node", "text": "Serve on all interfaces${version}: in compose.yaml, run \`npm run dev -- --host\`.", "files": ["compose.yaml"], "check": "\`docker compose up\`, then http://localhost:3000 answers." } } }\n`;
  const HOST = "Serve on all interfaces: in compose.yaml, run `npm run dev -- --host`.";
  const ONE = "One: set ONE in .env.";
  const ONE_NODE = "One with node: publish 9229.";
  const SERVER = "Runs `npm run dev` on port 3000.";
  /** In nmx/base, with {current}, which every nmx feature inherits; as nmx/node gets it. */
  const AGAIN_LAYER = "Rename the second service that `{current}` added.";
  const AGAIN = "Rename the second service that `nmx/node` added.";
  before(() => {
    ok(sb.dev("new", "nb"));
    const base = sb.worktree("nb/base");
    write(join(base, "app.js"), "one\n");
    writeFileSync(join(base, "start.json"), host(" (1.0)"));
    sb.lc("nb/base", "nb: base");
    sb.git("tag", "nb/base@1.0.0", "nb/base");
    writeFileSync(join(base, "start.json"), host(""));
    sb.lc("nb/base", "nb: base, later");
    ok(sb.dev("new", "nb/one"));
    const json = JSON.parse(host(""));
    json.notes["one-alone"] = { text: ONE };
    json.notes["one-node"] = { with: "nmx/node", text: ONE_NODE };
    writeFileSync(join(sb.worktree("nb/one"), "start.json"), JSON.stringify(json, null, 2) + "\n");
    write(join(sb.worktree("nb/one"), "one.js"), "one\n");
    sb.lc("nb/one", "nb/one: content");
    ok(sb.dev("new", "nb/bare"));
    rmSync(join(sb.worktree("nb/bare"), "start.json"));
    write(join(sb.worktree("nb/bare"), "bare.js"), "bare\n");
    sb.lc("nb/bare", "nb/bare: content");
    ok(sb.dev("new", "nb/clash"));
    writeFileSync(join(sb.worktree("nb/clash"), "app.js"), "clash\n");
    sb.lc("nb/clash", "nb/clash: content");

    ok(sb.dev("new", "nmx", "--mixin"));
    write(join(sb.worktree("nmx/base"), "compose.yaml"), "services:\n");
    const again = { with: "{current}", text: AGAIN_LAYER };
    writeFileSync(
      join(sb.worktree("nmx/base"), "start.json"),
      JSON.stringify({ type: "mixin", notes: { again } }, null, 2) + "\n",
    );
    sb.lc("nmx/base", "nmx: base");
    ok(sb.dev("new", "nmx/node"));
    const node = sb.worktree("nmx/node");
    writeFileSync(join(node, "compose.yaml"), "services:\n  node:\n    image: node\n");
    writeFileSync(
      join(node, "start.json"),
      JSON.stringify(
        {
          type: "mixin",
          files: { "compose.yaml": { strategy: "patch" } },
          notes: { again, server: { text: `${SERVER}\u001b[31m` } },
        },
        null,
        2,
      ) + "\n",
    );
    sb.lc("nmx/node", "nmx/node: content");
  });
  const texts = (dir: string) => ((manifest(dir).notes ?? []) as { text: string }[]).map((note) => note.text);

  test("c96: a note alone is shown with its layer, and recorded in the project's start.json", () => {
    const dir = p("c96");
    const r = ok(sb.create("nb", dir, "--with", "one"));
    has(r, `📝 Notes (1)\n\n   nb/one\n      ${ONE}\n`);
    has(r, "Apply the notes in start.json: make each change not made yet, and confirm its check.");
    assert.deepEqual(manifest(dir).notes, [{ from: "nb/one", text: ONE }]);
  });

  test("c96b: adding the other layer of a pair records the notes of the layers already there, once; every run shows all", () => {
    const dir = p("c96");
    const r = ok(sb.add(dir, "nmx/node"));
    // The base's note, which nb/one inherits, is the base's; the control character is not printed.
    has(r, `   nb/base with nmx/node\n      ${HOST}\n      compose.yaml · check: \`docker compose up\``);
    has(r, `   nb/one with nmx/node\n      ${ONE_NODE}\n`);
    has(r, `   nmx/node\n      ${SERVER}[31m\n`); // without the escape character, the rest is plain text
    assert.ok(!r.out.includes("\u001b"), r.out);
    has(r, `   nb/one\n      ${ONE}\n`); // recorded before, shown again
    has(r, "📝 Notes (4)");
    assert.deepEqual(texts(dir), [ONE, HOST, ONE_NODE, `${SERVER}\u001b[31m`]);
    assert.deepEqual(manifest(dir).notes[1], {
      from: "nb/base",
      with: "nmx/node",
      text: HOST,
      files: ["compose.yaml"],
      check: "`docker compose up`, then http://localhost:3000 answers.",
    });

    // Added again: the note for that is recorded too, and all are shown.
    const again = ok(sb.add(dir, "nmx/node"));
    has(again, "📝 Notes (5)");
    has(again, `   nmx/node with nmx/node\n      ${AGAIN}\n`);
    assert.equal(texts(dir).length, 5);
    // Nothing new: all the notes still.
    has(ok(sb.add(dir, "bare")), "📝 Notes (5)");
    assert.equal(texts(dir).length, 5);
  });

  test("c96c: the other order, in one run, and a layer at a release read at its tag", () => {
    const dir = p("c96c");
    ok(sb.create("nb", dir));
    has(ok(sb.add(dir, "nmx/node")), `nb/base with nmx/node\n      ${HOST}\n`);
    const r = ok(sb.add(dir, "one"));
    has(r, "📝 Notes (4)");
    has(r, `nb/one with nmx/node\n      ${ONE_NODE}\n`);
    has(r, HOST);

    const all = ok(sb.create("nb", p("c96c-all"), "--with", "one,nmx/node"));
    has(all, "📝 Notes (4)");
    assert.ok(!all.out.includes(AGAIN), all.out);

    const old = p("c96c-release");
    ok(sb.create("nb@1.0.0", old));
    has(ok(sb.add(old, "nmx/node")), "Serve on all interfaces (1.0): in compose.yaml");
  });

  test("c96d: a layer without start.json has no notes; one that cannot be read gives a warning", () => {
    const dir = p("c96d");
    ok(sb.create("nb", dir, "--with", "bare"));
    const r = ok(sb.add(dir, "nmx/node"));
    assert.ok(!r.out.includes("cannot read"), r.out);
    const json = manifest(dir);
    json.layers.push("nb/ghost");
    writeFileSync(join(dir, "start.json"), JSON.stringify(json, null, 2) + "\n");
    const w = ok(sb.add(dir, "one"));
    has(w, "cannot read the notes of nb/ghost, so they are not shown");
    has(w, ONE);
  });

  test("c96e: notes only once the run is done; continue --abort takes those of the layers taken out; a dry run records none", () => {
    const dir = p("c96e");
    ok(sb.create("nb", dir));
    writeFileSync(join(dir, "app.js"), "mine\n");
    const r = fails(sb.add(dir, "clash,nmx/node"), "Stopped at nb/clash");
    assert.ok(!r.out.includes("Notes"), r.out); // not before the conflicts are fixed
    assert.deepEqual(texts(dir), [HOST, `${SERVER}\u001b[31m`]);
    ok(sb.cont(dir, "--abort"));
    assert.equal(manifest(dir).notes, undefined);

    has(ok(sb.add(dir, "nmx/node", "--dry-run")), HOST);
    assert.equal(manifest(dir).notes, undefined);

    // Fixed and continued: all the notes again, at the end, both when layers are left to add and when none are.
    fails(sb.add(dir, "clash,nmx/node"), "Stopped at nb/clash");
    writeFileSync(join(dir, "app.js"), "mine\n");
    const c = ok(sb.cont(dir));
    has(c, "✅ Done · nb/clash is in the project; added");
    has(c, "📝 Notes (2)");
    has(c, HOST);
    const last = p("c96e-last");
    ok(sb.create("nb", last, "--with", "nmx/node"));
    writeFileSync(join(last, "app.js"), "mine\n");
    assert.ok(!fails(sb.add(last, "clash"), "Stopped at nb/clash").out.includes("Notes"));
    writeFileSync(join(last, "app.js"), "mine\n");
    const l = ok(sb.cont(last));
    has(l, "✅ Done · nb/clash is in the project\n");
    has(l, "📝 Notes (2)");
    has(l, HOST);
  });
});

test("c96f: the raw URL of a layer's start.json on GitHub; notes in a layer's start.json are checked", () => {
  const raw = "https://raw.githubusercontent.com/libstash/start/refs";
  assert.equal(rawConfigUrl("libstash/start", "solid/base"), `${raw}/heads/solid/base/start.json`);
  assert.equal(rawConfigUrl("github:libstash/start", "solid/a+b"), `${raw}/heads/solid/a+b/start.json`);
  assert.equal(
    rawConfigUrl("https://github.com/libstash/start.git", "solid/base@1.2.0"),
    `${raw}/tags/solid/base@1.2.0/start.json`,
  );
  assert.equal(rawConfigUrl("git@github.com:libstash/start.git", "docker/node"), `${raw}/heads/docker/node/start.json`);
  assert.equal(rawConfigUrl("gitlab:libstash/start", "solid/base"), undefined);
  assert.equal(rawConfigUrl("https://gitlab.com/libstash/start", "solid/base"), undefined);

  const notes = (value: unknown) => parseLayerConfig(JSON.stringify({ notes: value }), "t/a").notes;
  assert.deepEqual(
    [...notes({ x: { with: "docker/node", text: " Do it. ", files: ["a/b.yaml"], check: "Look.", more: 1 } })],
    [["x", { with: "docker/node", text: "Do it.", files: ["a/b.yaml"], check: "Look." }]],
  );
  assert.equal(parseLayerConfig("{}", "t/a").notes.size, 0);
  assert.throws(() => notes([]), /"notes" must be an object of notes/);
  assert.throws(() => notes({ X: { text: "a" } }), /a note's name must be lowercase/);
  assert.throws(() => notes({ x: { text: "" } }), /"text" must be text/);
  assert.equal(notes({ x: { text: "a `{current}`", with: "{current}" } }).get("x")?.with, "{current}");
  assert.throws(() => notes({ x: { text: "a", with: "{other}" } }), /"with" must name a layer/);
  assert.throws(() => notes({ x: { text: "a", with: "docker" } }), /"with" must name a layer/);
  assert.throws(() => notes({ x: { text: "a", with: "docker/node@1.0.0" } }), /"with" must name a layer/);
  assert.throws(() => notes({ x: { text: "a", files: ["../x"] } }), /"files" must be a list of paths/);
});
