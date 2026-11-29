import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { ENGINE_COPY_EXCLUDES, ENGINE_COPY_PATHS, emptyStore, engineFiles, initTree, treeConfigFor } from "./tree-init.mjs";
import { parseTreeConfig } from "./tree-config.mjs";

test("a new tree's config is valid and switches nothing on", () => {
  const config = parseTreeConfig(JSON.stringify(treeConfigFor({ id: "smith-family", title: "Smith Family", rootPersonIds: ["ann-smith"], primaryCheckout: "/srv/smith" })));
  assert.equal(config.tree.id, "smith-family");
  assert.deepEqual(config.scopes.additional, []);
  assert.equal(config.viewer.requireFlags, false);
});

test("the empty store names the roots and starts every registry empty", () => {
  const store = emptyStore({ title: "Smith Family", rootPersonIds: ["ann-smith"] });
  assert.deepEqual(store["evidence/research/tree-presentation.json"].visualTree.directLineRoots, ["ann-smith"]);
  assert.deepEqual(store["evidence/records-manifest.json"].records, []);
  assert.deepEqual(store["evidence/extraction/campaigns/source-reread.json"].records, []);
  assert.ok(Object.keys(store).some((file) => file === "evidence/proof/people/.gitkeep"));
});

// deploy:main validates in an export without .git, where HEAD cannot be read.
const inGitCheckout = spawnSync("git", ["rev-parse", "--verify", "HEAD"], { stdio: "ignore" }).status === 0;

test("only committed engine files travel, never this tree's data or migrations", { skip: !inGitCheckout && "no Git checkout" }, () => {
  const files = engineFiles();
  assert.ok(files.includes("tools/research-store.mjs"));
  assert.ok(files.includes("index.html"));
  assert.ok(ENGINE_COPY_PATHS.includes("script"));
  for (const file of files) {
    assert.ok(ENGINE_COPY_PATHS.some((prefix) => file === prefix || file.startsWith(`${prefix}/`)), `${file} is an engine path`);
    assert.ok(!ENGINE_COPY_EXCLUDES.some((pattern) => pattern.test(file)), `${file} is excluded`);
    assert.ok(!file.startsWith("evidence/") && !file.startsWith("tree/") && !file.startsWith("data/"));
  }
});

test("a new tree keeps script entrypoints executable", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tree-init-script-test-"));
  const engine = path.join(root, "engine");
  const target = path.join(root, "tree");
  fs.mkdirSync(path.join(engine, "script"), { recursive: true });
  fs.mkdirSync(path.join(engine, "templates/tree"), { recursive: true });
  fs.writeFileSync(path.join(engine, "package.json"), JSON.stringify({ name: "family-history-engine", version: "1.0.0" }));
  fs.writeFileSync(path.join(engine, "package-lock.json"), "{}\n");
  fs.writeFileSync(path.join(engine, "script/build"), "#!/bin/sh\n", { mode: 0o755 });
  for (const name of ["AGENTS.md", "GOAL.md", "DECISIONS.md"]) {
    fs.writeFileSync(path.join(engine, "templates/tree", name), "");
  }
  const git = (...args) => spawnSync("git", args, { cwd: engine, encoding: "utf8" });
  assert.equal(git("init", "-q", "-b", "main").status, 0);
  assert.equal(git("add", "-A").status, 0);
  assert.equal(git("-c", "user.name=Tests", "-c", "user.email=tests@example.invalid", "commit", "-q", "-m", "fixture").status, 0);

  try {
    initTree({ dir: target, id: "fixture", title: "Fixture", root: engine });
    assert.ok(fs.statSync(path.join(target, "script/build")).mode & 0o111);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
