import fs from "node:fs";
import path from "node:path";

export function localRecordArchive(env) {
  if (env.NODE_ENV !== "development") return null;
  return env.VIEWER_LOCAL_RECORD_ARCHIVE?.trim() || null;
}

export function openLocalRecord(record, archiveRoot) {
  const name = record?.archiveFile;
  if (typeof name !== "string" || !name || path.basename(name) !== name || name === "." || name === "..") return null;
  let fd;
  try {
    fd = fs.openSync(path.join(archiveRoot, name), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "ELOOP"].includes(error.code)) return null;
    throw error;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (stat.isFile()) return { fd, size: stat.size };
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
  fs.closeSync(fd);
  return null;
}
