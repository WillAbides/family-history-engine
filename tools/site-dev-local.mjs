#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { getSecret } from "./secret-store.mjs";
import { recordArchiveRoot } from "./tree-config.mjs";

try {
  const passwordHash = getSecret("viewer-password-hash");
  const sessionSecret = getSecret("viewer-session-secret");
  const missing = [["viewer-password-hash", passwordHash], ["viewer-session-secret", sessionSecret]]
    .filter(([, value]) => !value).map(([name]) => name);
  if (missing.length) throw new Error(`Store ${missing.join(" and ")} first. See TREE-SETUP.md for local viewer setup.`);

  const stage = spawnSync("npm", ["run", "site:stage"], { stdio: "inherit" });
  if (stage.error) throw stage.error;
  if (stage.status !== 0) process.exit(stage.status ?? 1);

  const env = {
    ...process.env,
    NODE_ENV: "development",
    VIEWER_PASSWORD_HASH: passwordHash,
    VIEWER_SESSION_SECRET: sessionSecret,
    VIEWER_LOCAL_RECORD_ARCHIVE: recordArchiveRoot()
  };
  const dev = spawnSync("npx", ["next", "dev", ...process.argv.slice(2)], { stdio: "inherit", env });
  if (dev.error) throw dev.error;
  process.exit(dev.status ?? 1);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
