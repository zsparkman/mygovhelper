// validate:dataset: the fidelity check for dataset/ (disposition 7). It runs on a fresh clone: it reads only
// the repository. With --verify-cache it also rebuilds every record from the raw cache and compares.
// Usage: npm run validate:dataset -- [--layer all|federal] [--dir DIR] [--verify-cache]
//   --layer all      (default) the whole dataset: the federal layer and the state layer.
//   --layer federal  a dataset that `build:dataset` wrote and `build:state` has not touched.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { censusProblems } from "./agency-check.ts";
import { DATASET_DIR, MAX_REQUESTS_PER_RUN, SITEMAP_URL, SOURCE_HOSTS, type SourceKey, paths } from "./config.ts";
import { CDC_ID, MEDICAID_ID, computeCoverage, loadCdcEventMap, loadJurisdictions, renderCoverage } from "./coverage.ts";
import { type LedgerRow, buildFromCache, compileSchema, schemaErrors } from "./dataset.ts";
import type { LogEntry } from "./fetcher.ts";
import { CONTROL_CHARS } from "./html.ts";
import { checkContractLock, loadMapping } from "./mapping.ts";
import { type Manifest, skippedGroups } from "./manifest.ts";
import type { AgencyRecord } from "./parse-agency.ts";
import type { LifeEventRecord } from "./parse-life-event.ts";
import { type TaskRecord, mapFields, responsibleAgencies, stateRouting } from "./parse-task.ts";
import { checkPoliteness } from "./politeness.ts";
import { stateOfficeProseProblems, stateVersionProseProblems } from "./prose-guard.ts";
import { isAllowed, pathOf } from "./robots.ts";
import { parseSitemap, scopeOf } from "./sitemap.ts";
import { type StateLedgerRow, type StateVersion, buildStateLayer, cacheReader, holdsAFact, patchLedger, rosterPages } from "./state-layer.ts";

const LAYERS = ["all", "federal"];
const argv = process.argv.slice(2);
let layer: string = "all";
let dir = DATASET_DIR;
let verifyCache = false;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]!;
  if (a === "--layer" && argv[i + 1]) layer = argv[++i]!;
  else if (a.startsWith("--layer=")) layer = a.slice(8);
  else if (a === "--dir" && argv[i + 1]) dir = argv[++i]!;
  else if (a === "--verify-cache") verifyCache = true;
  else {
    console.error(`unknown argument ${a}. Usage: validate:dataset [--layer all|federal] [--dir DIR] [--verify-cache]`);
    process.exit(2);
  }
}
if (!LAYERS.includes(layer)) {
  console.error(`--layer accepts: ${LAYERS.join(", ")}. Got: ${layer}.`);
  process.exit(2);
}
const ALL = layer === "all";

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
if (ALL) need.push("state_ledger.jsonl", "COVERAGE.md");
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
const stateVersions = lines<StateVersion>("state_versions.jsonl");
const federalAgencies = agencies.filter((a) => a.kind === "federal_agency");
const stateOffices = agencies.filter((a) => a.kind === "state_office");
const stateLedger = ALL ? lines<StateLedgerRow>("state_ledger.jsonl") : [];
const sets: { type: "task" | "life_event" | "agency" | "state_version"; file: string; schema: string; records: { id: string; source_url?: string; last_checked?: string }[] }[] = [
  { type: "task", file: "tasks.jsonl", schema: "task.schema.json", records: tasks },
  { type: "life_event", file: "life_events.jsonl", schema: "life_event.schema.json", records: lifeEvents },
  { type: "agency", file: "agencies.jsonl", schema: "agency.schema.json", records: agencies },
];
if (ALL) sets.push({ type: "state_version", file: "state_versions.jsonl", schema: "state_version.schema.json", records: stateVersions });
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
if (!ALL) {
  const at = before();
  if (stateVersions.length) fail(`state_versions.jsonl holds ${stateVersions.length} record(s); the federal layer holds none`);
  for (const a of agencies) if (a.kind !== "federal_agency") fail(`agencies.jsonl ${a.id}: kind ${a.kind} is not part of the federal layer`);
  if (before() === at) ok("layer federal: tasks, life events, and federal agencies only; no state-layer record");
} else {
  const jurisdictions = loadJurisdictions();
  const nameOf = new Map(jurisdictions.map((j) => [j.code, j.name]));
  const cdcMap = loadCdcEventMap();
  const roster = new Map(mapping.sources.filter((m) => m.id !== "usa-gov").map((m) => [m.id, m]));

  // 3a. state versions: identity, licence, and source
  {
    const at = before();
    const taskIds = new Set(tasks.map((t) => t.id));
    const coverageInput = { tasks, versions: stateVersions, agencies, ledger: lines<LedgerRow>("crawl_ledger.jsonl"), stateLedger };
    for (const p of computeCoverage(coverageInput, jurisdictions, cdcMap).problems) fail(p);
    for (const v of stateVersions) {
      if (v.id !== `${v.task_id}.${v.jurisdiction}.${v.source_id}`) fail(`state_version ${v.id}: id is not task.jurisdiction.source`);
      if (!taskIds.has(v.task_id)) fail(`state_version ${v.id}: task ${v.task_id} is not a task record`);
      if (nameOf.get(v.jurisdiction) !== v.jurisdiction_name) fail(`state_version ${v.id}: jurisdiction_name differs from contract/jurisdictions.json`);
      const src = roster.get(v.source_id);
      if (src) {
        if (v.source_name !== src.source_name) fail(`state_version ${v.id}: source_name is not the contract's name for ${v.source_id}`);
        if (v.source_id === MEDICAID_ID && v.source_url !== src.home_url) fail(`state_version ${v.id}: source_url is not the rostered page`);
        if (v.source_id === CDC_ID && !/^https:\/\/www\.cdc\.gov\/nchs\/w2w\/[a-z_]+\.htm$/.test(v.source_url)) fail(`state_version ${v.id}: source_url is not a page of the rostered CDC directory`);
        if (v.source_id === CDC_ID && cdcMap[Object.keys(cdcMap).find((k) => cdcMap[k] === v.task_id) ?? ""] !== v.task_id) fail(`state_version ${v.id}: contract/mapping.json maps no CDC event to this task`);
      } else {
        if (v.source_name !== "USA.gov") fail(`state_version ${v.id}: source ${v.source_id} is not a roster source, and its source_name is not USA.gov`);
        if (v.source_url !== `https://www.usa.gov/${v.source_id}`) fail(`state_version ${v.id}: source_id is not the path of its USA.gov directory page`);
      }
      // Disposition 9: a gap is the absence of a record, never a record that states nothing.
      if (!holdsAFact(v)) fail(`state_version ${v.id}: the record states no fact; a gap is never written as a record`);
    }
    if (before() === at) ok(`state versions: ${stateVersions.length} records; every ID, task, jurisdiction, and source agrees with the contract and with the task's own state routing`);
  }

  // 3b. state offices
  {
    const at = before();
    const pageCode = new Map<string, string>();
    const codePage = new Map<string, string>();
    for (const a of stateOffices) {
      const m = /^https:\/\/www\.usa\.gov\/states\/([a-z0-9-]+)$/.exec(a.source_url);
      if (!m) {
        fail(`agency ${a.id}: source_url is not a USA.gov /states/ page`);
        continue;
      }
      if (a.id !== `states/${m[1]}/${a.office_type}`) fail(`agency ${a.id}: id is not states/{state slug}/{office type}`);
      if (!a.jurisdiction || !nameOf.has(a.jurisdiction)) fail(`agency ${a.id}: jurisdiction is not in contract/jurisdictions.json`);
      else {
        if ((pageCode.get(a.source_url) ?? a.jurisdiction) !== a.jurisdiction) fail(`agency ${a.id}: its page holds offices of two jurisdictions`);
        if ((codePage.get(a.jurisdiction) ?? a.source_url) !== a.source_url) fail(`agency ${a.id}: two pages give offices for ${a.jurisdiction}`);
        pageCode.set(a.source_url, a.jurisdiction);
        codePage.set(a.jurisdiction, a.source_url);
      }
      if (a.source_name !== "USA.gov") fail(`agency ${a.id}: source_name is not USA.gov`);
    }
    if (before() === at) ok(`state offices: ${stateOffices.length} records from ${pageCode.size} /states/ pages; every ID follows states/{state slug}/{office type} and every page maps to one contract jurisdiction`);
  }

  // 3c. prose guard (disposition 22)
  {
    const at = before();
    for (const v of stateVersions) for (const p of stateVersionProseProblems(v)) fail(`prose guard: state_version ${v.id}: ${p}`);
    for (const a of stateOffices) for (const p of stateOfficeProseProblems(a)) fail(`prose guard: agency ${a.id}: ${p}`);
    if (before() === at) ok("prose guard: no state-layer string is past the contract's limit, no note holds more than one sentence, and no state office holds free text");
  }

  // 3d. coverage report
  {
    const at = before();
    const expected = renderCoverage({ tasks, versions: stateVersions, agencies, ledger: lines<LedgerRow>("crawl_ledger.jsonl"), stateLedger }, jurisdictions, cdcMap);
    if (raw("COVERAGE.md").toString("utf8") !== expected) fail("COVERAGE.md differs from the table recomputed from the dataset. Run `npm run check:coverage -- --write`.");
    if (before() === at) ok(`COVERAGE.md equals the coverage table recomputed for ${jurisdictions.length} jurisdictions`);
  }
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
    // The rule is applied to federal agency records: a task's responsible agency is never a state office.
    if (!same(t.responsible_agency, responsibleAgencies(t.sections, federalAgencies))) fail(`task ${t.id}: responsible_agency differs from the mapping.json rule`);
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
  for (const a of federalAgencies) if (a.source_url !== `https://www.usa.gov/agencies/${a.id}`) fail(`agency ${a.id}: id is not derived from the source URL path`);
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
    if (manifest.dataset_version.replace(/\.[0-9]+$/, "") !== manifest.generated_at.slice(0, 10)) fail("manifest.json: dataset_version is not the UTC date of generated_at, with or without a same-day sequence number");
    if (manifest.sources[0]!.id !== "usa-gov") fail("manifest.json: the first source is not usa-gov");
    if (!ALL && manifest.sources.length !== 1) fail("manifest.json: the federal layer has exactly one source, usa-gov");
    if (new Set(manifest.sources.map((s) => s.id)).size !== manifest.sources.length) fail("manifest.json: a source is listed twice");
    if (ALL) {
      const rosterIds = new Set(manifest.sources.slice(1).map((s) => s.id));
      for (const s of manifest.sources) {
        const mine = stateVersions.filter((v) => (s.id === "usa-gov" ? !rosterIds.has(v.source_id) : v.source_id === s.id)).length;
        if (s.records.state_version !== mine) fail(`manifest.json: source ${s.id} records.state_version is ${s.records.state_version}; the file holds ${mine}`);
        if (s.id === "usa-gov") continue;
        if (!(s.id in SOURCE_HOSTS)) fail(`manifest.json: source ${s.id} is not on the roster in ingest/src/config.ts`);
        const rows = stateLedger.filter((r) => r.source_id === s.id);
        if (s.denominator.count !== rows.length) fail(`manifest.json: source ${s.id} denominator is ${s.denominator.count}; state_ledger.jsonl holds ${rows.length} rows for it`);
        if (!same(s.pages, rosterPages(stateLedger, s.id))) fail(`manifest.json: source ${s.id} pages differ from state_ledger.jsonl`);
        if (s.records.task || s.records.life_event || s.records.agency) fail(`manifest.json: roster source ${s.id} claims a record type it does not produce`);
        const times = rows.map((r) => r.fetched_at).filter((t): t is string => Boolean(t)).sort();
        if (times.length && s.last_checked < times[times.length - 1]!) fail(`manifest.json: source ${s.id} last_checked is earlier than its latest fetch`);
      }
      for (const id of new Set(stateLedger.map((r) => r.source_id))) {
        if (id in SOURCE_HOSTS && id !== "usa-gov" && !rosterIds.has(id)) fail(`state_ledger.jsonl: roster source ${id} is not in the manifest`);
      }
    }
    for (const s of manifest.sources) {
      const sum = s.pages.parsed + s.pages.failed + s.pages.skipped.reduce((a, x) => a + x.count, 0);
      if (s.reconciled !== (sum === s.denominator.count)) fail(`manifest.json: source ${s.id} reconciled flag disagrees with its arithmetic`);
      if (!s.reconciled) fail(`manifest.json: source ${s.id} is not reconciled (${sum} accounted for, denominator ${s.denominator.count})`);
      const basis = s.id === "usa-gov" ? "sitemap_urls" : s.id === CDC_ID ? "directory_index_links" : s.id === MEDICAID_ID ? "page_state_blocks" : null;
      if (s.denominator.basis !== basis) fail(`manifest.json: source ${s.id} denominator basis is ${s.denominator.basis}, not ${basis}`);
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
  // A state-layer row is one page that gives many records: record_id is null and `records` counts them.
  const perPage = new Map<string, number>();
  const rosterIds = new Set(manifest.sources.slice(1).map((x) => x.id));
  for (const s of sets) {
    for (const r of s.records) {
      if (s.type === "state_version" && rosterIds.has((r as StateVersion).source_id)) continue;
      const row = byUrl.get(r.source_url!);
      if (!row) {
        fail(`${s.file} ${r.id}: source_url is not a parsed sitemap URL`);
        continue;
      }
      used.add(row.url);
      if (row.record_id === null && ALL) {
        if (row.record_type !== s.type) fail(`${s.file} ${r.id}: the ledger names ${row.record_type} for this URL`);
        perPage.set(row.url, (perPage.get(row.url) ?? 0) + 1);
      } else if (row.record_type !== s.type || row.record_id !== r.id) fail(`${s.file} ${r.id}: the ledger names ${row.record_type} ${row.record_id} for this URL`);
      if (row.fetched_at !== r.last_checked) fail(`${s.file} ${r.id}: last_checked differs from the fetch time in the ledger`);
    }
  }
  for (const [u, row] of byUrl) {
    if (!used.has(u)) fail(`ledger ${u}: parsed, and no record has this source_url`);
    else if (row.record_id === null && row.records !== perPage.get(u)) fail(`ledger ${u}: records is ${row.records}; ${perPage.get(u) ?? 0} record(s) name this page`);
  }
  if (ALL) {
    // Roster and directory units: every state version maps to one parsed unit of state_ledger.jsonl.
    const unitKey = (source: string, url: string, code: string | null) => `${source} ${url} ${source === CDC_ID ? "" : code}`;
    const units = new Map<string, StateLedgerRow>();
    for (const r of stateLedger) if (r.bucket === "parsed") units.set(unitKey(r.source_id, r.url, r.jurisdiction), r);
    const made = new Map<string, number>();
    for (const v of stateVersions) {
      const key = unitKey(v.source_id, v.source_url, v.jurisdiction);
      const unit = units.get(key);
      if (!unit) {
        fail(`state_versions.jsonl ${v.id}: no parsed unit in state_ledger.jsonl gives this record`);
        continue;
      }
      if (unit.jurisdiction !== v.jurisdiction) fail(`state_versions.jsonl ${v.id}: state_ledger.jsonl gives its page to ${unit.jurisdiction}`);
      if (unit.fetched_at !== v.last_checked) fail(`state_versions.jsonl ${v.id}: last_checked differs from the fetch time in state_ledger.jsonl`);
      made.set(key, (made.get(key) ?? 0) + 1);
    }
    for (const r of stateLedger) {
      if (r.bucket !== "parsed" && !r.reason) fail(`state_ledger ${r.url} ${r.unit ?? ""}: bucket ${r.bucket} has no reason`);
      const n = r.bucket === "parsed" ? (made.get(unitKey(r.source_id, r.url, r.jurisdiction)) ?? 0) : 0;
      if (r.records !== n) fail(`state_ledger ${r.url} ${r.unit ?? ""}: records is ${r.records}; ${n} state version(s) come from it`);
      if (r.bucket === "parsed" && !n) fail(`state_ledger ${r.url} ${r.unit ?? ""}: parsed, and no record comes from it`);
    }
  }
  const times = ledger.map((r) => r.fetched_at).filter((t): t is string => Boolean(t)).sort();
  if (times.length && manifest.sources[0]!.last_checked !== times[times.length - 1]) fail("manifest source last_checked is not the latest fetch time");
  if (before() === at) ok(ALL ? "provenance: every record maps to one parsed sitemap URL or one parsed unit of a roster source, its last_checked is that page's fetch time, and every page's record count agrees" : "provenance: every record maps to one parsed sitemap URL, and its last_checked is that URL's fetch time");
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

// ---------------------------------------------------------------- 8b. one crawl log per roster source
if (ALL) {
  for (const s of manifest.sources.slice(1)) {
    const at = before();
    const file = `crawl_log.${s.id}.jsonl`;
    const host = SOURCE_HOSTS[s.id as SourceKey];
    if (!existsSync(join(dir, file))) {
      fail(`${file} is absent from ${dir}`);
      continue;
    }
    const slog = lines<LogEntry>(file);
    const polite = checkPoliteness(slog);
    for (const p of polite.problems.slice(0, 20)) fail(`politeness (${s.id}): ${p}`);
    if (polite.refusals) fail(`${file} holds a refusal; no record ships from a refused crawl (disposition 3)`);
    if (polite.hosts.some((h) => h !== host)) fail(`${file}: the crawl contacted a host other than ${host}: ${polite.hosts.join(", ")}`);
    if (new Set(slog.map((e) => e.run_id)).size !== 1) fail(`${file} holds more than one run`);
    const fetched = new Map<string, LogEntry>();
    for (const e of slog) if (e.kind === "page" && (e.outcome === "ok" || e.outcome === "not_modified")) fetched.set(e.url, e);
    // The page a log row stands for: the body a 200 carried, or the cached body a 304 confirmed. A 304 row
    // that names no body stands for no page.
    const pageSha = (e: LogEntry | undefined): string | null => {
      const h = e?.outcome === "not_modified" ? e.revalidated_sha256 : e?.sha256;
      return typeof h === "string" && /^[0-9a-f]{64}$/.test(h) ? h : null;
    };
    for (const r of stateLedger.filter((x) => x.source_id === s.id && x.bucket === "parsed")) {
      const e = fetched.get(r.url);
      if (!e) fail(`state_ledger ${r.url}: parsed, and ${file} holds no successful fetch of it`);
      else {
        if (pageSha(e) !== r.sha256) fail(`state_ledger ${r.url}: body SHA-256 differs from ${file}`);
        if (r.fetched_at !== e.ended_at.replace(/\.\d{3}Z$/, "Z")) fail(`state_ledger ${r.url}: fetched_at differs from ${file}`);
      }
    }
    if (!s.denominator.evidence.includes(`sha256 ${pageSha(fetched.get(s.home_url)) ?? "(none)"}`)) fail(`manifest.json: source ${s.id} denominator evidence does not name the SHA-256 of its fetched index page`);
    if (before() === at) ok(`crawl log (${s.id}): ${polite.requests} requests to ${host}, shortest same-host gap ${polite.min_gap_s?.toFixed(3)}s against a ${polite.required_delay_s}s delay, no refusal, no repeat`);
  }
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
    cmp("agencies.jsonl", federalAgencies, rebuilt.agencies);
    let wantLedger: LedgerRow[] = rebuilt.ledger;
    if (ALL) {
      const state = buildStateLayer(rebuilt.tasks, rebuilt.ledger, cacheReader().read);
      for (const p of state.problems) fail(`--verify-cache: state layer: ${p}`);
      cmp("agencies.jsonl (state offices)", stateOffices, state.offices);
      cmp("state_versions.jsonl", stateVersions, state.versions);
      if (!same(stateLedger, state.ledger)) fail("--verify-cache: state_ledger.jsonl differs from the ledger the caches give");
      wantLedger = patchLedger(rebuilt.ledger, state.usaRows);
      if (before() === at) ok(`--verify-cache: all ${stateOffices.length} state offices and ${stateVersions.length} state versions equal a fresh parse of their cached pages`);
    }
    if (!same(ledger, wantLedger)) fail("--verify-cache: crawl_ledger.jsonl differs from the ledger the cache gives");
    // Equal to a fresh parse proves nothing about a field the parser never reads. This check reads the page.
    for (const p of censusProblems(rebuilt.census.agency_check)) fail(`--verify-cache: page-to-record: ${p}`);
    const ac = rebuilt.census.agency_check;
    if (before() === at) ok(`--verify-cache: page-to-record: every field element on ${ac.pages} cached agency pages (${Object.values(ac.elements).reduce((a, n) => a + n, 0)} elements) has a parser rule, and no text or link URL is missing from its record; counted contract forms: first Contact link held by URL and not by link text in ${ac.contract_form["contact-link"] ?? 0} record(s), city held without the printed comma in ${ac.contract_form["city"] ?? 0} record(s)`);
    if (before() === at) ok(`--verify-cache: all ${tasks.length + lifeEvents.length + federalAgencies.length} ${ALL ? "federal " : ""}records equal a fresh parse of their cached raw pages`);
  }
}

finish();
