// build:dataset: parse the raw cache into the federal layer and write dataset/.
// Usage: npm run build:dataset -- [--partial] [--out DIR]
//   --partial  build from an unfinished crawl. The result is not reconcilable and validate:dataset rejects it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { censusProblems } from "./agency-check.ts";
import { DATASET_DIR, paths } from "./config.ts";
import { buildFromCache } from "./dataset.ts";
import { isoSeconds } from "./fetcher.ts";
import { loadLock, lockFileSha256 } from "./mapping.ts";
import { buildManifest, fileEntry, toJsonl } from "./manifest.ts";
import { checkPoliteness } from "./politeness.ts";
import { crawlReport } from "./report.ts";

const argv = process.argv.slice(2);
let partial = false;
let outDir = DATASET_DIR;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--partial") partial = true;
  else if (argv[i] === "--out" && argv[i + 1]) outDir = argv[++i]!;
  else {
    console.error(`unknown argument ${argv[i]}. Usage: build:dataset [--partial] [--out DIR]`);
    process.exit(2);
  }
}
if (!existsSync(paths.run())) {
  console.error("FAIL  there is no crawl run in the cache. Run `npm run crawl` first.");
  process.exit(1);
}
const run = JSON.parse(readFileSync(paths.run(), "utf8")) as { run_id: string };
const build = buildFromCache(run.run_id);
if (build.pending.length && !partial) {
  console.error(`FAIL  the crawl is incomplete: ${build.pending.length} in-scope URL(s) have no result. Finish it with \`npm run crawl -- --resume\`.`);
  process.exit(1);
}
const refusal = build.log.find((e) => e.outcome === "refusal");
if (refusal) {
  console.error(`FAIL  the host refused during this run (${refusal.url}, status ${refusal.status}). No dataset is built from a refused crawl (disposition 3).`);
  process.exit(1);
}
// Page-to-record check: no dataset is written when an agency page states a field the record does not hold,
// or carries a field class the parser has no rule for.
const dropped = censusProblems(build.census.agency_check);
if (dropped.length) {
  for (const p of dropped.slice(0, 80)) console.error(`FAIL  ${p}`);
  console.error(`FAIL  page-to-record check: ${dropped.length} problem(s) on agency pages. Give the parser a rule for the field (ingest/src/parse-agency.ts), then build again.`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
const data = {
  "tasks.jsonl": toJsonl(build.tasks),
  "life_events.jsonl": toJsonl(build.life_events),
  "agencies.jsonl": toJsonl(build.agencies),
  // The state layer is not built here. The file exists, empty, because the manifest lists all four.
  "state_versions.jsonl": toJsonl([]),
};
const files = [
  fileEntry("tasks.jsonl", "task", build.tasks.length, data["tasks.jsonl"]),
  fileEntry("life_events.jsonl", "life_event", build.life_events.length, data["life_events.jsonl"]),
  fileEntry("agencies.jsonl", "agency", build.agencies.length, data["agencies.jsonl"]),
  fileEntry("state_versions.jsonl", "state_version", 0, data["state_versions.jsonl"]),
];
const manifest = buildManifest(build, files, isoSeconds(Date.now()));
const polite = checkPoliteness(build.log);
for (const [name, buf] of Object.entries(data)) writeFileSync(join(outDir, name), buf);
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");
writeFileSync(join(outDir, "crawl_ledger.jsonl"), toJsonl(build.ledger));
writeFileSync(join(outDir, "crawl_log.jsonl"), toJsonl(build.log));
writeFileSync(join(outDir, "sitemap.xml"), build.sitemap.body);
// The report is written last (disposition 16).
writeFileSync(join(outDir, "CRAWL_REPORT.md"), crawlReport(build, manifest, polite, { lock_sha256: lockFileSha256(), version: loadLock().contract_version }));

const src = manifest.sources[0]!;
console.log(`dataset ${manifest.dataset_version} written to ${outDir}`);
console.log(`records  task ${manifest.counts.task}, life_event ${manifest.counts.life_event}, agency ${manifest.counts.agency}, state_version ${manifest.counts.state_version}`);
console.log(`sitemap  ${src.denominator.count} = parsed ${src.pages.parsed} + skipped ${src.pages.skipped.reduce((a, s) => a + s.count, 0)} + failed ${src.pages.failed}; reconciled ${src.reconciled}`);
if (build.pending.length) console.log(`PARTIAL  ${build.pending.length} URL(s) pending; this dataset does not validate`);
if (polite.problems.length) console.log(`WARNING  ${polite.problems.length} politeness problem(s); run npm run check:politeness`);
