import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { planImport, writeImport } from "../gedcom-import.mjs";
import { emptyStore, treeConfigFor } from "../tree-init.mjs";

const execFileAsync = promisify(execFile);

export function createResearchTree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "research-tree-"));
  process.once("exit", () => fs.rmSync(root, { recursive: true, force: true }));
  // The CLI resolves evidence relative to its own tools directory. Run the
  // working copy in the fixture, not the last committed version from tree:init.
  const tools = new URL("../", import.meta.url);
  fs.mkdirSync(path.join(root, "tools"));
  for (const name of fs.readdirSync(tools)) {
    if (/\.(mjs|json)$/.test(name) && !name.endsWith(".test.mjs")) {
      fs.copyFileSync(new URL(name, tools), path.join(root, "tools", name));
    }
  }

  const plan = planImport(fs.readFileSync(new URL("fixture-tree.ged", import.meta.url), "utf8"), {
    fileName: "fixture-tree.ged", today: "2026-01-01"
  });
  const question = plan.questions.find((item) => item.frontierPersonId === plan.rootPersonId);
  question.priority = "P1";
  const tree = { id: "fixture-tree", title: "Fixture Tree", rootPersonIds: [plan.rootPersonId] };
  const files = { ...emptyStore(tree), "tree.config.json": treeConfigFor(tree) };
  for (const [id, status] of [
    ["baptism-register", "needs-interactive-sign-in"],
    ["marriage-register", "needs-interactive-sign-in"],
    ["birth-certificate", "pending-external-delivery"]
  ]) {
    files[`evidence/sources/planned/${id}.json`] = {
      schemaVersion: 1, id, kind: "documentary", scope: "planned-source", artifactPurpose: "proof",
      source: "Fixture Archive", reference: id, intendedPersonIds: [plan.rootPersonId]
    };
    files[`evidence/acquisition/targets/${id}.json`] = {
      schemaVersion: 4, id, sourceId: id, priority: "P1", provider: "Fixture Archive", reference: id,
      desiredArtifact: { publishEligible: false },
      questionIds: [question.id], routes: [{ id, targetId: id, status }],
      ...(status === "needs-interactive-sign-in" ? {
        gate: { actor: "user", type: "interactive-sign-in", state: "active", resumeToken: "READY fixture-archive" }
      } : {})
    };
  }
  for (const [relative, value] of Object.entries(files)) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  }
  writeImport(plan, root);
  const runStatus = async (args) => {
    const { stdout } = await execFileAsync(process.execPath, ["tools/research-status.mjs", ...args], {
      cwd: root, env: { ...process.env, TREE_CONFIG_PATH: path.join(root, "tree.config.json") }
    });
    return stdout;
  };
  return { runStatus, questions: plan.questions, questionId: question.id };
}
