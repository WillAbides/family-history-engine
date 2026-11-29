// Renders the static site's thumbnail and preview images from an archive original.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const derivativeProfiles = Object.freeze({
  thumbnail: Object.freeze({ width: 1_200, height: 600, quality: 82 }),
  preview: Object.freeze({ width: 2_000, height: 2_000, quality: 80 })
});

export async function renderDerivative(source, variant) {
  const profile = derivativeProfiles[variant];
  return sharp(source)
    .rotate()
    .resize({ width: profile.width, height: profile.height, fit: "inside", withoutEnlargement: true })
    .webp({ quality: profile.quality, effort: 6, smartSubsample: true })
    .toBuffer({ resolveWithObject: true });
}

// Renders page 1 with poppler's pdftoppm into a private temporary folder,
// large enough for the thumbnail profile, and removes the pixels at once.
export function renderPdfFirstPage(sourcePath, recordId) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "viewer-pdf-thumb-"));
  try {
    const target = path.join(folder, "page");
    execFileSync("pdftoppm", ["-f", "1", "-l", "1", "-scale-to", String(derivativeProfiles.thumbnail.width), "-png", "-singlefile", sourcePath, target], { stdio: ["ignore", "ignore", "pipe"] });
    return fs.readFileSync(`${target}.png`);
  } catch (error) {
    throw new Error(`${recordId}: could not render the PDF's first page (${String(error.stderr || error.message).trim()})`);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}
