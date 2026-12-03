// Import this first in a test file: it points the raw cache at a temporary directory, so a test never
// reads or writes a real crawl. freshCache() gives each test its own empty cache and crawl log.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function freshCache(): string {
  const dir = mkdtempSync(join(tmpdir(), "mgh-cache-"));
  process.env.MGH_CACHE_DIR = dir;
  return dir;
}
freshCache();
