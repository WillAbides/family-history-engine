import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { buildStaticSite, writeStaticRecords } from "./build-static-site.mjs";

const hasPdftoppm = !spawnSync("pdftoppm", ["-v"]).error;

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "static-site-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function archiveRecord(archive, id, file, mediaType, bytes) {
  fs.writeFileSync(path.join(archive, file), bytes);
  return {
    id,
    mediaType,
    archivePath: `FamilyHistorySourceMasters/${file}`,
    length: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex")
  };
}

function siteFile(siteDir, url) {
  assert.match(url, /^records\/[a-z0-9-]+\/[a-z0-9.-]+\?v=[0-9a-f]{16}$/);
  return fs.readFileSync(path.join(siteDir, url.split("?")[0]));
}

test("records are written beside the site with relative URLs, derivatives and readings", async (t) => {
  const dir = tempDir(t);
  const archive = path.join(dir, "archive");
  fs.mkdirSync(archive);
  const png = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: "#c0ffee" } }).png().toBuffer();
  const manifest = { records: [
    archiveRecord(archive, "census-1881", "census.PNG", "image/png", png),
    archiveRecord(archive, "unread-photo", "photo.png", "image/png", png)
  ] };
  const reading = {
    status: "reviewed",
    readings: [{ id: "line-1", locator: "", text: "John Smith", people: [] }],
    regions: [{ id: "household", label: "Household", rect: [0.1, 0.1, 0.5, 0.2], readingIds: ["line-1"] }]
  };
  const records = [
    { id: "census-1881", kind: "document", mediaType: "image/png", fileUrl: "/api/records/census-1881", readingsUrl: "/api/records/census-1881/readings" },
    { id: "unread-photo", kind: "document", mediaType: "image/png", fileUrl: "/api/records/unread-photo", readingsUrl: "/api/records/unread-photo/readings" },
    { id: "parish-register", kind: "citation", title: "Parish register" }
  ];

  const count = await writeStaticRecords({ siteDir: dir, archiveRoot: archive, records, recordsManifest: manifest, viewerReadings: { "census-1881": reading } });

  assert.equal(count, 2);
  const [census, unread, citation] = records;
  assert.match(census.fileUrl, /^records\/census-1881\/census-1881\.png\?/);
  assert.deepEqual(siteFile(dir, census.fileUrl), png);
  const thumbnail = await sharp(siteFile(dir, census.thumbnailUrl)).metadata();
  const preview = await sharp(siteFile(dir, census.previewUrl)).metadata();
  assert.deepEqual([thumbnail.format, thumbnail.width, thumbnail.height], ["webp", 1200, 400]);
  assert.deepEqual([preview.format, preview.width, preview.height], ["webp", 2000, 667]);
  assert.deepEqual(JSON.parse(siteFile(dir, census.readingsUrl)), reading);
  assert.equal(unread.readingsUrl, undefined);
  assert.deepEqual(citation, { id: "parish-register", kind: "citation", title: "Parish register" });
});

test("each PDF region gets its own outlined copy", { skip: !hasPdftoppm && "pdftoppm is not installed" }, async (t) => {
  const dir = tempDir(t);
  const archive = path.join(dir, "archive");
  fs.mkdirSync(archive);
  const document = await PDFDocument.create();
  document.addPage([300, 400]);
  document.addPage([300, 400]);
  const pdf = Buffer.from(await document.save());
  const manifest = { records: [archiveRecord(archive, "will-1902", "will.pdf", "application/pdf", pdf)] };
  const regions = [
    { id: "bequest", label: "Bequest", rect: [0.1, 0.1, 0.5, 0.2], readingIds: ["a"], page: 1 },
    { id: "witnesses", label: "Witnesses", rect: [0.1, 0.7, 0.5, 0.2], readingIds: ["b"], page: 2 }
  ];
  const records = [{ id: "will-1902", kind: "document", mediaType: "application/pdf" }];

  await writeStaticRecords({ siteDir: dir, archiveRoot: archive, records, recordsManifest: manifest, viewerReadings: { "will-1902": { status: "reviewed", readings: [], regions } } });

  const [record] = records;
  assert.equal(record.previewUrl, undefined);
  assert.equal((await sharp(siteFile(dir, record.thumbnailUrl)).metadata()).format, "webp");
  const written = JSON.parse(siteFile(dir, record.readingsUrl)).regions;
  assert.deepEqual(written.map(({ annotatedUrl, ...region }) => region), regions);
  const copies = written.map((region) => siteFile(dir, region.annotatedUrl));
  assert.notDeepEqual(copies[0], copies[1]);
  for (const copy of copies) {
    assert.notDeepEqual(copy, pdf);
    assert.equal((await PDFDocument.load(copy)).getPageCount(), 2);
  }
});

test("an archive original that is missing or differs from the manifest stops the build", async (t) => {
  const dir = tempDir(t);
  const manifest = { records: [archiveRecord(dir, "photo", "photo.png", "image/png", Buffer.from("original"))] };
  const build = () => writeStaticRecords({
    siteDir: path.join(dir, "site"),
    archiveRoot: dir,
    records: [{ id: "photo", kind: "document", mediaType: "image/png" }],
    recordsManifest: manifest,
    viewerReadings: {}
  });
  fs.writeFileSync(path.join(dir, "photo.png"), "replaced");
  await assert.rejects(build(), /photo: archive original does not match the records manifest/);
  fs.rmSync(path.join(dir, "photo.png"));
  await assert.rejects(build(), /photo: original is missing from the record archive/);
});

test("a non-empty folder the tool did not build is never replaced", async (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, "notes.txt"), "keep me");
  await assert.rejects(buildStaticSite({ root: dir, archiveRoot: dir, outDir: dir }), /not empty and was not built by this tool/);
  assert.equal(fs.readFileSync(path.join(dir, "notes.txt"), "utf8"), "keep me");
});
