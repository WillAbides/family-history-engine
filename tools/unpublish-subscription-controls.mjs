#!/usr/bin/env node

// Withdraws subscription controls (publishEligible false) that were published
// to the viewer. The subscription import that follows drops their manifest
// viewer blocks.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeJsonAtomic } from "./atomic-json.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const queuePath = path.join(root, "evidence", "subscription-records-queue.json");
const queue = JSON.parse(fs.readFileSync(queuePath, "utf8"));
const publishedControls = (queue.targets || []).filter((target) =>
  target.status === "acquired"
  && target.publishEligible === false
  && target.viewerPublishState === "published");

for (const target of publishedControls) {
  target.viewerPublishState = "withheld-control";
  target.viewerUnpublishedAt = new Date().toISOString().slice(0, 10);
  writeJsonAtomic(queuePath, queue);
  console.log(`withdrew candidate/control ${target.id} from the viewer`);
}

if (!publishedControls.length) console.log("no published subscription controls require removal");
