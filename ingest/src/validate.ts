// validate:dataset: the fidelity check for dataset/ (disposition 7). It runs on a fresh clone: it reads only
// the repository. With --verify-cache it also rebuilds every record from the raw cache and compares.
// Usage: npm run validate:dataset -- --layer federal [--dir DIR] [--verify-cache]
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { censusProblems } from "./agency-check.ts";
import { DATASET_DIR, MAX_REQUESTS_PER_RUN, SITEMAP_URL, paths } from "./config.ts";
import { type LedgerRow, buildFromCache, compileSchema, schemaErrors } from "./dataset.ts";
import type { LogEntry } from "./fetcher.ts";
import { CONTROL_CHARS } from "./html.ts";
import { checkContractLock, loadMapping } from "./mapping.ts";
import { type Manifest, skippedGroups } from "./manifest.ts";
import type { AgencyRecord } from "./parse-agency.ts";
import type { LifeEventRecord } from "./parse-life-event.ts";
import { type TaskRecord, mapFields, responsibleAgencies, stateRouting } from "./parse-task.ts";
import { checkPoliteness } from "./politeness.ts";
import { isAllowed, pathOf } from "./robots.ts";
import { parseSitemap, scopeOf } from "./sitemap.ts";

const LAYERS = ["federal"];
const argv = process.argv.slice(2);
let layer: string | null = null;
let dir = DATASET_DIR;
let verifyCache = false;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]!;
  if (a === "--layer" && argv[i + 1]) layer = argv[++i]!;
  else if (a.startsWith("--layer=")) layer = a.slice(8);
  else if (a === "--dir" && argv[i + 1]) dir = argv[++i]!;
  else if (a === "--verify-cache") verifyCache = true;
  else {
    console.error(`unknown argument ${a}. Usage: validate:dataset --layer federal [--dir DIR] [--verify-cache]`);
    process.exit(2);
  }
}
if (!layer || !LAYERS.includes(layer)) {
  console.error(`--layer is required. Accepted values: ${LAYERS.join(", ")}. Got: ${layer ?? "(none)"}.`);
  process.exit(2);
}

const problems: string[] = [];
const passed: string[] = [];
const fail = (m: string) => problems.push(m);
const ok = (m: string) => passed.push(m);
const before = () => problems.length;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function finish(): never {
  for (const p of passed) console.log(`ok    ${p}`);
  if (problems.length) {
    for (const p of problems.slice(0, 80)) console.error(`FAIL  ${p}`);
    console.error(`\nvalidate:dataset --layer ${layer} FAILED with ${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log(`\nvalidate:dataset --layer ${layer} passed`);
  process.exit(0);
}

const need = ["tasks.jsonl", "life_events.jsonl", "agencies.jsonl", "state_versions.jsonl", "manifest.json", "crawl_ledger.jsonl", "crawl_log.jsonl", "sitemap.xml", "CRAWL_REPORT.md"];
for (const f of need) if (!existsSync(join(dir, f))) fail(`${f} is absent from ${dir}`);
if (problems.length) finish();

const raw = (f: string) => readFileSync(join(dir, f));
function lines<T>(f: string): T[] {
  const out: T[] = [];
  raw(f)
    .toString("utf8")
    .split("\n")
    .forEach((l, i) => {
      if (!l.trim()) return;
      try {
        out.push(JSON.parse(l) as T);
      } catch {
        fail(`${f} line ${i + 1}: not JSON`);
      }
    });
  return out;
}

// ---------------------------------------------------------------- 1. commitment C-1
const lockProblems = checkContractLock();
if (lockProblems.length) lockProblems.forEach((p) => fail(`C-1: ${p}`));
else ok("commitment C-1: every file under contract/ matches CONTRACT.lock.json");
const mapping = loadMapping();

// ---------------------------------------------------------------- 2. records against the contract schemas
const tasks = lines<TaskRecord>("tasks.jsonl");
const lifeEvents = lines<LifeEventRecord>("life_events.jsonl");
const agencies = lines<AgencyRecord>("agencies.jsonl");
const stateVersions = lines<{ id: string }>("state_versions.jsonl");
const sets: { type: "task" | "life_event" | "agency"; file: string; schema: string; records: { id: string; source_url?: string; last_checked?: string }[] }[] = [
  { type: "task", file: "tasks.jsonl", schema: "task.schema.json", records: tasks },
  { type: "life_event", file: "life_events.jsonl", schema: "life_event.schema.json", records: lifeEvents },
  { type: "agency", file: "agencies.jsonl", schema: "agency.schema.json", records: agencies },
];
const hasControl = (v: unknown): boolean =>
  typeof v === "string" ? CONTROL_CHARS.test(v) : Array.isArray(v) ? v.some(hasControl) : v !== null && typeof v === "object" ? Object.values(v).some(hasControl) : false;
for (const s of sets) {
  const at = before();
  const validate = compileSchema(s.schema);
  const seen = new Set<string>();
  for (const r of s.records) {
    if (!validate(r)) fail(`${s.file} ${r.id}: ${schemaErrors(validate)}`);
    if (seen.has(r.id)) fail(`${s.file}: duplicate id ${r.id}`);
    seen.add(r.id);
    if (!r.source_url || !r.last_checked) fail(`${s.file} ${r.id}: missing source_url or last_checked (disposition 23)`);
    if (hasControl(r)) fail(`${s.file} ${r.id}: control characters in a string (disposition 8)`);
  }
  if (!s.records.length) fail(`${s.file}: no records`);
  if (before() === at) ok(`${s.file}: ${s.records.length} records fit contract/schemas/${s.schema}; every record has source_url and last_checked`);
}

// ---------------------------------------------------------------- 3. layer
{
  const at = before();
  if (stateVersions.length) fail(`state_versions.jsonl holds ${stateVersions.length} record(s); the federal layer holds none`);
  for (const a of agencies) if (a.kind !== "federal_agency") fail(`agencies.jsonl ${a.id}: kind ${a.kind} is not part of the federal layer`);
  if (before() === at) ok("layer federal: tasks, life events, and federal agencies only; no state-layer record");
}

// ---------------------------------------------------------------- 4. cross-record integrity (the contract validator's rules)
{
  const at = before();
  const taskIds = new Set(tasks.map((t) => t.id));
  const agencyIds = new Set(agencies.map((a) => a.id));
  for (const t of tasks) {
    const fields = mapFields(t.sections, mapping);
    for (const f of Object.keys(mapping.task_field_heading_patterns)) {
      const actual = (t as unknown as Record<string, unknown>)[f];
      if (!same(actual ?? null, fields[f] ?? null)) fail(`task ${t.id}: ${f} is ${JSON.stringify(actual)}, mapping.json gives ${JSON.stringify(fields[f])}`);
    }
    for (const a of t.responsible_agency ?? []) if (!agencyIds.has(a.agency_id)) fail(`task ${t.id}: responsible_agency ${a.agency_id} is not an agency record`);
    if (!same(t.responsible_agency, responsibleAgencies(t.sections, agencies))) fail(`task ${t.id}: responsible_agency differs from the mapping.json rule`);
    const { routes, text } = stateRouting(t.sections, mapping);
    if (!same(t.state_routing, routes)) fail(`task ${t.id}: state_routing differs from the mapping.json rules`);
    const basis = [...(routes.length ? ["state_link"] : []), ...(text ? ["state_text"] : [])];
    if (!same(t.varies_by_state_basis, basis) || t.varies_by_state !== basis.length > 0) fail(`task ${t.id}: varies_by_state differs from the mapping.json rule`);
    for (const r of t.state_routing) if (r.section_index >= t.sections.length) fail(`task ${t.id}: state_routing section_index out of range`);
    if (t.source_url !== `https://www.usa.gov/${t.id}`) fail(`task ${t.id}: id is not the source URL path`);
  }
  for (const le of lifeEvents) {
    const expected: string[] = [];
    le.members.forEach((m, i) => {
      if (m.position !== i + 1) fail(`life_event ${le.id}: member positions are not 1..n in order`);
      const ids = m.kind === "task" ? [m.task_id!] : m.children.filter((c) => c.kind === "task").map((c) => c.task_id!);
      for (const id of ids) if (!expected.includes(id)) expected.push(id);
    });
    if (!same(expected, le.task_ids)) fail(`life_event ${le.id}: task_ids does not follow members order`);
    for (const id of le.task_ids) if (!taskIds.has(id)) fail(`life_event ${le.id}: task ${id} is not a task record`);
    if (le.source_url !== `https://www.usa.gov/${le.id}`) fail(`life_event ${le.id}: id is not the source URL path`);
  }
  for (const a of agencies) if (a.source_url !== `https://www.usa.gov/agencies/${a.id}`) fail(`agency ${a.id}: id is not derived from the source URL path`);
  if (before() === at) ok("cross-record references, ID derivation, field mapping, state routing, and responsible agencies agree with contract/mapping.json");
}

// ---------------------------------------------------------------- 5. manifest
const manifest = JSON.parse(raw("manifest.json").toString("utf8")) as Manifest;
{
  const at = before();
  const validate = compileSchema("manifest.schema.json");
  if (!validate(manifest)) fail(`manifest.json: ${schemaErrors(validate)}`);
  else {
    if (manifest.dataset_kind !== "production") fail("manifest.json: dataset_kind is not production");
    const counts: Record<string, number> = { task: tasks.length, life_event: lifeEvents.length, agency: agencies.length, state_version: stateVersions.length };
    const fileOf: Record<string, string> = { task: "tasks.jsonl", life_event: "life_events.jsonl", agency: "agencies.jsonl", state_version: "state_versions.jsonl" };
    for (const [type, n] of Object.entries(counts)) {
      if ((manifest.counts as Record<string, number>)[type] !== n) fail(`manifest.json: counts.${type} is ${(manifest.counts as Record<string, number>)[type]}, the file holds ${n}`);
      const f = manifest.files.find((x) => x.record_type === type);
      const data = raw(fileOf[type]!);
      if (!f || f.path !== fileOf[type]) fail(`manifest.json: no file entry for ${type}`);
      else {
        if (f.records !== n) fail(`manifest.json: ${f.path} records is ${f.records}, the file holds ${n}`);
        if (f.bytes !== data.length) fail(`manifest.json: ${f.path} bytes differ`);
        if (f.sha256 !== sha(data)) fail(`manifest.json: ${f.path} sha256 differs`);
      }
      const bySource = manifest.sources.reduce((s, x) => s + (x.records as Record<string, number>)[type]!, 0);
      if (bySource !== n) fail(`manifest.json: per-source ${type} records sum to ${bySource}, the file holds ${n}`);
    }
    if (manifest.files.length !== 4) fail("manifest.json: files does not list exactly the four dataset files");
    const kinds = { federal_agency: agencies.filter((a) => a.kind === "federal_agency").length, state_office: agencies.filter((a) => a.kind === "state_office").length };
    if (!same(kinds, manifest.agency_by_kind)) fail("manifest.json: agency_by_kind differs from the file");
    if (manifest.dataset_version !== manifest.generated_at.slice(0, 10)) fail("manifest.json: dataset_version is not the UTC date of generated_at");
    if (manifest.sources.length !== 1 || manifest.sources[0]!.id !== "usa-gov") fail("manifest.json: the federal layer has exactly one source, usa-gov");
    for (const s of manifest.sources) {
      const sum = s.pages.parsed + s.pages.failed + s.pages.skipped.reduce((a, x) => a + x.count, 0);
      if (s.reconciled !== (sum === s.denominator.count)) fail(`manifest.json: source ${s.id} reconciled flag disagrees with its arithmetic`);
      if (!s.reconciled) fail(`manifest.json: source ${s.id} is not reconciled (${sum} accounted for, denominator ${s.denominator.count})`);
      if (s.denominator.basis !== "sitemap_urls") fail(`manifest.json: source ${s.id} denominator basis is ${s.denominator.basis}, not sitemap_urls`);
      if (!mapping.sources.find((m) => m.id === s.id && m.source_name === s.source_name && m.home_url === s.home_url)) fail(`manifest.json: source ${s.id} is not in contract/mapping.json sources`);
    }
  }
  if (before() === at) ok("manifest.json fits the contract schema; counts, bytes, hashes, and reconciliation are recomputed and agree");
}

// ---------------------------------------------------------------- 6. every sitemap URL is in exactly one bucket
const ledger = lines<LedgerRow>("crawl_ledger.jsonl");
const log = lines<LogEntry>("crawl_log.jsonl");
{
  const at = before();
  const sitemapRaw = raw("sitemap.xml");
  const locs = parseSitemap(sitemapRaw.toString("utf8"));
  const src = manifest.sources[0]!;
  if (src.denominator.count !== locs.length) fail(`denominator is ${src.denominator.count}; dataset/sitemap.xml holds ${locs.length} <loc> entries`);
  if (!src.denominator.evidence.includes(sha(sitemapRaw))) fail("the manifest's denominator evidence does not name the SHA-256 of dataset/sitemap.xml");
  const smLog = log.find((e) => e.kind === "sitemap" && e.url === SITEMAP_URL && e.outcome === "ok");
  if (!smLog) fail("crawl_log.jsonl holds no successful sitemap fetch");
  else if (smLog.sha256 !== sha(sitemapRaw)) fail("dataset/sitemap.xml is not the sitemap the crawl log recorded (SHA-256 differs)");

  const BUCKETS = ["parsed", "fetched", "skipped", "failed"];
  const want = new Map<string, number>();
  for (const u of locs) want.set(u, (want.get(u) ?? 0) + 1);
  const got = new Map<string, number>();
  for (const r of ledger) {
    got.set(r.url, (got.get(r.url) ?? 0) + 1);
    if (!BUCKETS.includes(r.bucket)) fail(`ledger ${r.url}: unknown bucket ${r.bucket}`);
    if (r.bucket !== "parsed" && !r.reason) fail(`ledger ${r.url}: bucket ${r.bucket} has no reason`);
    if (/^pending/.test(r.reason ?? "")) fail(`ledger ${r.url}: the crawl was incomplete when this dataset was built`);
  }
  for (const [u, n] of want) {
    const g = got.get(u) ?? 0;
    if (g === 0) fail(`sitemap URL ${u} is in no bucket`);
    else if (g !== n) fail(`sitemap URL ${u} is in ${g} bucket rows; the sitemap lists it ${n} time(s)`);
  }
  for (const u of got.keys()) if (!want.has(u)) fail(`ledger URL ${u} is not in the sitemap`);
  if (ledger.length !== locs.length) fail(`the ledger holds ${ledger.length} rows; the sitemap holds ${locs.length} entries`);

  const n = (b: string) => ledger.filter((r) => r.bucket === b).length;
  if (src.pages.parsed !== n("parsed")) fail(`manifest parsed is ${src.pages.parsed}; the ledger holds ${n("parsed")}`);
  if (src.pages.failed !== n("failed")) fail(`manifest failed is ${src.pages.failed}; the ledger holds ${n("failed")}`);
  if (!same(src.pages.skipped, skippedGroups(ledger))) fail("manifest skipped groups differ from the ledger");

  // Scope: a skipped URL really is out of scope, and an in-scope URL really was requested.
  const robots = [...log].reverse().find((e) => e.kind === "robots" && e.robots)?.robots;
  if (!robots) fail("crawl_log.jsonl holds no usable robots.txt fetch");
  const requested = new Map<string, LogEntry>();
  for (const e of log) if (e.kind === "page" && e.outcome !== "transient") requested.set(e.url, e);
  const lastTry = new Map<string, LogEntry>();
  for (const e of log) if (e.kind === "page") lastTry.set(e.url, e);
  const firstSeen = new Set<string>();
  for (const r of ledger) {
    const repeat = firstSeen.has(r.url);
    firstSeen.add(r.url);
    const scope = scopeOf(r.url);
    const inScope = scope.fetch && robots !== undefined && isAllowed(robots, pathOf(r.url)) && !repeat;
    const e = requested.get(r.url) ?? lastTry.get(r.url);
    if (!inScope) {
      if (r.bucket !== "skipped") fail(`ledger ${r.url}: out of scope and in bucket ${r.bucket}`);
      if (e) fail(`ledger ${r.url}: out of scope and requested (seq ${e.seq})`);
      continue;
    }
    if (r.bucket === "skipped") fail(`ledger ${r.url}: in scope and skipped (${r.reason})`);
    if (!e) {
      fail(`ledger ${r.url}: in scope and never requested`);
      continue;
    }
    if (r.bucket === "parsed" || r.bucket === "fetched") {
      if (e.outcome !== "ok" && e.outcome !== "not_modified") fail(`ledger ${r.url}: bucket ${r.bucket}, and the log outcome is ${e.outcome}`);
      if (e.outcome === "ok" && e.sha256 !== r.sha256) fail(`ledger ${r.url}: body SHA-256 differs from the crawl log`);
      if (r.fetched_at !== e.ended_at.replace(/\.\d{3}Z$/, "Z")) fail(`ledger ${r.url}: fetched_at differs from the crawl log`);
    }
  }
  if (before() === at) ok(`sitemap reconciliation: ${locs.length} sitemap entries = ${n("parsed")} parsed + ${n("fetched")} fetched + ${n("skipped")} skipped + ${n("failed")} failed, each in exactly one bucket`);
}

// ---------------------------------------------------------------- 7. provenance: records and ledger agree
{
  const at = before();
  const byUrl = new Map(ledger.filter((r) => r.bucket === "parsed").map((r) => [r.url, r]));
  const used = new Set<string>();
  for (const s of sets) {
    for (const r of s.records) {
      const row = byUrl.get(r.source_url!);
      if (!row) {
        fail(`${s.file} ${r.id}: source_url is not a parsed sitemap URL`);
        continue;
      }
      used.add(row.url);
      if (row.record_type !== s.type || row.record_id !== r.id) fail(`${s.file} ${r.id}: the ledger names ${row.record_type} ${row.record_id} for this URL`);
      if (row.fetched_at !== r.last_checked) fail(`${s.file} ${r.id}: last_checked differs from the fetch time in the ledger`);
    }
  }
  for (const u of byUrl.keys()) if (!used.has(u)) fail(`ledger ${u}: parsed, and no record has this source_url`);
  const times = ledger.map((r) => r.fetched_at).filter((t): t is string => Boolean(t)).sort();
  if (times.length && manifest.sources[0]!.last_checked !== times[times.length - 1]) fail("manifest source last_checked is not the latest fetch time");
  if (before() === at) ok("provenance: every record maps to one parsed sitemap URL, and its last_checked is that URL's fetch time");
}

// ---------------------------------------------------------------- 8. crawl log
{
  const at = before();
  const polite = checkPoliteness(log);
  for (const p of polite.problems.slice(0, 20)) fail(`politeness: ${p}`);
  if (polite.refusals) fail("the crawl log holds a refusal; no dataset ships from a refused crawl (disposition 3)");
  if (polite.hosts.some((h) => h !== "www.usa.gov")) fail(`the crawl contacted a host other than www.usa.gov: ${polite.hosts.join(", ")}`);
  if (new Set(log.map((e) => e.run_id)).size !== 1) fail("crawl_log.jsonl holds more than one run");
  if (log.length > MAX_REQUESTS_PER_RUN) fail(`the run made ${log.length} requests; the ceiling is ${MAX_REQUESTS_PER_RUN}`);
  if (before() === at) ok(`crawl log: ${polite.requests} requests to www.usa.gov, shortest same-host gap ${polite.min_gap_s?.toFixed(3)}s against a ${polite.required_delay_s}s delay, no refusal, no repeat`);
}

// ---------------------------------------------------------------- 9. optional: rebuild from the raw cache
if (verifyCache) {
  const at = before();
  if (!existsSync(paths.run())) fail("--verify-cache: there is no raw cache on this machine");
  else {
    const run = JSON.parse(readFileSync(paths.run(), "utf8")) as { run_id: string };
    const rebuilt = buildFromCache(run.run_id);
    const cmp = (name: string, a: { id: string }[], b: { id: string }[]) => {
      if (a.length !== b.length) fail(`--verify-cache: ${name} holds ${a.length} records; the cache gives ${b.length}`);
      const m = new Map(b.map((r) => [r.id, r]));
      for (const r of a) if (!same(r, m.get(r.id))) fail(`--verify-cache: ${name} ${r.id} differs from a fresh parse of its cached page`);
    };
    cmp("tasks.jsonl", tasks, rebuilt.tasks);
    cmp("life_events.jsonl", lifeEvents, rebuilt.life_events);
    cmp("agencies.jsonl", agencies, rebuilt.agencies);
    if (!same(ledger, rebuilt.ledger)) fail("--verify-cache: crawl_ledger.jsonl differs from the ledger the cache gives");
    // Equal to a fresh parse proves nothing about a field the parser never reads. This check reads the page.
    for (const p of censusProblems(rebuilt.census.agency_check)) fail(`--verify-cache: page-to-record: ${p}`);
    const ac = rebuilt.census.agency_check;
    if (before() === at) ok(`--verify-cache: page-to-record: every field element on ${ac.pages} cached agency pages (${Object.values(ac.elements).reduce((a, n) => a + n, 0)} elements) has a parser rule, and no text or link URL is missing from its record; counted contract forms: first Contact link held by URL and not by link text in ${ac.contract_form["contact-link"] ?? 0} record(s), city held without the printed comma in ${ac.contract_form["city"] ?? 0} record(s)`);
    if (before() === at) ok(`--verify-cache: all ${tasks.length + lifeEvents.length + agencies.length} records equal a fresh parse of their cached raw pages`);
  }
}

finish();
