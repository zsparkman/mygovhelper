// check:politeness: read the crawl log and fail on any same-host gap shorter than the delay, any request
// after a refusal, any URL fetched twice, or any disallowed path.
// Usage: npm run check:politeness -- [--log PATH]
// Default log: dataset/crawl_log.jsonl (the log of the published dataset).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DATASET_DIR } from "./config.ts";
import { readLog } from "./fetcher.ts";
import { checkPoliteness } from "./politeness.ts";

const argv = process.argv.slice(2);
let file = join(DATASET_DIR, "crawl_log.jsonl");
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--log" && argv[i + 1]) file = argv[++i]!;
  else if (argv[i]!.startsWith("--log=")) file = argv[i]!.slice(6);
  else {
    console.error(`unknown argument ${argv[i]}. Usage: check:politeness [--log PATH]`);
    process.exit(2);
  }
}
if (!existsSync(file)) {
  console.error(`FAIL  no crawl log at ${file}`);
  process.exit(1);
}
const report = checkPoliteness(readLog(file));
console.log(`log        ${file}`);
console.log(`requests   ${report.requests} to ${report.hosts.join(", ")} in ${report.invocations} invocation(s); robots.txt read ${report.robots_fetches} time(s)`);
console.log(`span       ${report.first_request} to ${report.last_request}`);
console.log(`delay      required ${report.required_delay_s}s; shortest same-host gap ${report.min_gap_s === null ? "n/a" : report.min_gap_s.toFixed(3) + "s"}`);
console.log(`statuses   ${JSON.stringify(report.by_status)}; retries ${report.retries}; refusals ${report.refusals}`);
if (report.problems.length) {
  for (const p of report.problems.slice(0, 50)) console.error(`FAIL  ${p}`);
  console.error(`\ncheck:politeness FAILED with ${report.problems.length} problem(s)`);
  process.exit(1);
}
console.log("ok    no same-host gap under the delay, no request after a refusal, no URL fetched twice, no disallowed path");
console.log("\ncheck:politeness passed");
