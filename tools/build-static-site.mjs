#!/usr/bin/env node

// Builds the family viewer as a plain static site: HTML, scripts, data and
// approved record files, all linked by relative URL so any web server can host
// it under any path. The site has no sign-in of its own. Publish it only behind
// a web server that limits access to the people who may see the tree.
//
//   npm run site:static [-- --out <dir>]   default <tree>/static-site

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { annotatePdf } from "../lib/viewer-pdf-annotations.js";
import { recordArchiveRoot } from "./tree-config.mjs";
import { renderDerivative, renderPdfFirstPage } from "./viewer-derivatives.mjs";
import { buildViewerProjection, viewerShellFiles, viewerShellHtml } from "./viewer-projection.mjs";

// Marks a folder this tool built, so a later build may replace it.
const BUILD_MARKER = ".static-site-build";

export async function buildStaticSite({ root, archiveRoot, outDir }) {
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length && !fs.existsSync(path.join(outDir, BUILD_MARKER))) {
    throw new Error(`${outDir} is not empty and was not built by this tool; choose a new or empty folder`);
  }
  const projection = buildViewerProjection(root);
  const shell = viewerShellFiles(root);
  fs.rmSync(outDir, { recursive: true, force: true });
  try {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, BUILD_MARKER), "Built by tools/build-static-site.mjs. The next build replaces this folder.\n");
    const { count: recordCount, thumbnailAspects } = await writeStaticRecords({
      siteDir: outDir,
      archiveRoot,
      records: projection.familyRecords.records,
      recordsManifest: projection.recordsManifest,
      viewerReadings: projection.viewerReadings
    });
    // The page lays out each exhibit image from its thumbnail's shape before the
    // picture arrives.
    for (const exhibit of projection.familyData.exhibits || []) {
      const aspect = thumbnailAspects.get(exhibit.image?.recordId);
      if (aspect) exhibit.image.aspect = aspect;
    }
    const data = ["familyData", "familyTreeLayouts", "familyRecords"]
      .map((name) => `globalThis.${name} = ${JSON.stringify(projection[name])};\n`)
      .join("");
    const html = viewerShellHtml(fs.readFileSync(path.join(root, "index.html"), "utf8"), {
      base: "",
      dataTags: `\n  <script src="data/viewer-data.js?v=${version(data)}"></script>`,
      flagVersionId: shell.flagVersionId,
      treeAssetVersionIds: shell.treeAssetVersionIds
    });
    for (const [relative, contents] of [...shell.files, ["data/viewer-data.js", data], ["index.html", html]]) {
      const target = path.join(outDir, ...relative.split("/"));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents);
    }
    return { people: projection.familyData.people.length, records: recordCount };
  } catch (error) {
    fs.rmSync(outDir, { recursive: true, force: true });
    throw error;
  }
}

// Writes each document record's archive original into records/<id>/ with its
// thumbnail, preview, reading and annotated PDF copies, and points the
// projected record at those files. Originals must match the records manifest.
// Returns the number of documents written and each thumbnail's aspect ratio.
export async function writeStaticRecords({ siteDir, archiveRoot, records, recordsManifest, viewerReadings }) {
  const manifestById = new Map((recordsManifest.records || []).map((record) => [record.id, record]));
  const documents = records.filter((record) => record.kind === "document");
  const thumbnailAspects = new Map();
  const batchSize = 4;
  for (let index = 0; index < documents.length; index += batchSize) {
    await Promise.all(documents.slice(index, index + batchSize).map(async (record) => {
      const aspect = await writeStaticRecord({
        siteDir,
        archiveRoot,
        record,
        source: manifestById.get(record.id),
        reading: viewerReadings[record.id]
      });
      if (aspect) thumbnailAspects.set(record.id, aspect);
    }));
  }
  return { count: documents.length, thumbnailAspects };
}

async function writeStaticRecord({ siteDir, archiveRoot, record, source, reading }) {
  if (!/^[a-z0-9-]+$/.test(record.id)) throw new Error(`${record.id}: record id cannot be used as a static file path`);
  const archiveFile = path.basename(source?.archivePath || "");
  const sourcePath = path.join(archiveRoot, archiveFile);
  if (!archiveFile || !fs.existsSync(sourcePath)) {
    throw new Error(`${record.id}: original is missing from the record archive at ${archiveRoot}`);
  }
  const original = fs.readFileSync(sourcePath);
  if (original.length !== source.length || sha256(original) !== source.sha256) {
    throw new Error(`${record.id}: archive original does not match the records manifest`);
  }
  const folder = path.join(siteDir, "records", record.id);
  fs.mkdirSync(folder, { recursive: true });
  const write = (name, contents) => {
    fs.writeFileSync(path.join(folder, name), contents);
    return `records/${record.id}/${name}?v=${version(contents)}`;
  };

  record.fileUrl = write(`${record.id}${path.extname(archiveFile).toLowerCase()}`, original);
  const isPdf = record.mediaType === "application/pdf";
  // A PDF gets a thumbnail of its first page only.
  const derivativeSources = isPdf
    ? { thumbnail: renderPdfFirstPage(sourcePath, record.id) }
    : record.mediaType.startsWith("image/") ? { thumbnail: original, preview: original } : {};
  let thumbnailAspect;
  for (const [variant, input] of Object.entries(derivativeSources)) {
    const { data, info } = await renderDerivative(input, variant);
    record[`${variant}Url`] = write(`${variant}.webp`, data);
    if (variant === "thumbnail") thumbnailAspect = Math.round((info.width / info.height) * 1000) / 1000;
  }

  if (!reading) return thumbnailAspect;
  // A static server cannot outline a PDF passage on request, so each region
  // gets its own outlined copy.
  const regions = [];
  for (const [index, region] of reading.regions.entries()) {
    regions.push(isPdf
      ? { ...region, annotatedUrl: write(`annotated-${index + 1}.pdf`, await annotatePdf(original, [region])) }
      : region);
  }
  record.readingsUrl = write("readings.json", `${JSON.stringify({ ...reading, regions })}\n`);
  return thumbnailAspect;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function version(contents) {
  return sha256(contents).slice(0, 16);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { out: { type: "string" } } });
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const outDir = path.resolve(values.out || path.join(root, "static-site"));
  const result = await buildStaticSite({ root, archiveRoot: recordArchiveRoot(), outDir });
  console.log(`built static site: ${result.people} people, ${result.records} records in ${outDir}`);
  console.log("It has no sign-in. Publish it only behind a web server that limits access.");
}
