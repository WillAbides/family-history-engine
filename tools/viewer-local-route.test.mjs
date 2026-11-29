import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";
import { createSessionToken } from "../lib/viewer-auth.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("authenticated local viewer serves originals and annotated PDFs", { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "viewer-local-route-"));
  let server;
  try {
    const archive = path.join(dir, "archive");
    const route = "app/api/records/[recordId]/route.js";
    fs.mkdirSync(path.join(dir, path.dirname(route)), { recursive: true });
    fs.mkdirSync(path.join(dir, ".viewer-server"));
    fs.mkdirSync(archive);
    fs.cpSync(path.join(root, route), path.join(dir, route));
    fs.cpSync(path.join(root, "lib"), path.join(dir, "lib"), { recursive: true });
    fs.symlinkSync(path.join(root, "node_modules"), path.join(dir, "node_modules"), "dir");
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ private: true, type: "module" }));
    fs.writeFileSync(path.join(archive, "image.jpg"), "image");
    const pdf = await PDFDocument.create();
    pdf.addPage([300, 400]);
    const original = Buffer.from(await pdf.save());
    fs.writeFileSync(path.join(archive, "record.pdf"), original);
    fs.writeFileSync(path.join(dir, ".viewer-server/records.json"), JSON.stringify([
      { id: "image", mediaType: "image/jpeg", archiveFile: "image.jpg" },
      { id: "pdf", mediaType: "application/pdf", archiveFile: "record.pdf" }
    ]));
    fs.writeFileSync(path.join(dir, ".viewer-server/readings.json"), JSON.stringify({
      pdf: { regions: [{ id: "region", page: 1, rect: [0.1, 0.1, 0.3, 0.3] }] }
    }));

    const listener = net.createServer();
    listener.listen(0, "127.0.0.1");
    await once(listener, "listening");
    const port = listener.address().port;
    await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
    const passwordHash = "test-viewer-hash";
    const secret = "test-viewer-secret";
    const oldHash = process.env.VIEWER_PASSWORD_HASH;
    const oldSecret = process.env.VIEWER_SESSION_SECRET;
    process.env.VIEWER_PASSWORD_HASH = passwordHash;
    process.env.VIEWER_SESSION_SECRET = secret;
    let token;
    try {
      token = await createSessionToken();
    } finally {
      if (oldHash === undefined) delete process.env.VIEWER_PASSWORD_HASH;
      else process.env.VIEWER_PASSWORD_HASH = oldHash;
      if (oldSecret === undefined) delete process.env.VIEWER_SESSION_SECRET;
      else process.env.VIEWER_SESSION_SECRET = oldSecret;
    }

    server = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
      cwd: dir,
      env: { ...process.env, VIEWER_PASSWORD_HASH: passwordHash, VIEWER_SESSION_SECRET: secret, VIEWER_LOCAL_RECORD_ARCHIVE: archive, NEXT_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    server.stdout.on("data", (chunk) => { output += chunk; });
    server.stderr.on("data", (chunk) => { output += chunk; });
    const base = `http://127.0.0.1:${port}/api/records`;
    const deadline = Date.now() + 30000;
    while (true) {
      if (server.exitCode !== null) throw new Error(`Viewer exited before starting: ${output}`);
      try {
        await fetch(`${base}/image`);
        break;
      } catch (error) {
        if (Date.now() > deadline) throw new Error(`Viewer did not start: ${output}`, { cause: error });
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    const get = (suffix, authenticated = true) => fetch(`${base}/${suffix}`, {
      headers: authenticated ? { Cookie: `family-tree-session=${token}` } : {}
    });
    assert.equal((await get("image", false)).status, 401);
    assert.equal((await get("unknown")).status, 404);
    assert.equal((await get("image?variant=invalid")).status, 400);
    assert.equal((await get("image?variant=thumbnail")).status, 404);
    const image = await get("image");
    assert.equal(image.headers.get("cache-control"), "private, no-store");
    assert.equal(await image.text(), "image");
    const pdfResponse = await get("pdf");
    assert.deepEqual(Buffer.from(await pdfResponse.arrayBuffer()), original);
    const annotated = await get("pdf?annotated=1&region=region&download=1");
    assert.equal(annotated.status, 200);
    assert.match(annotated.headers.get("content-disposition"), /attachment;.*pdf-annotated\.pdf/);
    const annotatedBytes = Buffer.from(await annotated.arrayBuffer());
    assert.notDeepEqual(annotatedBytes, original);
    assert.equal((await PDFDocument.load(annotatedBytes)).getPageCount(), 1);
    assert.equal((await get("pdf?annotated=1&region=missing")).status, 404);
    assert.deepEqual(fs.readFileSync(path.join(archive, "record.pdf")), original);
  } finally {
    if (server && server.exitCode === null) {
      server.kill("SIGTERM");
      await once(server, "exit");
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
