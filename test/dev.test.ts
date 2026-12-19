/*
 * The Dev commands (dev:new, dev:update, dev:cascade, dev:open, dev:release, dev:clear, dev:check, dev:continue),
 * building the test layers step by step. Fast.
 * Tests run in order: c1-c45 build on each other; later cases make layers of their own, but some use earlier ones
 * (test-mixin in c64 and c67).
 */
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, describe, test } from "node:test";
import { devRun } from "../src/dev/run.ts";
import { SHORT_LINKS } from "../src/dev/vscode.ts";
import { shellCommand } from "../src/shared/output.ts";
import { count, fails, has, ok, read, run, Sandbox } from "./helpers.ts";
import {
  buildCombinations,
  buildImports,
  buildStacked,
  updateBaseFooter,
  updateBaseReadme,
  writeBase,
  writeFeature1,
  writeFeature2,
  writeMixinBase,
  writeMixinNode,
} from "./layers.ts";

const sb = new Sandbox("dev");
const branches = () => sb.git("branch", "--list", "test*", "--format=%(refname:short)").split("\n").filter(Boolean);
const changed = (feature: string) => sb.git("diff", "--name-only", `test/base...${feature}`).split("\n").sort();
/** Creates a bare repo in the sandbox and adds it as origin; returns its path. */
const addOrigin = (name: string) => {
  const remote = join(sb.dir, name);
  sb.gitIn(sb.dir, "init", "--quiet", "--bare", remote);
  sb.git("remote", "add", "origin", remote);
  return remote;
};
/** Escapes text for a RegExp. */
const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** dev:new's row for the layer it made, and for a compose file it added. */
const made = (branch: string) => new RegExp(` ${esc(branch)} +branch, worktree +\\.worktrees/${esc(branch)}\n`);
const composeAdded = (path: string) => new RegExp(`📄 ${esc(path)} +file +added on main\n`);
/** Whether onto is an ancestor of branch, i.e. branch is merged up to it. */
const merged = (onto: string, branch: string) =>
  run("git", ["merge-base", "--is-ancestor", onto, branch], sb.repo).status === 0;

describe("dev:new, dev:update and dev:open", () => {
  test("c1: dev:new creates a base", () => {
    const r = ok(sb.dev("new", "test"));
    assert.match(r.out, made("test/base"));
    has(r, "vscode://");
    assert.equal(sb.git("log", "--format=%s", "test/base"), "test: init");
    assert.equal(sb.git("ls-tree", "--name-only", "test/base"), ".startignore\nstart.json");
    assert.equal(sb.git("show", "test/base:.startignore"), "");
    assert.deepEqual(JSON.parse(sb.git("show", "test/base:start.json")), {
      description: "",
      files: { "package.json": { strategy: "json" }, ".gitignore": { strategy: "union" } },
    });
    assert.equal(sb.gitIn(sb.worktree("test/base"), "branch", "--show-current"), "test/base");
    assert.equal(sb.git("branch", "--show-current"), "main");
    // compose/.skel copied into compose/test/ on main
    assert.match(r.out, composeAdded("compose/test/compose.base.yaml"));
    assert.match(r.out, composeAdded("compose/test/.env"));
    const compose = read(join(sb.repo, "compose/test/compose.base.yaml"));
    has(compose, "name: test\n");
    has(compose, "\n  base:\n");
    has(compose, "        source: ../../.worktrees/test/base\n        target: /app\n");
    has(compose, "create_host_path: false\n");
    assert.ok(!compose.includes("__"), "placeholders left in compose.base.yaml");
    assert.ok(!r.out.includes("compose.feature.yaml"), "a base gets no feature file");
    assert.ok(!existsSync(join(sb.repo, "compose/test/compose.feature.yaml")));
    assert.ok(lstatSync(join(sb.repo, "compose/test/.env")).isSymbolicLink());
  });

  test("c1b: dev:new copies compose/.skel links as they are, also a link to nothing", () => {
    const skel = join(sb.repo, "compose", ".skel");
    rmSync(join(skel, ".env"));
    symlinkSync("../../no-such.env", join(skel, ".env"));
    const r = ok(sb.dev("new", "testlink"));
    assert.match(r.out, composeAdded("compose/testlink/compose.base.yaml"));
    assert.equal(readlinkSync(join(sb.repo, "compose/testlink/.env")), "../../no-such.env");
    rmSync(join(skel, ".env"));
    symlinkSync("../../.env", join(skel, ".env"));
    sb.git("worktree", "remove", "--force", sb.worktree("testlink/base"));
    sb.git("branch", "-D", "testlink/base");
    rmSync(join(sb.repo, "compose", "testlink"), { recursive: true });
  });

  test("c2: dev:new rejects bad names and existing branches", () => {
    fails(sb.dev("new", "test"), "branch test/base already exists");
    fails(sb.dev("new", "Test"), `invalid name "Test"`);
    fails(sb.dev("new", "test/x", "--mixin"), "--mixin is only for a mixin base");
    fails(sb.dev("new", "testx/f"), "base testx/base not found; create it with: npm run dev:new testx");
    fails(sb.dev("new", "a/b/c"), `invalid name "a/b/c"`);
    assert.deepEqual(branches(), ["test/base"]);
  });

  test("c3: dev:new creates features from the tip of the base", () => {
    writeBase(sb.worktree("test/base"));
    sb.lc("test/base", "test: base content");
    const r = ok(sb.dev("new", "test/feature-1"));
    assert.match(r.out, made("test/feature-1"));
    assert.match(r.out, composeAdded("compose/test/compose.feature-1.yaml"));
    assert.ok(!r.out.includes("compose/test/.env"), "the base's .env link is kept, not copied again");
    assert.ok(!r.out.includes("compose/test/compose.base.yaml"), "the base's compose file is kept");
    const compose = read(join(sb.repo, "compose/test/compose.feature-1.yaml"));
    has(compose, "name: test\n");
    has(compose, "\n  feature-1:\n");
    has(compose, "      file: compose.base.yaml\n      service: base\n");
    has(compose, "        source: ../../.worktrees/test/feature-1\n        target: /app\n");
    has(compose, "create_host_path: false\n");
    assert.ok(!compose.includes("__"), "placeholders left in compose.feature-1.yaml");
    // A feature whose base has no compose file yet (e.g. a base pulled from origin) gets it, for its extends.
    rmSync(join(sb.repo, "compose/test/compose.base.yaml"));
    const r2 = ok(sb.dev("new", "test/feature-2"));
    assert.match(r2.out, made("test/feature-2"));
    assert.match(r2.out, composeAdded("compose/test/compose.base.yaml"));
    assert.match(r2.out, composeAdded("compose/test/compose.feature-2.yaml"));
    has(read(join(sb.repo, "compose/test/compose.base.yaml")), "        source: ../../.worktrees/test/base\n");
    const tip = sb.git("rev-parse", "test/base");
    assert.equal(sb.git("rev-parse", "test/feature-1"), tip);
    assert.equal(sb.git("rev-parse", "test/feature-2"), tip);
  });

  test("c4: the features hold only their own changes", () => {
    writeFeature1(sb.worktree("test/feature-1"));
    sb.lc("test/feature-1", "test/feature-1: content");
    writeFeature2(sb.worktree("test/feature-2"));
    sb.lc("test/feature-2", "test/feature-2: content");
    assert.deepEqual(changed("test/feature-1"), [
      ".startignore",
      "one.dev.js",
      "package.json",
      "src/app.js",
      "src/comp.js",
      "src/one.js",
    ]);
    assert.deepEqual(changed("test/feature-2"), ["assets/logo.bin", "package.json", "src/app.js", "src/two.js"]);
    has(sb.git("diff", "--numstat", "test/base...test/feature-2"), "-\t-\tassets/logo.bin"); // binary
  });

  test("c5: dev:new --mixin creates a mixin base", () => {
    const r = ok(sb.dev("new", "test-mixin", "--mixin"));
    has(r, "🆕 New test-mixin/base · mixin\n");
    assert.match(r.out, composeAdded("compose/test-mixin/compose.base.yaml"));
    writeMixinBase(sb.worktree("test-mixin/base"));
    sb.lc("test-mixin/base", "test-mixin: frame");
    assert.match(ok(sb.dev("new", "test-mixin/node")).out, made("test-mixin/node"));
    writeMixinNode(sb.worktree("test-mixin/node"));
    sb.lc("test-mixin/node", "test-mixin/node: content");
    assert.deepEqual(JSON.parse(sb.git("show", "test-mixin/base~1:start.json")), { type: "mixin", description: "" });
    assert.deepEqual(JSON.parse(sb.git("show", "test-mixin/node:start.json")).files, {
      "compose.yaml": { strategy: "patch" },
    });
  });

  test("c6: dev:update with nothing to do, or a wrong name", () => {
    const before = sb.git("rev-parse", "test/feature-1");
    has(ok(sb.dev("update", "test/feature-1")), "Update test/feature-1 · from test/base\n\n   ✅ already up to date");
    assert.equal(sb.git("rev-parse", "test/feature-1"), before);
    fails(sb.dev("update", "test/base"), "test/base is a base, not a feature");
    fails(sb.dev("update", "test/nosuch"), "branch test/nosuch not found");
  });

  test("c7: dev:update merges a base change", () => {
    updateBaseReadme(sb.worktree("test/base"));
    sb.lc("test/base", "test: readme");
    const r = ok(sb.dev("update", "test/feature-1"));
    has(r, "✅ dry run  no conflicts");
    assert.match(r.out, /✅ merged   \w+ test\/feature-1: update from test\/base/);
    has(sb.git("show", "test/feature-1:README.md"), "Updated.");
    assert.equal(changed("test/feature-1").length, 6);
  });

  test("c8: dev:update refuses a worktree with uncommitted changes", () => {
    const f2 = sb.worktree("test/feature-2");
    writeFileSync(join(f2, "README.md"), read(join(f2, "README.md")) + "x\n");
    fails(
      sb.dev("update", "test/feature-2"),
      "worktree .worktrees/test/feature-2 has uncommitted changes\n   commit or stash them first",
    );
    assert.equal(sb.gitIn(f2, "log", "-1", "--format=%s"), "test/feature-2: content");
    sb.gitIn(f2, "checkout", "--", "README.md");
  });

  test("c9: dev:update leaves conflicts to resolve, and --no-commit", () => {
    updateBaseFooter(sb.worktree("test/base"));
    sb.lc("test/base", "test: footer");
    const f2 = sb.worktree("test/feature-2");

    const r = ok(sb.dev("update", "test/feature-2"));
    has(r, "⚠️  dry run  1 file will conflict");
    has(r, "❌ merged   with 1 conflict");
    has(r, "❌ Conflicts (1)\n\n   src/app.js");
    sb.gitIn(f2, "rev-parse", "--verify", "--quiet", "MERGE_HEAD"); // throws if no merge is in progress
    fails(sb.dev("update", "test/feature-2"), "a merge is already in progress in .worktrees/test/feature-2");

    sb.gitIn(f2, "checkout", "--ours", "src/app.js");
    sb.gitIn(f2, "add", "src/app.js");
    sb.gitIn(f2, "commit", "--quiet", "--no-edit");
    has(sb.git("show", "test/feature-2:src/app.js"), `footer = "two"`);
    has(sb.git("show", "test/feature-2:README.md"), "Updated.");

    has(ok(sb.dev("update", "test/feature-1", "--no-commit")), "⏸️  staged   not committed");
    sb.gitIn(sb.worktree("test/feature-1"), "commit", "--quiet", "--no-edit");
    has(sb.git("show", "test/feature-1:src/app.js"), `footer = "base v2"`);

    has(ok(sb.dev("update", "test/feature-2")), "already up to date");
    for (const feature of ["test/feature-1", "test/feature-2"]) {
      sb.git("merge-base", "--is-ancestor", "test/base", feature); // throws if not
    }
  });

  test("c10: dev:open adds a missing worktree, or pulls the branch from origin", () => {
    const link = (branch: string) => `vscode://file${sb.worktree(branch)}?windowId=_blank`;
    has(ok(sb.dev("open", "test")), link("test/base"));
    // Where the terminal takes hyperlinks: shortened (unless SHORT_LINKS is off), the full link in the OSC 8 code.
    const label = SHORT_LINKS ? "vscode://…/.worktrees/test/base" : link("test/base");
    has(
      ok(sb.devEnv({ FORCE_HYPERLINK: "1" }, "open", "test")),
      `\x1b]8;;${link("test/base")}\x1b\\${label}\x1b]8;;\x1b\\`,
    );
    // The path in the row is a link to the folder too, showing the path as it is.
    has(
      ok(sb.devEnv({ FORCE_HYPERLINK: "1" }, "open", "test")),
      `✅ test/base  \x1b]8;;${link("test/base")}\x1b\\.worktrees/test/base\x1b]8;;\x1b\\\n`,
    );
    fails(sb.dev("open", "a/b/c"), `invalid name "a/b/c"`);

    // Worktree removed, or its folder deleted: added again from the local branch.
    sb.git("worktree", "remove", sb.worktree("test/feature-1"));
    let r = ok(sb.dev("open", "test/feature-1"));
    has(r, "✅ test/feature-1  added in .worktrees/test/feature-1");
    has(r, link("test/feature-1"));
    rmSync(sb.worktree("test/feature-1"), { recursive: true });
    has(ok(sb.dev("open", "test/feature-1")), "added in .worktrees/test/feature-1");
    assert.equal(sb.gitIn(sb.worktree("test/feature-1"), "branch", "--show-current"), "test/feature-1");

    fails(sb.dev("open", "test/nosuch"), `branch test/nosuch not found, and the repo has no remote "origin"`);

    // Only on origin: fetched, and checked out as a local branch tracking it.
    addOrigin("remote.git");
    sb.git("push", "--quiet", "origin", "test/feature-2");
    const tip = sb.git("rev-parse", "test/feature-2");
    sb.git("worktree", "remove", sb.worktree("test/feature-2"));
    sb.git("branch", "-D", "test/feature-2");
    r = ok(sb.dev("open", "test/feature-2"));
    has(r, "⬇️  test/feature-2  pulled from origin into .worktrees/test/feature-2");
    has(r, link("test/feature-2"));
    assert.equal(sb.git("rev-parse", "test/feature-2"), tip);
    assert.equal(sb.git("rev-parse", "--abbrev-ref", "test/feature-2@{upstream}"), "origin/test/feature-2");

    fails(sb.dev("open", "test/nosuch"), "branch test/nosuch not found, locally or on origin");
    sb.git("remote", "remove", "origin");
  });

  test("c95: dev:open without a name opens every layer branch, local or only on origin, and goes on past one that fails", () => {
    addOrigin("open-all.git");
    sb.git("push", "--quiet", "origin", "test/feature-2");
    sb.git("worktree", "remove", sb.worktree("test/feature-2"));
    sb.git("branch", "-D", "test/feature-2");
    sb.git("worktree", "remove", sb.worktree("test/feature-1"));
    // A branch whose worktree folder is taken by something else.
    sb.git("branch", "test/blocked", "test/base");
    mkdirSync(sb.worktree("test/blocked"), { recursive: true });

    const r = sb.dev("open");
    assert.equal(r.status, 1, r.out);
    has(r, "📂 Open all · ");
    assert.match(r.out, /🏠 test\/base +\.worktrees\/test\/base\n/);
    assert.match(r.out, /🧩 test\/feature-1 +added in \.worktrees\/test\/feature-1\n/);
    assert.match(r.out, /⬇️ +test\/feature-2 +pulled from origin into \.worktrees\/test\/feature-2\n/);
    assert.match(r.out, /🔌 test-mixin\/node +\.worktrees\/test-mixin\/node\n/);
    // Each row as the layer is done, the one that failed too; then why, under the heading.
    assert.match(
      r.out,
      /❌ test\/blocked +folder \.worktrees\/test\/blocked exists but is not the worktree of test\/blocked\n/,
    );
    has(r, "❌ Not opened (1)");
    has(r, "🧩 test/blocked  folder .worktrees/test/blocked exists but is not the worktree of test/blocked");
    assert.equal(sb.gitIn(sb.worktree("test/feature-2"), "branch", "--show-current"), "test/feature-2");
    rmSync(sb.worktree("test/blocked"), { recursive: true });
    assert.match(ok(sb.dev("open")).out, /test\/blocked +added in \.worktrees\/test\/blocked\n/);
    has(
      ok(sb.devEnv({ FORCE_HYPERLINK: "1" }, "open")),
      `\x1b]8;;vscode://file${sb.worktree("test/base")}?windowId=_blank\x1b\\.worktrees/test/base\x1b]8;;\x1b\\\n`,
    );
    fails(sb.dev("open", "test", "test/feature-1"), "usage: npm run dev:open");
    fails(sb.dev("open", "--all"), "usage: npm run dev:open");

    sb.git("worktree", "remove", sb.worktree("test/blocked"));
    sb.git("branch", "-D", "test/blocked");
    sb.git("remote", "remove", "origin");
  });

  test("c37: dev:release releases the base with all its features", () => {
    // origin is optional: only its tags are read, so the next number counts releases already published.
    const remote = addOrigin("release.git");

    fails(sb.dev("release", "test", "patch"), `unknown bump "patch"`);
    fails(sb.dev("release", "test/feature-1", "minor"), "a feature release is always the next patch");
    fails(sb.dev("release", "test/feature-1"), "test/base has no release yet");

    const r = ok(sb.dev("release", "test"));
    has(r, "Tagged locally (nothing was pushed):");
    has(
      r,
      "git push --atomic origin test/base test/feature-1 test/feature-2 " +
        "test/base@1.0.0 test/feature-1@1.0.0 test/feature-2@1.0.0",
    );
    has(r, "To undo instead: git tag -d test/base@1.0.0 test/feature-1@1.0.0 test/feature-2@1.0.0");
    for (const branch of ["test/base", "test/feature-1", "test/feature-2"]) {
      assert.equal(sb.git("rev-parse", `${branch}@1.0.0^{commit}`), sb.git("rev-parse", branch));
    }
    // Nothing is pushed: the branches and tags are left for the Dev to push.
    assert.equal(sb.gitIn(remote, "for-each-ref"), "");
    // Lightweight: degit resolves an annotated tag to the tag object, not to its commit.
    assert.equal(sb.git("cat-file", "-t", "test/base@1.0.0"), "commit");

    fails(sb.dev("release", "test"), "test/base has no changes since test/base@1.0.0");
    fails(sb.dev("release", "test/feature-1"), "test/feature-1 has no changes since test/feature-1@1.0.0");
  });

  test("c38: dev:release of a feature is the next patch", () => {
    const f1 = sb.worktree("test/feature-1");
    writeFileSync(join(f1, "src/one.js"), read(join(f1, "src/one.js")) + "// fix 1\n");
    writeFileSync(join(f1, "scratch.txt"), "x\n");
    fails(sb.dev("release", "test/feature-1"), "worktree .worktrees/test/feature-1 has uncommitted changes");
    rmSync(join(f1, "scratch.txt"));
    sb.lc("test/feature-1", "test/feature-1: fix 1");
    has(ok(sb.dev("release", "test/feature-1")), "git push --atomic origin test/feature-1 test/feature-1@1.0.1\n");
    writeFileSync(join(f1, "src/one.js"), read(join(f1, "src/one.js")) + "// fix 2\n");
    sb.lc("test/feature-1", "test/feature-1: fix 2");
    has(ok(sb.dev("release", "test/feature-1")), "git push --atomic origin test/feature-1 test/feature-1@1.0.2\n");

    // Tags pushed to origin count, also when they are missing locally.
    sb.git("push", "--quiet", "origin", "test/feature-1@1.0.2");
    sb.git("tag", "-d", "test/feature-1@1.0.2");
    writeFileSync(join(f1, "src/one.js"), read(join(f1, "src/one.js")) + "// fix 3\n");
    sb.lc("test/feature-1", "test/feature-1: fix 3");
    has(ok(sb.dev("release", "test/feature-1")), "test/feature-1@1.0.3\n");
  });

  test("c39: dev:release wants base changes released first, and every feature merged up", () => {
    const b = sb.worktree("test/base");
    writeFileSync(join(b, "README.md"), read(join(b, "README.md")) + "Release 1.1.\n");
    sb.lc("test/base", "test: release 1.1");
    ok(sb.dev("update", "test/feature-1"));
    fails(sb.dev("release", "test/feature-1"), "holds changes of test/base that are not released yet");
    fails(sb.dev("release", "test"), "not merged up to test/base; run npm run dev:update for each");

    ok(sb.dev("update", "test/feature-2"));
    has(ok(sb.dev("release", "test")), "test/base@1.1.0 test/feature-1@1.1.0 test/feature-2@1.1.0\n");
    fails(sb.dev("release", "test/feature-1"), "test/feature-1 has no changes since test/feature-1@1.1.0");
  });

  test("c40: legacy layers", () => {
    const f2 = sb.worktree("test/feature-2");
    writeFileSync(join(f2, "start.json"), `{ "legacy": "use test/feature-1" }\n`);
    sb.lc("test/feature-2", "test/feature-2: legacy");
    // Released on its own like any other feature.
    has(ok(sb.dev("release", "test/feature-2")), "origin test/feature-2 test/feature-2@1.1.1\n");

    // A base release leaves legacy features out.
    const b = sb.worktree("test/base");
    writeFileSync(join(b, "README.md"), read(join(b, "README.md")) + "Release 2.0.\n");
    sb.lc("test/base", "test: release 2.0");
    ok(sb.dev("update", "test/feature-1"));
    const r = ok(sb.dev("release", "test", "major"));
    has(r, "Skipping test/feature-2: legacy");
    has(r, "git push --atomic origin test/base test/feature-1 test/base@2.0.0 test/feature-1@2.0.0\n");

    // No new features on a legacy base.
    writeFileSync(join(b, "start.json"), `{ "legacy": true }\n`);
    sb.lc("test/base", "test: legacy");
    fails(sb.dev("new", "test/feature-3"), "test/base is legacy; no new features are added to it");
    sb.git("remote", "remove", "origin");
  });

  test("c45: dev:clear removes clean worktrees, and branches only when origin has them in full", () => {
    fails(sb.dev("clear", "a/b/c"), `invalid name "a/b/c"`);
    // Without origin every branch is the only copy: only its worktree would go.
    let r = ok(sb.dev("clear", "test", "--dry-run"));
    has(r, "🧹 Clear test · dry run");
    has(r, 'test/feature-1  worktree  branch kept: no remote "origin"; this is the only copy');
    assert.ok(!r.out.includes("branch, worktree"), r.out);

    addOrigin("clean.git");
    sb.git("push", "--quiet", "origin", "test/base", "test/feature-1", "test/feature-2");
    const f2 = sb.worktree("test/feature-2");
    writeFileSync(join(f2, "later.txt"), "not pushed\n");
    sb.lc("test/feature-2", "test/feature-2: not pushed");
    writeFileSync(join(sb.worktree("test/base"), "draft.txt"), "uncommitted\n");

    // Dry run: lists, removes nothing.
    r = ok(sb.dev("clear", "test", "--dry-run"));
    has(r, "Would remove (2)");
    has(r, "test/feature-1  branch, worktree  in sync with origin");
    has(r, "test/feature-2  worktree          branch kept: 1 commit not on origin; push first");
    has(r, "Kept (1)");
    has(r, "test/base  uncommitted changes in its worktree");
    has(r, "👉 Nothing was removed. To remove them, run:\n   npm run dev:clear test\n");
    assert.ok(!r.out.includes("test-mixin"), r.out);
    assert.ok(existsSync(sb.worktree("test/feature-1")) && existsSync(f2));
    has(ok(sb.dev("clear", "--dry-run")), "worktree          branch kept: not on origin; this is the only copy");

    // Without --dry-run: test/feature-1 goes, test/feature-2 loses only its worktree, test/base stays.
    const tips = ["test/feature-1", "test/feature-2"].map((branch) => sb.git("rev-parse", branch));
    r = ok(sb.dev("clear", "test"));
    has(r, "Removed (2)");
    has(r, "👉 To bring a layer back, run:\n   npm run dev:open <base>[/<feature>]\n");
    assert.ok(!existsSync(sb.worktree("test/feature-1")) && !existsSync(f2));
    assert.equal(sb.git("branch", "--list", "test/feature-1"), "");
    assert.equal(
      sb.git("branch", "--list", "test/feature-2", "test/base", "--format=%(refname:short)"),
      "test/base\ntest/feature-2",
    );
    assert.ok(existsSync(join(sb.worktree("test/base"), "draft.txt")));

    // dev:open brings both back: test/feature-1 from origin, test/feature-2 from the local branch.
    has(ok(sb.dev("open", "test/feature-1")), "pulled from origin into .worktrees/test/feature-1");
    has(ok(sb.dev("open", "test/feature-2")), "added in .worktrees/test/feature-2");
    assert.deepEqual(
      ["test/feature-1", "test/feature-2"].map((branch) => sb.git("rev-parse", branch)),
      tips,
    );

    rmSync(join(sb.worktree("test/base"), "draft.txt"));
    sb.git("remote", "remove", "origin");

    // .test and dist go only with a full clear, without a name.
    const testDir = join(sb.repo, ".test");
    const distDir = join(sb.repo, "dist");
    mkdirSync(join(testDir, "run"), { recursive: true });
    mkdirSync(distDir, { recursive: true });
    const named = ok(sb.dev("clear", "test", "--dry-run")).out;
    assert.ok(!named.includes(".test") && !named.includes("dist"));
    r = ok(sb.dev("clear", "--dry-run"));
    assert.match(r.out, /\.test +folder +test runs/);
    assert.match(r.out, /dist +folder +the build/);
    assert.ok(existsSync(testDir) && existsSync(distDir));
    r = ok(sb.dev("clear"));
    has(r, "Removed (7)");
    assert.match(r.out, /\.test +folder +test runs and dev:create projects/);
    assert.ok(!existsSync(testDir) && !existsSync(distDir));
  });

  test("c93: dev:remove takes out a layer dev:new made: worktree, branch and compose files", () => {
    ok(sb.dev("new", "rmv"));
    ok(sb.dev("new", "rmv/a"));
    ok(sb.dev("new", "rmv/b", "--on", "a"));
    fails(sb.dev("remove"), "usage: npm run dev:remove");
    fails(sb.dev("remove", "rmv/a/b"), `invalid name "rmv/a/b"`);
    fails(sb.dev("remove", "rmv/nosuch"), "no local branch rmv/nosuch");
    // A layer that stays needs it: nothing goes.
    fails(sb.dev("remove", "rmv/a"), "rmv/b is stacked on rmv/a; remove it first");
    assert.ok(existsSync(sb.worktree("rmv/a")));

    // Dry run: lists, removes nothing.
    const sha = sb.git("rev-parse", "--short", "rmv/b");
    let r = ok(sb.dev("remove", "rmv/b", "--dry-run"));
    has(r, "🗑️  Remove rmv/b · dry run\n");
    has(r, "Would remove (2)");
    has(r, 'rmv/b                       branch, worktree  no remote "origin"; the only copy');
    has(r, "📄 compose/rmv/compose.b.yaml  file              not committed");
    has(r, "👉 Nothing was removed. To remove them, run:\n   npm run dev:remove rmv/b\n");
    assert.ok(existsSync(sb.worktree("rmv/b")) && existsSync(join(sb.repo, "compose/rmv/compose.b.yaml")));

    // Uncommitted changes stop it, unless --force.
    writeFileSync(join(sb.worktree("rmv/b"), "draft.txt"), "uncommitted\n");
    fails(sb.dev("remove", "rmv/b"), "rmv/b has uncommitted changes in its worktree");
    r = ok(sb.dev("remove", "rmv/b", "--force"));
    has(r, "Removed (2)");
    has(r, `👉 To get it back, run:\n   git branch rmv/b ${sha}\n`);
    assert.ok(!existsSync(sb.worktree("rmv/b")) && !existsSync(join(sb.repo, "compose/rmv/compose.b.yaml")));
    assert.equal(sb.git("branch", "--list", "rmv/b"), "");

    // A whole base, pushed, with its compose files committed on main: origin is left alone, the removal staged.
    sb.snap(sb.repo, "compose for rmv");
    addOrigin("remove.git");
    sb.git("push", "--quiet", "origin", "rmv/base", "rmv/a");
    r = ok(sb.dev("remove", "rmv"));
    has(r, "Removed (5)");
    assert.match(r.out, /🏠 rmv\/base +branch, worktree +still on origin\n/);
    assert.match(r.out, /📄 compose\/rmv\/compose\.base\.yaml +file +committed; the removal is staged\n/);
    has(
      r,
      "Still on origin, so Users still get them. To delete them there, run:\n   git push origin --delete rmv/base rmv/a\n",
    );
    has(r, "↩️  Or get them back:\n      git branch rmv/base ");
    assert.equal(sb.git("branch", "--list", "rmv/*"), "");
    assert.ok(!existsSync(join(sb.repo, ".worktrees/rmv")) && !existsSync(join(sb.repo, "compose/rmv")));
    has(sb.git("diff", "--cached", "--name-only"), "compose/rmv/compose.base.yaml");
    assert.ok(sb.git("ls-remote", "origin").includes("refs/heads/rmv/base"));
    fails(
      sb.dev("remove", "rmv"),
      "rmv is not here, only on origin; to delete it there, run:\n   git push origin --delete rmv/base",
    );
    sb.snap(sb.repo, "remove rmv");
    sb.git("remote", "remove", "origin");
  });

  test("c58: dev:release of a base stops when a feature is only on origin", () => {
    ok(sb.dev("new", "rel"));
    writeFileSync(join(sb.worktree("rel/base"), "app.js"), "base\n");
    sb.lc("rel/base", "rel: content");
    for (const feature of ["rel/a", "rel/old"]) {
      ok(sb.dev("new", feature));
      writeFileSync(join(sb.worktree(feature), "feature.js"), `${feature}\n`);
    }
    writeFileSync(join(sb.worktree("rel/old"), "start.json"), `{ "legacy": true }\n`);
    sb.lc("rel/a", "rel/a: content");
    sb.lc("rel/old", "rel/old: content");

    addOrigin("only.git");
    sb.git("push", "--quiet", "origin", "rel/base", "rel/a", "rel/old");
    // As dev:clear leaves them: on origin, not here.
    has(ok(sb.dev("clear", "rel/a")), "rel/a  branch, worktree  in sync with origin");
    has(ok(sb.dev("clear", "rel/old")), "rel/old  branch, worktree  in sync with origin");

    const r = fails(sb.dev("release", "rel"), "on origin but not here, so they would be left out of the release");
    has(r, "\n     rel/a");
    assert.ok(!r.out.includes("rel/old"), r.out); // legacy: left out of a base release anyway
    assert.equal(sb.git("tag", "--list", "rel/*"), "");

    ok(sb.dev("open", "rel/a"));
    has(ok(sb.dev("release", "rel")), "git push --atomic origin rel/base rel/a rel/base@1.0.0 rel/a@1.0.0\n");
    sb.git("remote", "remove", "origin");
  });

  test("c60: dev:cascade updates every feature of a base that is not legacy", () => {
    ok(sb.dev("new", "cas"));
    const base = sb.worktree("cas/base");
    writeFileSync(join(base, "app.js"), "one\n");
    sb.lc("cas/base", "cas: content");
    for (const feature of ["a", "b", "c", "old"]) {
      ok(sb.dev("new", `cas/${feature}`));
      writeFileSync(join(sb.worktree(`cas/${feature}`), `${feature}.js`), `${feature}\n`);
    }
    writeFileSync(join(sb.worktree("cas/b"), "app.js"), "one, b\n");
    writeFileSync(join(sb.worktree("cas/old"), "start.json"), `{ "legacy": true }\n`);
    for (const feature of ["a", "b", "c", "old"]) sb.lc(`cas/${feature}`, `cas/${feature}: content`);
    writeFileSync(join(base, "app.js"), "two\n");
    sb.lc("cas/base", "cas: two");
    writeFileSync(join(sb.worktree("cas/c"), "draft.txt"), "uncommitted\n");

    fails(sb.dev("cascade"), "usage: npm run dev:cascade <base> [--no-commit]");
    fails(sb.dev("cascade", "cas/a"), `"cas/a" is not a base`);
    fails(sb.dev("cascade", "nosuch"), "base nosuch/base not found");

    // One feature that cannot be updated does not stop the others; conflicts are left, as with dev:update.
    let r = fails(sb.dev("cascade", "cas"), "Cascade cas/base · 4 features");
    has(r, "✅ cas/a    updated (");
    has(r, "❌ cas/b    1 conflict\n");
    has(r, "⚠️  cas/c    worktree .worktrees/cas/c has uncommitted changes\n");
    has(r, "➖ cas/old  legacy, skipped");
    has(
      r,
      "Not updated (1)\n\n   cas/c  worktree .worktrees/cas/c has uncommitted changes: commit or stash them first",
    );
    has(r, "❌ Conflicts (1)\n\n   cas/b\n      app.js\n");
    has(r, "👉 Fix the 1 feature not updated and the 1 conflict, then run again:\n   npm run dev:cascade cas\n");
    assert.ok(!r.out.includes("Done ("), r.out); // what went through is in the rows above only
    const cascaded = (feature: string) => merged("cas/base", `cas/${feature}`);
    assert.deepEqual(["a", "b", "c", "old"].map(cascaded), [true, false, false, false]);

    rmSync(join(sb.worktree("cas/c"), "draft.txt"));
    const b = sb.worktree("cas/b");
    sb.gitIn(b, "checkout", "--ours", "app.js");
    sb.gitIn(b, "add", "app.js");
    sb.gitIn(b, "commit", "--quiet", "--no-edit");
    r = ok(sb.dev("cascade", "cas"));
    has(r, "✅ cas/a    already up to date\n");
    has(r, "✅ cas/b    already up to date\n");
    has(r, "✅ cas/c    updated (");
    has(r, "👉 All up to date. Check, then push:\n   npm run dev:check cas\n");
    assert.deepEqual(["a", "b", "c", "old"].map(cascaded), [true, true, true, false]);

    // --no-commit, also as npm passes it on when it is given without --: as npm_config_commit_hooks="".
    writeFileSync(join(base, "app.js"), "three\n");
    sb.lc("cas/base", "cas: three");
    const viaNpm = sb.devEnv({ npm_config_commit_hooks: "" }, "update", "cas/a");
    has(ok(viaNpm), "⏸️  staged   not committed");
    sb.gitIn(sb.worktree("cas/a"), "merge", "--abort");
    r = ok(sb.dev("cascade", "cas", "--no-commit"));
    has(r, "⏸️  cas/a    updated, staged but not committed\n");
    has(r, "❌ cas/b    1 conflict\n");
    has(r, "Staged, not committed (2)\n\n   cas/a\n");
    assert.deepEqual(["a", "b", "c"].map(cascaded), [false, false, false]);
  });

  test("c64: dev:check finds broken rules, and the pairs of features that conflict", () => {
    fails(sb.dev("check"), "usage: npm run dev:check <base>");
    fails(sb.dev("check", "nosuch"), "branch nosuch/base not found");

    ok(sb.dev("new", "chk"));
    const base = sb.worktree("chk/base");
    writeFileSync(join(base, "start.json"), `{ "files": { ".gitignore": { "strategy": "union" } } }\n`);
    writeFileSync(join(base, ".gitignore"), "node_modules\n");
    writeFileSync(join(base, "app.js"), "one\n");
    sb.lc("chk/base", "chk: content");
    ok(sb.dev("new", "chk/behind"));
    writeFileSync(join(sb.worktree("chk/behind"), "behind.js"), "behind\n");
    sb.lc("chk/behind", "chk/behind: content");
    writeFileSync(join(base, "later.js"), "later\n");
    sb.lc("chk/base", "chk: later");
    // a and b change the same line of app.js; all three add a line to .gitignore, which is merged as a union.
    for (const feature of ["a", "b", "c", "bad"]) {
      ok(sb.dev("new", `chk/${feature}`));
      const dir = sb.worktree(`chk/${feature}`);
      if (feature === "a" || feature === "b") writeFileSync(join(dir, "app.js"), `one, ${feature}\n`);
      if (feature === "bad") writeFileSync(join(dir, "degit.json"), "[]\n");
      else writeFileSync(join(dir, ".gitignore"), `node_modules\n${feature}-dist\n`);
      sb.lc(`chk/${feature}`, `chk/${feature}: content`);
    }

    const r = fails(sb.dev("check", "chk"), "🔍 Check chk · 4 features alone, 6 pairs\n   projects in .test/check/chk");
    has(r, "Rules broken (2)");
    assert.match(r.out, /chk\/bad +degit\.json at the root/);
    assert.match(r.out, /chk\/behind +not merged up to chk\/base\n +npm run dev:update chk\/behind\n/);
    has(r, "Conflicts (1)");
    assert.match(r.out, /a\+b +chk\/b conflicts\n +app\.js\n +vscode:\/\/file\S*\/\.test\/check\/chk\/a\+b\?/);
    assert.equal(count(r.out, " conflicts\n"), 1, r.out);
    has(r, "👉 Fix them, commit, then run again:\n   npm run dev:check chk\n");
    assert.equal(read(join(sb.repo, ".test/check/chk/a+c/.gitignore")), "node_modules\na-dist\nc-dist\n");

    // Only conflicts: nothing to fix, so no 👉 line.
    ok(sb.dev("remove", "chk/bad", "--force"));
    ok(sb.dev("update", "chk/behind"));
    const c = ok(sb.dev("check", "chk"));
    has(c, "⚠️  Conflicts (1)");
    has(c, "ℹ️  No rule broken; Users who add the features of a run above get files to fix by hand");
    assert.ok(!c.out.includes("👉"), c.out);

    // A mixin: its features are added to an empty project, each one also twice.
    const m = ok(sb.dev("check", "test-mixin"));
    has(m, "🔍 Check test-mixin (mixin) · 1 feature alone, 1 pair");
    has(m, "✅ No rule broken; every feature and pair is added without conflicts");
    assert.equal(count(read(join(sb.repo, ".test/check/test-mixin/node+node/compose.yaml")), "  node:"), 2);
  });

  test("c67: stacked features: dev:new --on, and update, cascade, check and release follow the parent", () => {
    buildStacked(sb);
    const json = (branch: string) => JSON.parse(sb.git("show", `${branch}:start.json`));

    // dev:new --on: from the parent, with one commit that names it.
    // The rest is the basic start.json dev:new gave the base.
    const basic = json("stk/base");
    assert.deepEqual(json("stk/motion"), { ...basic, parent: "css" });
    assert.deepEqual(json("stk/deep"), { ...basic, parent: "motion" });
    sb.assertClean(sb.worktree("stk/motion"));
    assert.equal(sb.git("log", "--format=%s", "stk/css..stk/motion").split("\n").at(-1), "stk/motion: on stk/css");
    assert.equal(sb.git("diff", "--name-only", "stk/css...stk/motion"), "css.js\nstart.json");
    fails(sb.dev("new", "stk", "--on", "css"), "--on is only for a feature");
    fails(sb.dev("new", "stk/x", "--on", "base"), "--on base: name another feature of stk");
    fails(sb.dev("new", "stk/x", "--on", "nosuch"), "stk/nosuch not found");
    fails(sb.dev("new", "test-mixin/x", "--on", "node"), "test-mixin is a mixin; --on is only for features of a base");
    // As npm passes --on along when it is given without --.
    const viaNpm = sb.devEnv({ npm_config_on: "css" }, "new", "stk/npm");
    has(ok(viaNpm), "🆕 New stk/npm · on stk/css\n");
    sb.git("worktree", "remove", sb.worktree("stk/npm"));
    sb.git("branch", "-D", "stk/npm");

    // dev:update merges the parent, not the base: nothing to do while the parent is behind the base.
    writeFileSync(join(sb.worktree("stk/base"), "app.js"), "two\n");
    sb.lc("stk/base", "stk: two");
    has(ok(sb.dev("update", "stk/motion")), "Update stk/motion · from stk/css\n\n   ✅ already up to date");
    assert.equal(merged("stk/base", "stk/motion"), false);

    // dev:cascade: a feature whose parent is not updated is not updated either.
    writeFileSync(join(sb.worktree("stk/css"), "draft.txt"), "uncommitted\n");
    let r = fails(sb.dev("cascade", "stk"), "Cascade stk/base");
    has(r, "⚠️  stk/css     worktree .worktrees/stk/css has uncommitted changes\n");
    has(r, "⏸️  stk/motion  waits for stk/css\n");
    has(r, "⏸️  stk/deep    waits for stk/motion\n");
    has(r, "✅ stk/other   updated (");
    has(r, "stk/motion  waits for stk/css, which is not updated: update that first");
    rmSync(join(sb.worktree("stk/css"), "draft.txt"));

    // Parents first, each child from its parent.
    r = ok(sb.dev("cascade", "stk"));
    const at = (branch: string) => r.out.indexOf(` ${branch}  `);
    assert.ok(at("stk/css") !== -1 && at("stk/css") < at("stk/motion") && at("stk/motion") < at("stk/deep"), r.out);
    has(r, "✅ stk/motion  updated (");
    has(r, "✅ stk/deep    updated (");
    assert.deepEqual(
      ["css", "motion", "deep", "other"].map((feature) => merged("stk/base", `stk/${feature}`)),
      [true, true, true, true],
    );
    assert.deepEqual(json("stk/deep"), { ...basic, parent: "motion" });

    // dev:check: a feature is not paired with the ones it is built on; alone, it brings them.
    r = ok(sb.dev("check", "stk"));
    has(r, "Check stk · 4 features alone, 3 pairs");
    assert.equal(read(join(sb.repo, ".test/check/stk/deep/css.js")), "css\nmotion\n");
    assert.ok(!existsSync(join(sb.repo, ".test/check/stk/css+motion")));
    // Behind its parent.
    writeFileSync(join(sb.worktree("stk/css"), "css2.js"), "css2\n");
    sb.lc("stk/css", "stk/css: more");
    r = fails(
      sb.dev("check", "stk"),
      /stk\/motion +not merged up to its parent stk\/css\n +npm run dev:update stk\/motion/,
    );
    assert.match(r.out, /stk\/deep +its parent stk\/motion is legacy or breaks a rule/);
    has(r, "Check stk · 2 features alone, 1 pair");
    ok(sb.dev("cascade", "stk"));

    // dev:release: no releases for stacked features yet.
    fails(sb.dev("release", "stk/motion"), "stk/motion is built on stk/css; such features have no releases yet");
    r = ok(sb.dev("release", "stk"));
    has(r, "Skipping stk/motion: built on stk/css");
    has(r, "Skipping stk/deep: built on stk/motion");
    assert.equal(sb.git("tag", "--list", "stk/*"), "stk/base@1.0.0\nstk/css@1.0.0\nstk/other@1.0.0");
  });
  test("c70: dev:continue goes on with a dev:create project that stopped with conflicts", () => {
    ok(sb.dev("new", "cnt"));
    writeFileSync(join(sb.worktree("cnt/base"), "app.js"), "one\n");
    sb.lc("cnt/base", "cnt: content");
    // a and b change the same line; c adds a file.
    for (const feature of ["a", "b", "c"]) {
      ok(sb.dev("new", `cnt/${feature}`));
      const dir = sb.worktree(`cnt/${feature}`);
      if (feature === "c") writeFileSync(join(dir, "c.js"), "c\n");
      else writeFileSync(join(dir, "app.js"), `one, ${feature}\n`);
      sb.lc(`cnt/${feature}`, `cnt/${feature}: content`);
    }

    const r = fails(sb.dev("create", "cnt", "--with", "a,b,c"), "app.js");
    const name = /then run, to add the rest \(cnt\/c\):\n +npm run dev:continue (\.test\/[\d_-]+)\n/.exec(r.out)?.[1];
    assert.ok(name, r.out);
    // The other ways on, as rows under it: the project is left to fix, with a link to open it.
    has(r, `   📂 Open in VS Code:\n      vscode://file${join(sb.repo, name)}?windowId=_blank\n`);
    has(r, `   ↩️  Or take it out, and the rest:\n      npm run dev:continue ${name} -- --abort\n`);
    const dir = join(sb.repo, name);
    assert.equal(existsSync(join(dir, "c.js")), false);

    // Not fixed yet: continue says what is left.
    fails(sb.dev("continue"), "app.js");
    writeFileSync(join(dir, "app.js"), "one, a, b\n");
    // Without a folder: the newest one waiting, as the link at the end shows.
    has(ok(sb.dev("continue")), `   📂 Open in VS Code:\n      vscode://file${join(sb.repo, name)}?windowId=_blank\n`);
    assert.equal(read(join(dir, "c.js")), "c\n");

    has(ok(sb.dev("continue", name)), "Nothing to continue");
    has(ok(sb.dev("continue", name.replace(".test/", ""))), "Nothing to continue");
    fails(sb.dev("continue"), "no project in .test is waiting to continue");
    fails(sb.dev("continue", "nosuch"), "no project with a start.json at nosuch");

    // A feature only on origin (e.g. after dev:clear) is pulled first, as a local branch tracking it.
    addOrigin("create.git");
    sb.git("push", "--quiet", "origin", "cnt/base", "cnt/c");
    sb.git("worktree", "remove", sb.worktree("cnt/c"));
    sb.git("branch", "-D", "cnt/c");
    const pulled = ok(sb.dev("create", "cnt", "--with", "c"));
    has(pulled, "⬇️  Pulled from origin: cnt/c\n");
    has(pulled, "✅ Done · 2 layers\n");
    assert.equal(sb.git("rev-parse", "--abbrev-ref", "cnt/c@{upstream}"), "origin/cnt/c");
    sb.git("remote", "remove", "origin");
  });
});

describe("combinations", () => {
  test("c77: dev:new joins two features; update, cascade, check and release know combinations", () => {
    buildCombinations(sb);
    const json = (branch: string) => JSON.parse(sb.git("show", `${branch}:start.json`));
    assert.ok(merged("cmb/a", "cmb/a+b") && merged("cmb/b", "cmb/a+b"));
    // The merge of b conflicted in list.js, so the Dev's commit finished it.
    assert.equal(sb.git("log", "-1", "--format=%p", "cmb/a+b").split(" ").length, 2);
    assert.equal(sb.git("diff", "--name-only", "cmb/a", "cmb/a+b"), "b.js\nglue.js\nlist.js");
    // Its compose file: the service is a_b, as compose names cannot hold a "+".
    const compose = read(join(sb.repo, "compose/cmb/compose.a+b.yaml"));
    has(compose, "\n  a_b:\n");
    has(compose, "source: ../../.worktrees/cmb/a+b\n");
    // The basic start.json dev:new gave the base, as neither feature changed it.
    assert.deepEqual(json("cmb/a+b"), json("cmb/base"));

    // Names: in alphabetical order, of features that exist, not --on.
    let r = fails(sb.dev("new", "cmb/b+a"), "alphabetical order: a+b");
    fails(sb.dev("new", "cmb/a+a"), `two different features joined by "+"`);
    fails(sb.dev("new", "cmb/a+x"), "cmb/x not found");
    fails(sb.dev("new", "cmb/a+c", "--on", "a"), "--on is not for a combination");
    r = ok(sb.dev("new", "cmb/b+c"));
    assert.match(r.out, /✅ cmb\/c +merged +no conflicts\n/);
    has(r, "🆕 New cmb/b+c · joins cmb/b and cmb/c\n");
    assert.match(r.out, made("cmb/b+c"));
    has(r, "👉 Add the code for the two together, then commit. Ctrl+click to open it in VS Code:\n");
    sb.git("worktree", "remove", sb.worktree("cmb/b+c"));
    sb.git("branch", "-D", "cmb/b+c");
    rmSync(join(sb.repo, "compose/cmb/compose.b+c.yaml"));

    // dev:update merges both features, one after the other.
    writeFileSync(join(sb.worktree("cmb/b"), "b2.js"), "b2\n");
    sb.lc("cmb/b", "cmb/b: more");
    has(ok(sb.dev("update", "cmb/a+b")), "cmb/a+b: update from cmb/b");
    has(ok(sb.dev("update", "cmb/a+b")), "Update cmb/a+b · from cmb/a and cmb/b\n\n   ✅ already up to date");

    // dev:cascade: the combination last, once both its features are updated.
    writeFileSync(join(sb.worktree("cmb/base"), "base2.js"), "base2\n");
    sb.lc("cmb/base", "cmb: more");
    writeFileSync(join(sb.worktree("cmb/a"), "draft.txt"), "uncommitted\n");
    r = fails(sb.dev("cascade", "cmb"), "Cascade cmb/base");
    has(r, "cmb/a+b  waits for cmb/a, which is not updated: update that first");
    rmSync(join(sb.worktree("cmb/a"), "draft.txt"));
    r = ok(sb.dev("cascade", "cmb"));
    const at = (branch: string) => r.out.indexOf(` ${branch}  `);
    assert.ok(at("cmb/c") !== -1 && at("cmb/c") < at("cmb/a+b"), r.out);
    assert.match(r.out, /✅ cmb\/a\+b +updated \(\w+, \w+\)/);
    assert.ok(merged("cmb/base", "cmb/a+b") && merged("cmb/a", "cmb/a+b") && merged("cmb/b", "cmb/a+b"));

    // dev:check: the pair a,b gets the combination, so it does not conflict.
    r = ok(sb.dev("check", "cmb"));
    has(r, "Check cmb · 3 features alone, 3 pairs, 1 combination with their pair");
    assert.equal(read(join(sb.repo, ".test/check/cmb/a+b/glue.js")), "a and b\n");
    writeFileSync(join(sb.worktree("cmb/a"), "a2.js"), "a2\n");
    sb.lc("cmb/a", "cmb/a: more");
    r = fails(sb.dev("check", "cmb"), /cmb\/a\+b +not merged up to cmb\/a\n +npm run dev:update cmb\/a\+b/);
    // Behind a feature it joins, a combination takes that feature's later changes out of Users' projects.
    assert.equal(existsSync(join(sb.repo, ".test/check/cmb/a+b/a2.js")), false);
    ok(sb.dev("update", "cmb/a+b"));

    // dev:release: no releases for combinations yet.
    fails(sb.dev("release", "cmb/a+b"), "cmb/a+b is a combination; such layers have no releases yet");
    r = ok(sb.dev("release", "cmb"));
    has(r, "Skipping cmb/a+b: a combination");
    assert.equal(sb.git("tag", "--list", "cmb/*"), "cmb/a@1.0.0\ncmb/b@1.0.0\ncmb/base@1.0.0\ncmb/c@1.0.0");
  });
});

describe("dev:update with the start.json strategies", () => {
  test("c78: json and union files merge as the User CLI merges them; a real clash still conflicts", () => {
    const pkg = (deps: Record<string, string>) =>
      JSON.stringify({ name: "app", version: "0.0.0", dependencies: deps }, null, 2) + "\n";
    ok(sb.dev("new", "jsn"));
    const base = sb.worktree("jsn/base");
    writeFileSync(
      join(base, "start.json"),
      JSON.stringify({ files: { "package.json": { strategy: "json" }, ".gitignore": { strategy: "union" } } }) + "\n",
    );
    writeFileSync(join(base, "package.json"), pkg({ "base-lib": "^1.0.0" }));
    writeFileSync(join(base, ".gitignore"), "node_modules\n");
    writeFileSync(join(base, "app.js"), "one\n");
    sb.lc("jsn/base", "jsn: content");
    // a adds a dependency next to base-lib, a .gitignore line and an app.js change; b bumps base-lib itself.
    ok(sb.dev("new", "jsn/a"));
    writeFileSync(join(sb.worktree("jsn/a"), "package.json"), pkg({ "a-lib": "^1.0.0", "base-lib": "^1.0.0" }));
    writeFileSync(join(sb.worktree("jsn/a"), ".gitignore"), "node_modules\na-dist\n");
    writeFileSync(join(sb.worktree("jsn/a"), "app.js"), "one, a\n");
    sb.lc("jsn/a", "jsn/a: content");
    ok(sb.dev("new", "jsn/b"));
    writeFileSync(join(sb.worktree("jsn/b"), "package.json"), pkg({ "base-lib": "^1.5.0" }));
    sb.lc("jsn/b", "jsn/b: content");

    // The base bumps base-lib and adds a .gitignore line: as text, both conflict with a.
    writeFileSync(join(base, "package.json"), pkg({ "base-lib": "^2.0.0" }));
    writeFileSync(join(base, ".gitignore"), "node_modules\n.env\n");
    sb.lc("jsn/base", "jsn: bump base-lib");
    assert.notEqual(run("git", ["merge-tree", "--write-tree", "jsn/a", "jsn/base"], sb.repo).status, 0);

    let r = ok(sb.dev("update", "jsn/a"));
    has(r, "✅ dry run  no conflicts");
    has(r, "jsn/a: update from jsn/base");
    const a = sb.worktree("jsn/a");
    assert.deepEqual(JSON.parse(read(join(a, "package.json"))).dependencies, {
      "a-lib": "^1.0.0",
      "base-lib": "^2.0.0",
    });
    assert.equal(read(join(a, ".gitignore")), "node_modules\na-dist\n.env\n");
    assert.equal(read(join(a, "app.js")), "one, a\n");
    sb.assertClean(a);

    // b changed the same value as the base: a real conflict, left with markers as git leaves them.
    r = ok(sb.dev("update", "jsn/b"));
    has(r, "⚠️  dry run  1 file will conflict");
    has(r, "❌ Conflicts (1)\n\n   package.json");
    const text = read(join(sb.worktree("jsn/b"), "package.json"));
    has(text, "<<<<<<< HEAD");
    has(text, ">>>>>>> jsn/base");
    sb.gitIn(sb.worktree("jsn/b"), "merge", "--abort");

    // Without the strategies, the same merge conflicts as text: start.json is what makes the difference.
    sb.gitIn(sb.worktree("jsn/a"), "reset", "--hard", "HEAD^");
    writeFileSync(join(base, "start.json"), "{}\n");
    sb.lc("jsn/base", "jsn: no strategies");
    writeFileSync(join(a, "start.json"), "{}\n");
    sb.lc("jsn/a", "jsn/a: no strategies");
    r = ok(sb.dev("update", "jsn/a"));
    has(r, "⚠️  dry run  2 files will conflict");
    has(r, "❌ Conflicts (2)\n\n   .gitignore\n   package.json");
    sb.gitIn(a, "merge", "--abort");

    // Nothing is left in the repo's config or attributes.
    assert.equal(run("git", ["config", "--get-regexp", "^merge\\.|attributesfile"], sb.repo).stdout, "");
    assert.ok(!existsSync(join(sb.repo, ".git/info/attributes")));
  });

  test("c79: a combination merges json files when its features had the base's clash fixed by hand", () => {
    const pkg = (deps: Record<string, string>) =>
      JSON.stringify({ name: "app", version: "0.0.0", dependencies: deps }, null, 2) + "\n";
    ok(sb.dev("new", "jsx"));
    const base = sb.worktree("jsx/base");
    writeFileSync(join(base, "start.json"), JSON.stringify({ files: { "package.json": { strategy: "json" } } }) + "\n");
    writeFileSync(join(base, "package.json"), pkg({ "base-lib": "^1.0.0" }));
    sb.lc("jsx/base", "jsx: content");
    // a adds a dependency; b adds one and bumps base-lib itself.
    ok(sb.dev("new", "jsx/a"));
    writeFileSync(join(sb.worktree("jsx/a"), "package.json"), pkg({ "a-lib": "^1.0.0", "base-lib": "^1.0.0" }));
    sb.lc("jsx/a", "jsx/a: content");
    ok(sb.dev("new", "jsx/b"));
    writeFileSync(join(sb.worktree("jsx/b"), "package.json"), pkg({ "b-lib": "^1.0.0", "base-lib": "^1.5.0" }));
    sb.lc("jsx/b", "jsx/b: content");
    ok(sb.dev("new", "jsx/a+b"));
    writeFileSync(
      join(sb.worktree("jsx/a+b"), "package.json"),
      pkg({ "a-lib": "^1.0.0", "base-lib": "^1.5.0", "b-lib": "^1.0.0" }),
    );
    sb.lc("jsx/a+b", "jsx/a+b: merge jsx/b");

    // The base bumps base-lib too: b conflicts and is fixed by hand, a merges by itself.
    writeFileSync(join(base, "package.json"), pkg({ "base-lib": "^2.0.0" }));
    sb.lc("jsx/base", "jsx: bump base-lib");
    has(ok(sb.dev("update", "jsx/b")), "❌ merged   with 1 conflict");
    writeFileSync(join(sb.worktree("jsx/b"), "package.json"), pkg({ "b-lib": "^1.0.0", "base-lib": "^2.0.0" }));
    sb.lc("jsx/b", "jsx/b: update from jsx/base");
    ok(sb.dev("update", "jsx/a"));

    // a+b gets the base through a, with b's clash fixed by hand there too.
    has(ok(sb.dev("update", "jsx/a+b")), "❌ merged jsx/a   with 1 conflict");
    writeFileSync(
      join(sb.worktree("jsx/a+b"), "package.json"),
      pkg({ "a-lib": "^1.0.0", "base-lib": "^2.0.0", "b-lib": "^1.0.0" }),
    );
    sb.lc("jsx/a+b", "jsx/a+b: update from jsx/a");
    // Now b and a+b have two merge bases (the base, and b before its update), whose own merge is b's clash again.
    // The json driver must still get an ancestor it can read.
    const r = ok(sb.dev("update", "jsx/a+b"));
    has(r, "✅ dry run jsx/b  no conflicts");
    has(r, "jsx/a+b: update from jsx/b");
    assert.equal(sb.git("merge-base", "--all", "jsx/a+b^", "jsx/b").split("\n").length, 2);
    assert.deepEqual(JSON.parse(read(join(sb.worktree("jsx/a+b"), "package.json"))).dependencies, {
      "a-lib": "^1.0.0",
      "base-lib": "^2.0.0",
      "b-lib": "^1.0.0",
    });
    sb.assertClean(sb.worktree("jsx/a+b"));
  });
});

describe("imports", () => {
  before(() => buildImports(sb));
  const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

  test("c86: dev:link makes the links and the import's paths, as ln -s does, and lists them", () => {
    const worker = sb.worktree("ib/worker");
    // buildImports() committed them, made by dev:link.
    assert.equal(readlinkSync(join(worker, "worker")), "../../imp/base/src");
    assert.equal(readlinkSync(join(worker, ".dev.vars.example")), "../../imp/base/.dev.vars.example");
    assert.equal(read(join(worker, "worker/lib.js")), `export default "lib";\n`);
    has(ok(sb.dev("link", "imp/base/src", "ib/worker/worker")), "👉 Nothing to change: the link is as committed.\n");
    sb.assertClean(worker);
    assert.deepEqual(JSON.parse(read(join(worker, "start.json"))).import.paths, {
      ".dev.vars.example": ".dev.vars.example",
      worker: "src",
    });
    // dev:link set the import of ib/other, which had none.
    assert.deepEqual(JSON.parse(read(join(sb.worktree("ib/other"), "start.json"))).import, {
      from: "imp/base",
      paths: { api: "src" },
    });

    // The list: every importing feature, a base's, or one; read from the branches.
    let r = ok(sb.dev("link", "ib"));
    has(r, "🔗 Links of ib\n");
    assert.match(r.out, /🔗 ib\/worker:worker +→ +imp\/base:src\n/);
    assert.match(r.out, /🔗 ib\/worker:\.dev\.vars\.example +→ +imp\/base:\.dev\.vars\.example\n/);
    assert.match(r.out, /🔗 ib\/other:api +→ +imp\/base:src\n/);
    assert.match(r.out, /🔗 ib\/sub:worker +→ +imp\/base:src\n/); // a stacked feature inherits them
    assert.ok(!ok(sb.dev("link", "ib/other")).out.includes("ib/worker"));
    has(ok(sb.dev("link")), "ib/other:api");
    has(ok(sb.dev("link", "imx")), "➖ No feature of imx imports a base");

    // An edit through a link is an edit in imp/base's worktree.
    writeFileSync(join(worker, "worker/lib.js"), `export default "changed";\n`);
    assert.equal(sb.gitIn(sb.worktree("imp/base"), "status", "--porcelain"), " M src/lib.js");
    sb.gitIn(sb.worktree("imp/base"), "checkout", "src/lib.js");

    // One more link, in a subfolder; as ln -s, a folder there takes it under its own name.
    mkdirSync(join(worker, "docs"));
    r = ok(sb.dev("link", "imp/base/README.md", "ib/worker/docs"));
    assert.match(r.out, /🔗 ib\/worker:docs\/README\.md +→ +imp\/base:README\.md +linked\n/);
    has(r, `"paths": { "docs/README.md": "README.md" } set`);
    has(r, "👉 Commit the link and start.json on ib/worker.\n");
    assert.equal(readlinkSync(join(worker, "docs/README.md")), "../../../imp/base/README.md");
    assert.equal(JSON.parse(read(join(worker, "start.json"))).import.paths["docs/README.md"], "README.md");
    rmSync(join(worker, "docs"), { recursive: true });
    sb.gitIn(worker, "checkout", "start.json");
    sb.assertClean(worker);

    fails(
      sb.dev("link", "imp/extra/src", "ib/worker"),
      "imp/extra: an import comes from a base; link imp/base/src instead",
    );
    fails(sb.dev("link", "test/base/x", "ib/worker"), "ib/worker imports imp/base already");
    fails(sb.dev("link", "ib/base/src", "ib/worker"), "ib/worker cannot import its own base");
    fails(sb.dev("link", "imp/base/README.md", "ib/worker/worker/README.md"), `"worker" and "worker/README.md"`);
    fails(
      sb.dev("link", "imp/base/package.json", "ib/worker/imp.package.json"),
      `"package.json" is both in "paths" and in "json"`,
    );
    fails(sb.dev("link", "imp/base/src", "ib/worker/.git/x"), `".git/x" cannot be imported`);
    fails(sb.dev("link", "imp/base/src", "ib/worker/imp.json"), "ib/worker holds imp.json already");
    fails(sb.dev("link", "imp/base/src", "ib/base/x"), "only a feature can import; ib/base is a base");
    fails(sb.dev("link", "imp/base", "ib/worker"), "imp/base: give the path to import");
    fails(sb.dev("link", "imp", "ib/worker"), `invalid "imp"`);
    fails(sb.dev("link", "a", "b", "c"), "usage: npm run dev:link");

    // A link that leads into imp/base another way: dev:open and the list say how to fix it, making it again does.
    rmSync(join(worker, "worker"));
    symlinkSync("../../imp/base/./src", join(worker, "worker"));
    r = ok(sb.dev("open", "ib/worker"));
    has(r, "ib/worker:worker  not linked as dev:link makes it");
    has(r, "👉 To fix it, run, then commit:\n   npm run dev:link imp/base/src ib/worker/worker\n");
    assert.match(
      ok(sb.dev("link", "imp/base/src", "ib/worker/worker")).out,
      /🔗 ib\/worker:worker +→ +imp\/base:src +linked\n/,
    );
    sb.assertClean(worker);

    // A path without its link, and a link without its path: dev:open says so, with the dev:link that fixes each.
    rmSync(join(worker, "worker"));
    symlinkSync("../../imp/base/README.md", join(worker, "README.md"));
    r = ok(sb.dev("open", "ib/worker"));
    has(r, `ib/worker:README.md  linked, but not in "paths"`);
    has(r, `ib/worker:worker     in "paths", but not linked`);
    has(
      r,
      "npm run dev:link imp/base/README.md ib/worker/README.md\n   npm run dev:link imp/base/src ib/worker/worker\n",
    );
    rmSync(join(worker, "README.md"));
    sb.gitIn(worker, "checkout", "worker");
    sb.assertClean(worker);
    // The list compares them as committed.
    sb.gitIn(worker, "rm", "--quiet", "worker");
    sb.gitIn(worker, "commit", "--quiet", "-m", "ib/worker: link removed");
    r = ok(sb.dev("link", "ib/worker"));
    has(r, "Links and paths differ (1)");
    assert.match(r.out, /ib\/worker:worker +in "paths", but not linked\n/);
    ok(sb.dev("link", "imp/base/src", "ib/worker/worker"));
    sb.lc("ib/worker", "ib/worker: link back");
    assert.ok(!ok(sb.dev("link", "ib/worker")).out.includes("differ"));
  });

  test("c87: a stacked feature inherits the links; dev:new adds the imported base's worktree; dev:clear", () => {
    sb.git("worktree", "remove", sb.worktree("imp/base"));
    const r = ok(sb.dev("new", "ib/sub2", "--on", "worker"));
    assert.match(r.out, /imp\/base +worktree +added in \.worktrees\/imp\/base\n/);
    const sub2 = sb.worktree("ib/sub2");
    assert.equal(read(join(sub2, "worker/lib.js")), `export default "lib";\n`);
    sb.assertClean(sub2);
    ok(sb.dev("clear", "ib/sub2"));
    assert.ok(!existsSync(sub2));
    assert.ok(existsSync(join(sb.worktree("imp/base"), "src/lib.js")));
  });

  test("c88: dev:check tries importers with the imported base's features, from both sides, and checks the rules", () => {
    let r = sb.dev("check", "ib");
    has(r, " import runs");
    assert.ok(existsSync(join(sb.repo, ".test/check/ib/ib.worker+imp.extra/worker/extra.js")));
    // Two features that import imp/base in other ways cannot go together.
    assert.match(r.out, /other\+worker +the User CLI failed:/);
    has(r, "ib/worker imports imp/base, which ib/other imports already, in another way");

    r = sb.dev("check", "imp");
    has(r, " import runs");
    assert.ok(existsSync(join(sb.repo, ".test/check/imp/ib.worker+imp.extra/worker/extra.js")));
    assert.ok(existsSync(join(sb.repo, ".test/check/imp/ib.worker/worker/index.js")));

    // A feature that imports nothing, then one whose link leads to a feature of the imported base.
    ok(sb.dev("new", "ib/bad"));
    const bad = sb.worktree("ib/bad");
    writeFileSync(join(bad, "start.json"), `{ "import": { "from": "imp/base" } }\n`);
    sb.lc("ib/bad", "ib/bad: imports nothing");
    fails(
      sb.dev("check", "ib"),
      /ib\/bad +imports nothing from imp\/base; add paths:\n +npm run dev:link imp\/base\/<path> ib\/bad\[\/<path>\]/,
    );
    symlinkSync("../../imp/extra/src", join(bad, "api"));
    sb.lc("ib/bad", "ib/bad: a link elsewhere");
    fails(
      sb.dev("check", "ib"),
      /ib\/bad +api linked, but not in "paths"; fix, then commit it:\n +npm run dev:link imp\/base\/src ib\/bad\/api\n/,
    );
    writeFileSync(join(bad, "start.json"), `{ "import": { "from": "imx/base" } }\n`);
    sb.lc("ib/bad", "ib/bad: imports a mixin");
    fails(sb.dev("check", "ib"), /ib\/bad +imports imx\/base, which is a mixin/);
  });
});

describe("catalog", () => {
  /** Writes a layer's start.json and commits it. */
  const config = (branch: string, value: object) => {
    writeFileSync(join(sb.worktree(branch), "start.json"), JSON.stringify(value, null, 2) + "\n");
    sb.lc(branch, `${branch}: start.json`);
  };

  test("c89: dev:catalog lists the layers, here or on origin, with their descriptions; dev:check warns", () => {
    ok(sb.dev("new", "cat"));
    config("cat/base", { description: "The cat base" });
    writeFileSync(join(sb.worktree("cat/base"), "app.js"), "app\n");
    sb.lc("cat/base", "cat: content");
    for (const feature of ["a", "b", "c", "old"]) {
      ok(sb.dev("new", `cat/${feature}`));
      writeFileSync(join(sb.worktree(`cat/${feature}`), `${feature}.js`), `${feature}\n`);
      sb.lc(`cat/${feature}`, `cat/${feature}: content`);
    }
    config("cat/a", { description: "Feature A" });
    config("cat/b", { description: "Feature B" });
    config("cat/old", { description: "Old", legacy: "use cat/a" });
    // c keeps the base's description. Both a and b changed it: joining them conflicts there without the driver.
    assert.match(ok(sb.dev("new", "cat/a+b")).out, /✅ cat\/b +merged +no conflicts\n/);
    assert.equal(JSON.parse(read(join(sb.worktree("cat/a+b"), "start.json"))).description, "Feature A");
    ok(sb.dev("new", "cat/s", "--on", "a"));
    config("cat/s", { description: "Stacked on A", parent: "a" });
    ok(sb.dev("new", "catm", "--mixin"));
    config("catm/base", { type: "mixin", description: "A mixin" });
    ok(sb.dev("new", "catm/x"));
    config("catm/x", { type: "mixin", description: "Mixin feature X" });
    sb.git("tag", "cat/base@1.0.0", "cat/base");
    sb.git("tag", "cat/a@1.0.0", "cat/a");
    sb.git("tag", "cat/a@1.0.1", "cat/a");

    // The Dev's copy, from the local branches: also those not pushed.
    ok(sb.dev("new", "cat/local"));
    let r = ok(sb.dev("catalog"));
    has(r, "✅ Wrote .dev/CATALOG.md");
    has(r, " layer branches here");
    let text = read(join(sb.repo, ".dev", "CATALOG.md"));
    const row = (name: string) => text.split("\n").find((line) => line.startsWith(`| \`${name}\` `)) ?? "";
    has(row("local"), "_No description._");
    has(ok(sb.dev("catalog")), ".dev/CATALOG.md is up to date");

    // As Users get them: from origin, which has neither cat/local nor the tags not pushed.
    const published = join(sb.dir, "published.md");
    fails(sb.dev("catalog", "--origin"), "no origin remote");
    const remote = addOrigin("catalog.git");
    const layers = ["cat/base", "cat/a", "cat/b", "cat/c", "cat/old", "cat/a+b", "cat/s", "catm/base", "catm/x"];
    sb.git("push", "--quiet", "origin", ...layers, "cat/base@1.0.0", "cat/a@1.0.0", "cat/a@1.0.1");
    sb.git("tag", "cat/b@1.0.0", "cat/b");
    r = ok(sb.dev("catalog", "--origin", "--out", published));
    has(r, "📖 Catalog · 9 layer branches on origin");
    has(r, "cat   base   6 features  1.0.0  ⚠️ ");
    has(r, " without description");
    has(r, "To list them, run:\n   npm run dev:check cat\n");
    has(r, "catm  mixin  1 feature");
    text = read(published);
    has(text, "<!-- Generated by `npm run dev:catalog`");
    has(text, "### cat\n\nThe cat base\n\nStart a project: `npx @libstash/start create cat`. Latest release: `1.0.0`.");
    has(row("a"), "| Feature A ");
    has(row("a"), "`1.0.1`");
    assert.ok(!row("b").includes("1.0.0"), "a tag that is not pushed counts");
    has(row("c"), "_No description._");
    has(row("s"), "needs `a`: name both");
    has(row("old"), "legacy: use cat/a");
    has(row("a+b"), "`a` with `b`");
    has(row("a+b"), "added by itself with `a` and `b`: never name it");
    has(text, "## For AI agents\n\nTo start a User's project:");
    has(text, "\n\n1. No project details:");
    has(text, "\n7. The User: give the command; once they paste its output,");
    assert.ok(text.indexOf("## For AI agents") < text.indexOf("## Bases"), "the guide for agents comes first");
    has(text, "\nStart a new project using https://raw.githubusercontent.com/libstash/start/catalog/README.md\n```\n");
    has(row("catm/x"), "Mixin feature X");
    assert.equal(row("local"), "", "a branch only here is listed");
    assert.ok(text.indexOf("### cat\n") < text.indexOf("## Mixins"), "bases come before mixins");
    has(text, "### catm\n\nA mixin\n\nAdd to any project: `npx @libstash/start add catm/<feature>`.");
    // Combinations come last.
    assert.ok(text.indexOf(row("a+b")) > text.indexOf(row("s")));
    has(ok(sb.dev("catalog", "--origin", "--out", published)), "is up to date");
    fails(sb.dev("catalog", "--all"), "usage: npm run dev:catalog");
    fails(sb.dev("catalog", "--out"), "usage: npm run dev:catalog");

    // Published as the Catalog workflow does: README.md alone on the catalog branch.
    const branch = join(sb.dir, "catalog-branch");
    mkdirSync(branch);
    writeFileSync(join(branch, "README.md"), text);
    sb.gitIn(branch, "init", "--quiet");
    sb.snap(branch, "Update the catalog");
    sb.gitIn(branch, "push", "--quiet", remote, "HEAD:refs/heads/catalog");
    sb.git("fetch", "--quiet", "origin");

    // dev:check warns, but does not fail: c has no description of its own. cat/local is not on origin yet.
    sb.git("worktree", "remove", "--force", sb.worktree("cat/local"));
    sb.git("branch", "-D", "cat/local");
    sb.git("tag", "-d", "cat/b@1.0.0");
    r = ok(sb.dev("check", "cat"));
    assert.match(
      r.out,
      /Warnings \(1\)\n\n +cat\/c +its description is the one it inherited from cat\/base; set "description"/,
    );
    assert.doesNotMatch(r.out, /^ +cat\/a +\S/m, "a has its own description");
    assert.ok(!r.out.includes("published catalog"), "the published catalog is up to date");
    // A description changed here, not yet published (on a layer nothing is built on, so nothing falls behind).
    config("cat/old", { description: "Old, changed", legacy: "use cat/a" });
    has(
      ok(sb.dev("check", "cat")),
      "the section of cat in the published catalog (origin/catalog) is out of date; after pushing, run the Catalog workflow",
    );
    config("cat/c", {});
    assert.match(ok(sb.dev("check", "cat")).out, /cat\/c +no description for the catalog/);
    // An empty one, as dev:new writes it, is none; more than one line is not valid.
    config("cat/c", { description: " " });
    assert.match(ok(sb.dev("check", "cat")).out, /cat\/c +no description for the catalog/);
    config("cat/c", { description: "two\nlines" });
    fails(sb.dev("check", "cat"), /cat\/c +start\.json: "description" must be one line of text/);
    config("cat/c", { description: "The cat base" });
  });

  test("c90: dev:update keeps a feature's own description when the base changes its own", () => {
    config("cat/base", { description: "The cat base, renamed" });
    let r = ok(sb.dev("update", "cat/a"));
    has(r, "✅ dry run  no conflicts");
    assert.equal(JSON.parse(read(join(sb.worktree("cat/a"), "start.json"))).description, "Feature A");
    sb.assertClean(sb.worktree("cat/a"));
    // c never changed it: it gets the base's new one, as in any merge.
    ok(sb.dev("update", "cat/c"));
    assert.equal(JSON.parse(read(join(sb.worktree("cat/c"), "start.json"))).description, "The cat base, renamed");
    // A stacked feature, from its parent.
    ok(sb.dev("update", "cat/s"));
    assert.deepEqual(JSON.parse(read(join(sb.worktree("cat/s"), "start.json"))), {
      description: "Stacked on A",
      parent: "a",
    });

    // Another clash in start.json still conflicts.
    config("cat/base", { description: "The cat base, renamed", legacy: "base says" });
    config("cat/b", { description: "Feature B", legacy: "b says" });
    r = ok(sb.dev("update", "cat/b"));
    has(r, "with 1 conflict\n");
    has(read(join(sb.worktree("cat/b"), "start.json")), "<<<<<<< HEAD");
    sb.gitIn(sb.worktree("cat/b"), "merge", "--abort");
    sb.git("remote", "remove", "origin");
  });
});

test("c91: the commands to run next: flags after --, quoted for the shell where needed", () => {
  assert.deepEqual(devRun("clear", "solid"), ["npm", "run", "dev:clear", "solid"]);
  assert.deepEqual(devRun("link", "solid/x", "--with", "cf/hono"), [
    "npm",
    "run",
    "dev:link",
    "solid/x",
    "--",
    "--with",
    "cf/hono",
  ]);
  assert.equal(shellCommand(devRun("check", "solid")), "npm run dev:check solid");
  assert.equal(shellCommand(["cd", ".test/my dir"]), "cd '.test/my dir'");
  assert.equal(shellCommand(["echo", "it's", "a@1.0.0", "$HOME"]), `echo 'it'\\''s' a@1.0.0 '$HOME'`);
});

describe("notes", () => {
  /** Writes a layer's start.json and commits it. */
  const config = (branch: string, value: object) => {
    writeFileSync(join(sb.worktree(branch), "start.json"), JSON.stringify(value, null, 2) + "\n");
    sb.lc(branch, `${branch}: start.json`);
  };
  const host = { with: "nt/a", text: "Host." };

  test("c97: dev:check warns about a note with no such layer; dev:update merges notes added on both sides", () => {
    ok(sb.dev("new", "nt"));
    config("nt/base", { description: "Notes base", notes: { host } });
    ok(sb.dev("new", "nt/a"));
    config("nt/a", {
      description: "Feature A",
      notes: {
        host,
        own: { text: "Own." },
        bad: { with: "nowhere/x", text: "Never shown." },
        again: { with: "{current}", text: "Again." },
      },
    });
    const r = ok(sb.dev("check", "nt"));
    assert.match(r.out, /nt\/a +its note "bad" is with nowhere\/x, which is not a branch here, so it is never shown/);
    // The inherited note, the base's own about nt/a, and one with {current} are fine.
    assert.equal(count(r.out, "is not a branch here"), 1, r.out);

    // Both add a note at the end of "notes": as text, a conflict; key by key, merged.
    config("nt/base", { description: "Notes base", notes: { host, later: { text: "Later." } } });
    has(ok(sb.dev("update", "nt/a")), "✅ dry run  no conflicts");
    assert.deepEqual(Object.keys(JSON.parse(read(join(sb.worktree("nt/a"), "start.json"))).notes), [
      "host",
      "own",
      "bad",
      "again",
      "later",
    ]);
    sb.assertClean(sb.worktree("nt/a"));

    // A note both changed differently still conflicts.
    config("nt/base", { description: "Notes base", notes: { host: { ...host, text: "Base host." } } });
    const json = JSON.parse(read(join(sb.worktree("nt/a"), "start.json")));
    json.notes.host.text = "A host.";
    config("nt/a", json);
    has(ok(sb.dev("update", "nt/a")), "with 1 conflict\n");
    sb.gitIn(sb.worktree("nt/a"), "merge", "--abort");
  });

  test("c97b: a base's first note merges into a feature with a field of its own at the end, in the file's style", () => {
    const files = `  "files": {\n    "package.json": { "strategy": "json" }\n  }`;
    const write = (branch: string, text: string) => {
      writeFileSync(join(sb.worktree(branch), "start.json"), text);
      sb.lc(branch, `${branch}: start.json`);
    };
    ok(sb.dev("new", "nu"));
    write("nu/base", `{\n  "description": "Notes base",\n${files}\n}\n`);
    ok(sb.dev("new", "nu/a"));
    write("nu/a", `{\n  "description": "Feature A",\n${files},\n  "parent-like": "x"\n}\n`);
    // The base's first note, where the feature added its own field.
    const note = `  "notes": {\n    "host": { "with": "nu/a", "text": "Host." }\n  }`;
    write("nu/base", `{\n  "description": "Notes base",\n${files},\n${note}\n}\n`);
    has(ok(sb.dev("update", "nu/a")), "✅ dry run  no conflicts");
    assert.equal(
      read(join(sb.worktree("nu/a"), "start.json")),
      `{\n  "description": "Feature A",\n${files},\n  "parent-like": "x",\n${note}\n}\n`,
    );
    sb.assertClean(sb.worktree("nu/a"));
  });
});
