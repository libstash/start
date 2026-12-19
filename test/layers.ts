/*
 * The test layers: test/base, test/feature-1, test/feature-2, test-mixin/base, test-mixin/node, and for stacked
 * features (buildStacked()) stk/base, stk/css, stk/motion on css, stk/deep on motion, stk/other. For
 * combinations (buildCombinations()) cmb/base, cmb/a, cmb/b, cmb/c and cmb/a+b.
 *
 * dev.test.ts builds them step by step, checking each Dev command. The other test files call buildLayers(), which
 * runs the same steps without the checks and leaves the same branches: both features merged up to test/base.
 */
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ok, read, write, type Sandbox } from "./helpers.ts";

function edit(path: string, from: string, to: string): void {
  const text = read(path);
  if (!text.includes(from)) throw new Error(`"${from}" not found in ${path}`);
  writeFileSync(path, text.replace(from, to));
}

const BASE_LIB = `"base-lib": "^1.0.0"`;

/** test/base: a small app, a binary file, Dev-only files, and package.json marked for the json strategy. */
export function writeBase(dir: string): void {
  write(join(dir, "start.json"), `{\n  "files": {\n    "package.json": { "strategy": "json" }\n  }\n}\n`);
  write(join(dir, "README.md"), "# Test app\n");
  write(
    join(dir, "package.json"),
    `{
  "name": "test-app",
  "version": "0.0.0",
  "type": "module",
  "dependencies": {
    ${BASE_LIB}
  }
}
`,
  );
  write(
    join(dir, "src/app.js"),
    `import comp from "./comp.js";

export const title = "Hello world";

export default () => [title, comp()];

// footer
export const footer = "base";
`,
  );
  write(join(dir, "src/comp.js"), `export default () => "comp";\n`);
  write(join(dir, "assets/logo.bin"), Buffer.from("LOGO\0base\n"));
  write(join(dir, ".startignore"), "# Dev-only files, never given to Users\ndev.yaml\npackage-lock.json\n");
  write(join(dir, "dev.yaml"), "dev: true\n");
  write(join(dir, "package-lock.json"), "{}\n");
}

/** test/feature-1: changes app.js near the top, deletes comp.js, adds a dependency, a file and a Dev-only file. */
export function writeFeature1(dir: string): void {
  edit(join(dir, "package.json"), BASE_LIB, `${BASE_LIB},\n    "lib-one": "^1.0.0"`);
  const app = join(dir, "src/app.js");
  edit(app, `import comp from "./comp.js";`, `import one from "./one.js";`);
  edit(app, "Hello world", "Hello feature-1");
  edit(app, "comp()", "one()");
  rmSync(join(dir, "src/comp.js"));
  write(join(dir, "src/one.js"), `export default () => "one";\n`);
  write(join(dir, ".startignore"), read(join(dir, ".startignore")) + "one.dev.js\n");
  write(join(dir, "one.dev.js"), `console.log("dev only");\n`);
}

/** test/feature-2: changes app.js's footer, the binary file, adds a dependency next to feature 1's and a file. */
export function writeFeature2(dir: string): void {
  edit(join(dir, "package.json"), BASE_LIB, `${BASE_LIB},\n    "lib-two": "^1.0.0"`);
  edit(join(dir, "src/app.js"), `footer = "base"`, `footer = "two"`);
  write(join(dir, "assets/logo.bin"), Buffer.from("LOGO\0two\n"));
  write(join(dir, "src/two.js"), `export default () => "two";\n`);
}

/** test-mixin/base: the compose.yaml frame, patched by every feature. */
export function writeMixinBase(dir: string): void {
  write(
    join(dir, "start.json"),
    `{\n  "type": "mixin",\n  "files": {\n    "compose.yaml": { "strategy": "patch" }\n  }\n}\n`,
  );
  write(join(dir, "compose.yaml"), "services:\n");
}

/** test-mixin/node: one Node service. */
export function writeMixinNode(dir: string): void {
  write(join(dir, "compose.yaml"), "services:\n  node:\n    image: node\n    working_dir: /app\n");
  write(join(dir, "node.Dockerfile"), "FROM node\n");
}

/** The base's later changes: README (merges cleanly) and the footer (conflicts with feature 2). */
export function updateBaseReadme(dir: string): void {
  write(join(dir, "README.md"), read(join(dir, "README.md")) + "\nUpdated.\n");
}
export function updateBaseFooter(dir: string): void {
  edit(join(dir, "src/app.js"), `footer = "base"`, `footer = "base v2"`);
}

/** Builds every test layer, as dev.test.ts does, without its checks. */
export function buildLayers(sb: Sandbox): void {
  ok(sb.dev("new", "test"));
  writeBase(sb.worktree("test/base"));
  sb.lc("test/base", "test: base content");
  ok(sb.dev("new", "test/feature-1"));
  ok(sb.dev("new", "test/feature-2"));
  writeFeature1(sb.worktree("test/feature-1"));
  sb.lc("test/feature-1", "test/feature-1: content");
  writeFeature2(sb.worktree("test/feature-2"));
  sb.lc("test/feature-2", "test/feature-2: content");

  ok(sb.dev("new", "test-mixin", "--mixin"));
  writeMixinBase(sb.worktree("test-mixin/base"));
  sb.lc("test-mixin/base", "test-mixin: frame");
  ok(sb.dev("new", "test-mixin/node"));
  writeMixinNode(sb.worktree("test-mixin/node"));
  sb.lc("test-mixin/node", "test-mixin/node: content");

  updateBaseReadme(sb.worktree("test/base"));
  sb.lc("test/base", "test: readme");
  updateBaseFooter(sb.worktree("test/base"));
  sb.lc("test/base", "test: footer");
  ok(sb.dev("update", "test/feature-1"));
  // Conflicts in app.js's footer: keep feature 2's line.
  ok(sb.dev("update", "test/feature-2"));
  const f2 = sb.worktree("test/feature-2");
  sb.gitIn(f2, "checkout", "--ours", "src/app.js");
  sb.gitIn(f2, "add", "src/app.js");
  sb.gitIn(f2, "commit", "--quiet", "--no-edit");
}

/**
 * Builds the layers for stacked features: stk/css, stk/motion built on it (it changes css.js, which css adds),
 * stk/deep built on motion, and stk/other, an ordinary feature.
 */
export function buildStacked(sb: Sandbox): void {
  ok(sb.dev("new", "stk"));
  write(join(sb.worktree("stk/base"), "app.js"), "one\n");
  sb.lc("stk/base", "stk: content");
  ok(sb.dev("new", "stk/css"));
  write(join(sb.worktree("stk/css"), "css.js"), "css\n");
  sb.lc("stk/css", "stk/css: content");
  ok(sb.dev("new", "stk/other"));
  write(join(sb.worktree("stk/other"), "other.js"), "other\n");
  sb.lc("stk/other", "stk/other: content");
  ok(sb.dev("new", "stk/motion", "--on", "css"));
  write(join(sb.worktree("stk/motion"), "css.js"), "css\nmotion\n");
  sb.lc("stk/motion", "stk/motion: content");
  ok(sb.dev("new", "stk/deep", "--on=motion"));
  write(join(sb.worktree("stk/deep"), "deep.js"), "deep\n");
  sb.lc("stk/deep", "stk/deep: content");
}

/**
 * cmb/*: a and b each add a line at the same place of the base's list.js, so the two conflict; c adds a file only.
 * The combination cmb/a+b joins a and b: it resolves list.js and adds glue.js, which only makes sense with both.
 */
export function buildCombinations(sb: Sandbox): void {
  ok(sb.dev("new", "cmb"));
  write(join(sb.worktree("cmb/base"), "list.js"), 'export default [\n  "base",\n];\n');
  sb.lc("cmb/base", "cmb: content");
  for (const feature of ["a", "b", "c"]) {
    ok(sb.dev("new", `cmb/${feature}`));
    const dir = sb.worktree(`cmb/${feature}`);
    write(join(dir, `${feature}.js`), `${feature}\n`);
    if (feature !== "c") write(join(dir, "list.js"), `export default [\n  "base",\n  "${feature}",\n];\n`);
    sb.lc(`cmb/${feature}`, `cmb/${feature}: content`);
  }
  // dev:new leaves the conflict in list.js for the Dev, who resolves it and adds the glue.
  ok(sb.dev("new", "cmb/a+b"));
  const dir = sb.worktree("cmb/a+b");
  write(join(dir, "list.js"), `export default [\n  "base",\n  "a",\n  "b",\n];\n`);
  write(join(dir, "glue.js"), "a and b\n");
  sb.lc("cmb/a+b", "cmb/a+b: join a and b");
}

/**
 * Imports: imp/base, a base of its own (code in src/, its own package.json and config), and imp/extra, its
 * feature; ib/base, a base with ib/worker, which imports imp/base (src renamed to worker, package.json's
 * dependencies), ib/sub stacked on worker (inherits its import), and ib/other (imports imp/base in another way).
 * The importers commit their links and their "paths" in start.json, both made by dev:link.
 * imx/base and imx/svc: a mixin, to check that <x>/<feature> is still told apart.
 */
export function buildImports(sb: Sandbox): void {
  ok(sb.dev("new", "imp"));
  const imp = sb.worktree("imp/base");
  write(join(imp, "start.json"), `{ "files": { "package.json": { "strategy": "json" } } }\n`);
  write(
    join(imp, "package.json"),
    `{\n  "name": "imp",\n  "scripts": { "dev": "imp dev" },\n  "dependencies": { "imp-lib": "^1.0.0" }\n}\n`,
  );
  write(join(imp, "src/index.js"), `import lib from "./lib.js";\n\nexport default lib;\n`);
  write(join(imp, "src/lib.js"), `export default "lib";\n`);
  write(join(imp, "imp.json"), `{ "main": "src/index.js" }\n`);
  write(join(imp, "README.md"), "# imp\n");
  write(join(imp, ".dev.vars.example"), "SECRET=\n");
  sb.lc("imp/base", "imp: content");

  ok(sb.dev("new", "imp/extra"));
  const extra = sb.worktree("imp/extra");
  write(
    join(extra, "package.json"),
    `{\n  "name": "imp",\n  "scripts": { "dev": "imp dev --extra" },\n` +
      `  "dependencies": { "imp-lib": "^1.0.0", "extra-lib": "^2.0.0" }\n}\n`,
  );
  write(
    join(extra, "src/index.js"),
    `import lib from "./lib.js";\nimport extra from "./extra.js";\n\nexport default lib;\n`,
  );
  write(join(extra, "src/extra.js"), `export default "extra";\n`);
  write(join(extra, "README.md"), "# imp\n\nWith extra.\n");
  sb.lc("imp/extra", "imp/extra: content");

  ok(sb.dev("new", "ib"));
  const ib = sb.worktree("ib/base");
  write(join(ib, "start.json"), `{ "files": { "package.json": { "strategy": "json" } } }\n`);
  write(join(ib, "package.json"), `{\n  "name": "ib-app",\n  "scripts": { "dev": "vite" },\n  "dependencies": {}\n}\n`);
  write(join(ib, "src/app.js"), `export default "app";\n`);
  sb.lc("ib/base", "ib: content");

  const IMPORT = `"import": { "from": "imp/base", "json": { "package.json": ["dependencies"] } }`;
  ok(sb.dev("new", "ib/worker"));
  const worker = sb.worktree("ib/worker");
  write(join(worker, "start.json"), `{\n  "files": { "package.json": { "strategy": "json" } },\n  ${IMPORT}\n}\n`);
  write(
    join(worker, "package.json"),
    `{\n  "name": "ib-app",\n  "scripts": { "dev": "vite", "deploy": "imp deploy" },\n  "dependencies": {}\n}\n`,
  );
  write(join(worker, "imp.json"), `{ "main": "worker/index.js" }\n`);
  ok(sb.dev("link", "imp/base/src", "ib/worker/worker"));
  ok(sb.dev("link", "imp/base/.dev.vars.example", "ib/worker"));
  sb.lc("ib/worker", "ib/worker: imports imp/base");

  ok(sb.dev("new", "ib/sub", "--on", "worker"));
  write(join(sb.worktree("ib/sub"), "sub.js"), "sub\n");
  sb.lc("ib/sub", "ib/sub: content");

  ok(sb.dev("new", "ib/other"));
  const other = sb.worktree("ib/other");
  // No import yet: dev:link sets it.
  ok(sb.dev("link", "imp/base:src", "ib/other:api"));
  sb.lc("ib/other", "ib/other: imports imp/base in another way");

  ok(sb.dev("new", "imx", "--mixin"));
  sb.lc("imx/base", "imx: frame");
  ok(sb.dev("new", "imx/svc"));
  write(join(sb.worktree("imx/svc"), "svc.yaml"), "svc: true\n");
  sb.lc("imx/svc", "imx/svc: content");
}
