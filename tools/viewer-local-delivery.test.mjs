import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import * as local from "../lib/viewer-local-delivery.js";
import { projectViewerRecords } from "./viewer-records.mjs";

test("local archive delivery is enabled only in development when explicitly configured", () => {
  assert.equal(local.localRecordArchive({ NODE_ENV: "development", VIEWER_LOCAL_RECORD_ARCHIVE: "/archive" }), "/archive");
  assert.equal(local.localRecordArchive({ NODE_ENV: "production", VIEWER_LOCAL_RECORD_ARCHIVE: "/archive" }), null);
  assert.equal(local.localRecordArchive({ NODE_ENV: "development" }), null);
});

test("only regular archive files may be opened, never paths or symlinks", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "viewer-local-delivery-"));
  try {
    const archive = path.join(dir, "archive");
    fs.mkdirSync(archive);
    fs.writeFileSync(path.join(archive, "record.jpg"), "image");
    fs.writeFileSync(path.join(dir, "outside.jpg"), "private");
    fs.symlinkSync(path.join(dir, "outside.jpg"), path.join(archive, "link.jpg"));
    const opened = local.openLocalRecord({ archiveFile: "record.jpg" }, archive);
    try {
      assert.equal(opened.size, 5);
      assert.equal(fs.readFileSync(opened.fd, "utf8"), "image");
    } finally {
      fs.closeSync(opened.fd);
    }
    for (const archiveFile of ["missing.jpg", "../outside.jpg", "link.jpg", ".", ""]) {
      assert.equal(local.openLocalRecord({ archiveFile }, archive), null, archiveFile);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("only approved records receive archive filenames in private projection", () => {
  const record = {
    id: "approved", mediaType: "image/jpeg", archivePath: "FamilyHistorySourceMasters/record.jpg",
    rights: "family-viewer-approved", privacy: "private", people: [],
    viewer: { approved: true, title: "Record", category: "record", blobPath: "record.jpg" }
  };
  const manifest = { records: [record, { ...record, id: "restricted", privacy: "restricted" }] };
  const projected = projectViewerRecords(manifest, { schemaVersion: 1, records: [] }, { people: [] });
  assert.deepEqual(projected.privateRecords.map((item) => [item.id, item.archiveFile]), [["approved", "record.jpg"]]);
  assert.equal(JSON.stringify(projected.familyRecords).includes("record.jpg"), false);
});
