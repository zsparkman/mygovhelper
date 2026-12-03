// Launcher for a detached crawl (disposition 13). The crawl runs as the leader of its own process group,
// so it survives the session that started it and can be stopped as a group: kill -TERM -<pgid>.
// Usage: npm run crawl:detached -- [--limit N] [--resume]
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, openSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cacheDir, DATA_DIR, paths } from "./config.ts";

mkdirSync(cacheDir(), { recursive: true });
const crawl = join(dirname(fileURLToPath(import.meta.url)), "crawl.ts");
const crawlArgs = [crawl, ...process.argv.slice(2)];
// On macOS, keep the machine awake for the life of the crawl. Elsewhere, run node directly.
const caffeinate = process.platform === "darwin" && spawnSync("which", ["caffeinate"]).status === 0;
const command = caffeinate ? "caffeinate" : process.execPath;
const commandArgs = caffeinate ? ["-i", process.execPath, ...crawlArgs] : crawlArgs;

const out = openSync(paths.out(), "a");
const child = spawn(command, commandArgs, { cwd: DATA_DIR, detached: true, stdio: ["ignore", out, out] });
child.unref();
const record = {
  pid: child.pid,
  pgid: child.pid,
  command: [command, ...commandArgs].join(" "),
  started_at: new Date().toISOString(),
  output: paths.out(),
  progress: paths.progress(),
  stop_command: `kill -TERM -${child.pid}`,
  resume_command: "npm run crawl:detached -- --resume",
};
writeFileSync(paths.pid(), JSON.stringify(record, null, 1));
console.log(JSON.stringify(record, null, 1));
