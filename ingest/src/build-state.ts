// build:state: add the state layer to dataset/ and rebuild the manifest with all record types.
// It reads the raw caches only. It makes no request. Run it after `npm run build:dataset`.
// Usage: npm run build:state -- [--out DIR]
// It rewrites agencies.jsonl (federal agencies, then state offices), state_versions.jsonl, crawl_ledger.jsonl,
// and manifest.json, and writes state_ledger.jsonl, one crawl log per roster source, and COVERAGE.md.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATASET_DIR, SOURCE_HOME, SOURCE_ID, SOURCE_NAME, type SourceKey, paths } from "./config.ts";
import { loadCdcEventMap, loadJurisdictions, renderCoverage } from "./coverage.ts";
import { buildFromCache } from "./dataset.ts";
import { isoSeconds } from "./fetcher.ts";
import { type Manifest, buildManifest, fileEntry, toJsonl } from "./manifest.ts";
import { checkPoliteness } from "./politeness.ts";
import { buildStateLayer, cacheReader, patchLedger, rosterPages, sourceLog } from "./state-layer.ts";

const argv = process.argv.slice(2);
let outDir = DATASET_DIR;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--out" && argv[i + 1]) outDir = argv[++i]!;
  else {
    console.error(`unknown argument ${argv[i]}. Usage: build:state [--out DIR]`);
    process.exit(2);
  }
}
const stop = (lines: string[]): never => {
  for (const l of lines.slice(0, 80)) console.error(`FAIL  ${l}`);
  console.error(`\nbuild:state FAILED with ${lines.length} problem(s); no file was written`);
  process.exit(1);
};

if (!existsSync(paths.run())) stop(["there is no crawl run in the cache. Run `npm run crawl` first."]);
const run = JSON.parse(readFileSync(paths.run(), "utf8")) as { run_id: string };
const build = buildFromCache(run.run_id);
if (build.pending.length) stop([`the USA.gov crawl is incomplete: ${build.pending.length} in-scope URL(s) have no result`]);
if (build.log.some((e) => e.outcome === "refusal")) stop(["www.usa.gov refused during this run. No dataset is built from a refused crawl (disposition 3)."]);

// The federal files on disk must be the ones this cache gives: the state layer is added to them, not to something else.
const federal = { "tasks.jsonl": toJsonl(build.tasks), "life_events.jsonl": toJsonl(build.life_events) };
for (const [name, want] of Object.entries(federal)) {
  const file = join(outDir, name);
  if (!existsSync(file) || !readFileSync(file).equals(want)) stop([`${name} in ${outDir} is not what the cache gives. Run \`npm run build:dataset\` first.`]);
}

const { read, runIds } = cacheReader();
const state = buildStateLayer(build.tasks, build.ledger, read);
if (state.problems.length) stop(state.problems);

// Every roster host's own crawl log: no refusal, and the politeness rules hold (disposition 17).
const logs: Partial<Record<SourceKey, ReturnType<typeof sourceLog>>> = {};
for (const s of state.sources) {
  const key = s.id as SourceKey;
  const log = sourceLog(key, runIds[key]!);
  const polite = checkPoliteness(log);
  if (log.some((e) => e.outcome === "refusal") || polite.refusals) stop([`${s.id}: the host refused during this run. No record is built from a refused crawl (disposition 3).`]);
  if (polite.problems.length) stop(polite.problems.map((p) => `${s.id}: politeness: ${p}`));
  logs[key] = log;
}

const agencies = [...build.agencies, ...state.offices];
const ledger = patchLedger(build.ledger, state.usaRows);
const data = { "agencies.jsonl": toJsonl(agencies), "state_versions.jsonl": toJsonl(state.versions) };
const files = [
  fileEntry("tasks.jsonl", "task", build.tasks.length, federal["tasks.jsonl"]),
  fileEntry("life_events.jsonl", "life_event", build.life_events.length, federal["life_events.jsonl"]),
  fileEntry("agencies.jsonl", "agency", agencies.length, data["agencies.jsonl"]),
  fileEntry("state_versions.jsonl", "state_version", state.versions.length, data["state_versions.jsonl"]),
];

const roster = new Set(state.sources.map((s) => s.id));
const versionsOf = (id: string | null) => state.versions.filter((v) => (id === null ? !roster.has(v.source_id) : v.source_id === id)).length;
const manifest: Manifest = buildManifest({ ...build, agencies, ledger }, files, isoSeconds(Date.now()));
manifest.counts.state_version = state.versions.length;
const usa = manifest.sources[0]!;
if (usa.id !== SOURCE_ID || usa.source_name !== SOURCE_NAME || usa.home_url !== SOURCE_HOME) stop(["the federal manifest's first source is not usa-gov"]);
usa.records = { task: build.tasks.length, life_event: build.life_events.length, agency: agencies.length, state_version: versionsOf(null) };
for (const s of state.sources) {
  const pages = rosterPages(state.ledger, s.id);
  const sum = pages.parsed + pages.failed + pages.skipped.reduce((a, x) => a + x.count, 0);
  manifest.sources.push({
    id: s.id,
    source_name: s.source_name,
    home_url: s.home_url,
    denominator: s.denominator,
    pages,
    reconciled: sum === s.denominator.count,
    records: { task: 0, life_event: 0, agency: 0, state_version: versionsOf(s.id) },
    last_checked: s.last_checked,
  });
}

for (const [name, buf] of Object.entries(data)) writeFileSync(join(outDir, name), buf);
writeFileSync(join(outDir, "crawl_ledger.jsonl"), toJsonl(ledger));
writeFileSync(join(outDir, "state_ledger.jsonl"), toJsonl(state.ledger));
for (const [key, log] of Object.entries(logs)) writeFileSync(join(outDir, `crawl_log.${key}.jsonl`), toJsonl(log!));
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");
// CRAWL_REPORT.md is the report of the federal pass. Two of its lines speak about the state layer; they are
// rewritten from the records just written, so the report never says the state layer is absent when it is built.
{
  const file = join(outDir, "CRAWL_REPORT.md");
  if (!existsSync(file)) stop([`CRAWL_REPORT.md is absent from ${outDir}. Run \`npm run build:dataset\` first.`]);
  const n = state.versions.length;
  const withBoth = state.versions.filter((v) => v.source_url && v.last_checked).length;
  const offices = state.offices.length;
  const lines = readFileSync(file, "utf8").split("\n");
  const swap = (test: RegExp, next: string[]): void => {
    const at = lines.findIndex((l) => test.test(l));
    if (at === -1) stop([`CRAWL_REPORT.md has no line matching ${test}; the state-layer lines cannot be brought up to date`]);
    let end = at + 1;
    while (end < lines.length && /^\| (agency \(state office\)|state_version) \|/.test(lines[end]!)) end += 1;
    lines.splice(at, end - at, ...next);
  };
  swap(/^`\/states\/` pages and State Office pages are fetched in this pass and cached\./, [
    "`/states/` pages and State Office pages are fetched in this pass and cached. `npm run build:state` reads them for the state layer and marks them parsed in `crawl_ledger.jsonl`. The bucket counts in this report describe the federal pass, before that step. The state layer's sources, records, and gaps are in `COVERAGE.md`.",
  ]);
  swap(/^\| (agency \(state office\)|state_version) \|/, [
    `| agency (state office) | ${offices} | ${state.offices.filter((o) => o.source_url && o.last_checked).length} |`,
    `| state_version | ${n} | ${withBoth} |`,
  ]);
  writeFileSync(file, lines.join("\n"));
}
// The coverage report is written last, from the records just written (disposition 16).
writeFileSync(join(outDir, "COVERAGE.md"), renderCoverage({ tasks: build.tasks, versions: state.versions, agencies, ledger, stateLedger: state.ledger }, loadJurisdictions(), loadCdcEventMap()));

console.log(`dataset ${manifest.dataset_version} written to ${outDir}`);
console.log(`records  task ${manifest.counts.task}, life_event ${manifest.counts.life_event}, agency ${manifest.counts.agency} (${manifest.agency_by_kind.state_office} state offices), state_version ${manifest.counts.state_version}`);
for (const s of manifest.sources) {
  console.log(`source   ${s.id}: ${s.denominator.count} (${s.denominator.basis}) = parsed ${s.pages.parsed} + skipped ${s.pages.skipped.reduce((a, x) => a + x.count, 0)} + failed ${s.pages.failed}; reconciled ${s.reconciled}; state versions ${s.records.state_version}`);
}
for (const [k, n] of Object.entries(state.census).sort()) console.log(`census   ${k}: ${n}`);
