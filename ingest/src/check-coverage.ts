// check:coverage: recompute the coverage table for every contract jurisdiction per state-varying task, and
// fail if dataset/COVERAGE.md disagrees or if any record's jurisdiction is not in the contract's list.
// It reads only files in the repository, so it runs on a fresh clone.
// Usage: npm run check:coverage -- [--dir DIR] [--write]
//   --write  write the recomputed COVERAGE.md instead of comparing.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATASET_DIR } from "./config.ts";
import { type CoverageInput, computeCoverage, loadCdcEventMap, loadJurisdictions, renderCoverage } from "./coverage.ts";

const argv = process.argv.slice(2);
let dir = DATASET_DIR;
let write = false;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--write") write = true;
  else if (argv[i] === "--dir" && argv[i + 1]) dir = argv[++i]!;
  else {
    console.error(`unknown argument ${argv[i]}. Usage: check:coverage [--dir DIR] [--write]`);
    process.exit(2);
  }
}

export function readCoverageInput(from: string): CoverageInput {
  const lines = <T>(f: string, optional = false): T[] => {
    if (optional && !existsSync(join(from, f))) return [];
    return readFileSync(join(from, f), "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as T);
  };
  return {
    tasks: lines("tasks.jsonl"),
    versions: lines("state_versions.jsonl"),
    agencies: lines("agencies.jsonl"),
    ledger: lines("crawl_ledger.jsonl"),
    stateLedger: lines("state_ledger.jsonl", true),
  };
}

const input = readCoverageInput(dir);
const jurisdictions = loadJurisdictions();
const cdcMap = loadCdcEventMap();
const expected = renderCoverage(input, jurisdictions, cdcMap);
const file = join(dir, "COVERAGE.md");
if (write) {
  writeFileSync(file, expected);
  console.log(`wrote ${file}`);
}
const cov = computeCoverage(input, jurisdictions, cdcMap);
const problems = [...cov.problems];
if (!existsSync(file)) problems.push(`COVERAGE.md is absent from ${dir}`);
else if (readFileSync(file, "utf8") !== expected) problems.push("COVERAGE.md differs from the table recomputed from the dataset. Run `npm run check:coverage -- --write` and read the diff.");

const withRecord = cov.tasks.filter((t) => (cov.covered.get(t.task_id)?.size ?? 0) > 0).length;
console.log(`jurisdictions        ${jurisdictions.length} (contract/jurisdictions.json)`);
console.log(`state-varying tasks  ${cov.tasks.length}; with at least one state version ${withRecord}; with none ${cov.tasks.length - withRecord}`);
console.log(`state versions       ${input.versions.length}; state offices ${input.agencies.filter((a) => a.kind === "state_office").length}`);
if (problems.length) {
  for (const p of problems.slice(0, 50)) console.error(`FAIL  ${p}`);
  console.error(`\ncheck:coverage FAILED with ${problems.length} problem(s)`);
  process.exit(1);
}
console.log(`ok    COVERAGE.md equals the recomputed table: ${cov.tasks.length} tasks by ${jurisdictions.length} jurisdictions, every gap named`);
console.log("ok    every state-layer record's jurisdiction is in the contract's list");
console.log("\ncheck:coverage passed");
