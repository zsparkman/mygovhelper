// Computes the SHA-256 of every file under contract/ except CONTRACT.lock.json.
// Usage: node contract/scripts/lock.mjs --write | --check
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const CONTRACT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
export const LOCK_PATH = join(CONTRACT_DIR, "CONTRACT.lock.json");
const LOCK_NAME = "CONTRACT.lock.json";

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

export function computeLock() {
  const files = {};
  const paths = walk(CONTRACT_DIR)
    .map((p) => relative(CONTRACT_DIR, p).split(sep).join("/"))
    .filter((p) => p !== LOCK_NAME && !p.endsWith(".DS_Store"))
    .sort();
  for (const p of paths) {
    files[p] = createHash("sha256").update(readFileSync(join(CONTRACT_DIR, p))).digest("hex");
  }
  return files;
}

export function checkLock() {
  const problems = [];
  if (!existsSync(LOCK_PATH)) return ["CONTRACT.lock.json is missing"];
  const lock = JSON.parse(readFileSync(LOCK_PATH, "utf8"));
  const now = computeLock();
  for (const p of Object.keys(now)) {
    if (!(p in lock.files)) problems.push(`not in lock: ${p}`);
    else if (lock.files[p] !== now[p]) problems.push(`hash differs: ${p}`);
  }
  for (const p of Object.keys(lock.files)) {
    if (!(p in now)) problems.push(`in lock but missing on disk: ${p}`);
  }
  if (lock.file_count !== Object.keys(lock.files).length) problems.push("file_count does not match files");
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  if (mode === "--write") {
    const files = computeLock();
    const tools = JSON.parse(readFileSync(join(CONTRACT_DIR, "tools.json"), "utf8"));
    const lock = {
      commitment: "C-1",
      contract_version: tools.contract_version,
      algorithm: "sha256",
      scope: "every file under contract/ except CONTRACT.lock.json",
      file_count: Object.keys(files).length,
      files,
    };
    writeFileSync(LOCK_PATH, JSON.stringify(lock, null, 1) + "\n");
    console.log(`wrote ${LOCK_NAME}: ${lock.file_count} files`);
  } else if (mode === "--check") {
    const problems = checkLock();
    if (problems.length) {
      for (const p of problems) console.error(`LOCK FAIL ${p}`);
      process.exit(1);
    }
    console.log("lock ok");
  } else {
    console.error("usage: lock.mjs --write | --check");
    process.exit(2);
  }
}
