import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import * as deploy from "./deploy-main.mjs";

test("removing the export's dependency symlink leaves its target intact", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-main-test-"));
  try {
    const target = path.join(dir, "target");
    const link = path.join(dir, "node_modules");
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, "keep"), "keep");
    fs.symlinkSync(target, link, "dir");
    deploy.removeSymlink(link);
    assert.equal(fs.readFileSync(path.join(target, "keep"), "utf8"), "keep");
    assert.equal(fs.existsSync(link), false);
    deploy.removeSymlink(link);
    fs.mkdirSync(link);
    assert.throws(() => deploy.removeSymlink(link));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
