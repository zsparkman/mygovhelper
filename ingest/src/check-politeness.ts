// check:politeness: read the crawl log and fail on any same-host gap shorter than the delay, any request
// after a refusal, any URL fetched twice, or any disallowed path.
// Usage: npm run check:politeness -- [--log PATH]
// Default: every crawl log in dataset/, one per host (the logs of the published dataset).
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DATASET_DIR } from "./config.ts";
import { readLog } from "./fetcher.ts";
import { checkPoliteness } from "./politeness.ts";

const argv = process.argv.slice(2);
// Default: every crawl log of the published dataset. crawl_log.jsonl is USA.gov; crawl_log.<source>.jsonl is a roster source.
let files = existsSync(DATASET_DIR)
  ? readdirSync(DATASET_DIR)
      .filter((f) => /^crawl_log(\.[a-z0-9-]+)?\.jsonl$/.test(f))
      .sort()
      .map((f) => join(DATASET_DIR, f))
  : [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--log" && argv[i + 1]) files = [argv[++i]!];
  else if (argv[i]!.startsWith("--log=")) files = [argv[i]!.slice(6)];
  else {
    console.error(`unknown argument ${argv[i]}. Usage: check:politeness [--log PATH]`);
    process.exit(2);
  }
}
if (!files.length) {
  console.error(`FAIL  no crawl log in ${DATASET_DIR}`);
  process.exit(1);
}
let failed = 0;
for (const file of files) {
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
  if (report.hosts.length > 1) report.problems.push(`the log holds requests to more than one host: ${report.hosts.join(", ")}`);
  if (report.problems.length) {
    for (const p of report.problems.slice(0, 50)) console.error(`FAIL  ${p}`);
    failed += report.problems.length;
  } else console.log("ok    no same-host gap under the delay, no request after a refusal, no URL fetched twice, no disallowed path\n");
}
if (failed) {
  console.error(`\ncheck:politeness FAILED with ${failed} problem(s)`);
  process.exit(1);
}
console.log(`check:politeness passed for ${files.length} crawl log(s)`);
