#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { runtimePackageProjection } from "./runtime-package-projection.mjs";
import { VIEWER_BRANDING_FILE, viewerBrandingFile } from "./tree-config.mjs";
import { buildViewerProjection, viewerShellFiles, viewerShellHtml } from "./viewer-projection.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicTree = path.join(root, "public", "tree");
const serverDir = path.join(root, ".viewer-server");
const checkOnly = process.argv.includes("--check");

const { familyData, familyTreeLayouts, familyRecords, privateRecords, viewerReadings } = buildViewerProjection(root);
const shell = viewerShellFiles(root);
const hostedPayload = `${JSON.stringify({ familyData, familyTreeLayouts, familyRecords }, null, 2)}\n`;
const privateRecordsPayload = `${JSON.stringify(privateRecords, null, 2)}\n`;
const hostedHtml = viewerShellHtml(fs.readFileSync(path.join(root, "index.html"), "utf8"), {
  base: "/tree/",
  dataTags: '\n  <link rel="stylesheet" href="/tree/hosted.css" />\n  <script src="/tree/hosted-loader.js"></script>',
  flagVersionId: shell.flagVersionId,
  treeAssetVersionIds: shell.treeAssetVersionIds
});

const files = new Map([
  [path.join(publicTree, "index.html"), hostedHtml],
  [path.join(publicTree, "hosted-loader.js"), hostedLoader()],
  [path.join(publicTree, "hosted.css"), hostedCss()],
  [path.join(serverDir, "family.json"), hostedPayload],
  [path.join(serverDir, "records.json"), privateRecordsPayload],
  [path.join(serverDir, "readings.json"), `${JSON.stringify(viewerReadings)}\n`]
]);
for (const [relative, contents] of shell.files) {
  files.set(path.join(publicTree, ...relative.split("/")), contents);
}
const runtimeFiles = [
  "app/api/family/route.js",
  "app/api/login/route.js",
  "app/api/logout/route.js",
  "app/api/records/[recordId]/route.js",
  "app/api/records/[recordId]/readings/route.js",
  "app/layout.js",
  "app/login/page.js",
  "app/page.js",
  "app/viewer.css",
  "lib/viewer-auth.js",
  "lib/viewer-blob-delivery.js",
  "lib/viewer-local-delivery.js",
  "lib/viewer-branding.js",
  "lib/viewer-password.js",
  "lib/viewer-pdf-annotations.js",
  "middleware.js",
  "next.config.mjs",
  "package-lock.json",
  "package.json",
  "vercel.json"
];
// The server pages' title must match tree.config.json.
if (fs.readFileSync(path.join(root, VIEWER_BRANDING_FILE), "utf8") !== viewerBrandingFile()) {
  throw new Error(`${VIEWER_BRANDING_FILE} does not match tree.config.json; run node tools/tree-config.mjs --write-branding`);
}
const fingerprint = deploymentFingerprint(files, runtimeFiles);
files.set(
  path.join(root, "viewer-deploy-fingerprint.json"),
  `${JSON.stringify({
    schemaVersion: 1,
    sha256: fingerprint,
    stagedFileCount: files.size,
    runtimeFileCount: runtimeFiles.length
  }, null, 2)}\n`
);

if (checkOnly) {
  const problems = [];
  for (const [target, expected] of files) {
    const current = fs.existsSync(target) ? fs.readFileSync(target) : null;
    const wanted = Buffer.isBuffer(expected) ? expected : Buffer.from(expected);
    if (!current?.equals(wanted)) problems.push(path.relative(root, target));
  }
  const unexpected = listFiles(publicTree)
    .filter((item) => !files.has(item))
    .map((item) => path.relative(root, item));
  if (problems.length || unexpected.length) {
    throw new Error(`hosted viewer staging mismatch; changed: ${problems.join(", ") || "none"}; unexpected: ${unexpected.join(", ") || "none"}`);
  }
  console.log(`hosted viewer staging is current: ${familyData.people.length} people, ${files.size} files`);
} else {
  fs.rmSync(publicTree, { recursive: true, force: true });
  fs.rmSync(serverDir, { recursive: true, force: true });
  for (const [target, contents] of files) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
  console.log(`staged protected viewer: ${familyData.people.length} people, ${files.size} files`);
}

function deploymentFingerprint(stagedFiles, runtimePaths) {
  const hash = createHash("sha256");
  for (const [target, contents] of [...stagedFiles.entries()]
    .sort(([left], [right]) => path.relative(root, left).localeCompare(path.relative(root, right)))) {
    addFingerprintEntry(hash, path.relative(root, target), contents);
  }
  for (const relative of [...runtimePaths].sort()) {
    addFingerprintEntry(hash, relative, runtimeFileContents(relative));
  }
  return hash.digest("hex");
}

// package.json is hashed through a projection rather than whole. Nearly all of
// this repository's ~194 scripts are research tooling that cannot reach the
// build, so hashing the raw file made every tooling commit move the deployment
// fingerprint -- forcing redeploys of a byte-identical viewer and turning a
// forgotten restage into red CI. The projection keeps dependency and runtime
// metadata plus every script transitively reachable from vercel.json's build
// command, so it errs toward extra deploys and never toward skipped ones.
function runtimeFileContents(relative) {
  const raw = fs.readFileSync(path.join(root, relative), "utf8");
  if (relative !== "package.json") return fs.readFileSync(path.join(root, relative));
  return runtimePackageProjection(raw, fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
}

function addFingerprintEntry(hash, name, contents) {
  const bytes = Buffer.isBuffer(contents) ? contents : Buffer.from(contents);
  hash.update(`${Buffer.byteLength(name)}:${name}:${bytes.length}:`);
  hash.update(bytes);
}

function listFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(target) : [target];
  });
}

function hostedLoader() {
  return `globalThis.hostedFamilyDataEndpoint = "/api/family";\n`;
}

function hostedCss() {
  return "";
}
