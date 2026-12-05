// The state layer, offline. The parsers read the saved samples and must reproduce the contract fixtures.
// The end-to-end test builds a small dataset through the real build:state, validate:dataset, and
// check:coverage commands, then tampers with it to prove each guard fails.
import { freshCache } from "./setup.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, test } from "node:test";
import { CDC_INDEX_URL, documentAddress, parseCdcIndex, parseCdcState, phonesIn } from "../ingest/sources/cdc-w2w.ts";
import { MEDICAID_URL, parseMedicaid } from "../ingest/sources/medicaid-state-contacts.ts";
import { parseDirectory } from "../ingest/sources/usa-gov-directory.ts";
import { parseStatePage } from "../ingest/sources/usa-gov-states.ts";
import { DATA_DIR, SITEMAP_URL, SOURCE_HOSTS, USER_AGENT, paths } from "../ingest/src/config.ts";
import { loadCdcEventMap, loadJurisdictions, renderCoverage, stateVaryingTasks } from "../ingest/src/coverage.ts";
import { crawlAll } from "../ingest/src/crawler.ts";
import type { LedgerRow } from "../ingest/src/dataset.ts";
import { Fetcher, type LogEntry } from "../ingest/src/fetcher.ts";
import { load, readShell } from "../ingest/src/html.ts";
import type { AgencyRecord } from "../ingest/src/parse-agency.ts";
import type { TaskRecord } from "../ingest/src/parse-task.ts";
import { checkPoliteness } from "../ingest/src/politeness.ts";
import { moreThanOneSentence, stateOfficeProseProblems, stateVersionProseProblems } from "../ingest/src/prose-guard.ts";
import { parseRobots } from "../ingest/src/robots.ts";
import { type PageRead, type StateLedgerRow, type StateVersion, buildStateLayer } from "../ingest/src/state-layer.ts";
import { CONTRACT_FIXTURES, TESTS, fakeIo, fixture, index, jsonl, sampleRoute } from "./helpers.ts";

const FX = (...p: string[]) => readFileSync(join(TESTS, "fixtures", ...p));
const CDC_CA = "https://www.cdc.gov/nchs/w2w/california.htm";
const STATE_GOVERNMENTS = "https://www.usa.gov/state-governments";
const fixtureVersions = jsonl<StateVersion>(join(CONTRACT_FIXTURES, "state_versions.jsonl"));
const fixtureOffices = jsonl<AgencyRecord>(join(CONTRACT_FIXTURES, "agencies.jsonl")).filter((a) => a.kind === "state_office");
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

// ---------------------------------------------------------------- parsers against the saved samples

test("the /states/ parser reproduces the contract's state office fixtures and has a rule for every field on the page", () => {
  const url = "https://www.usa.gov/states/california";
  const $ = load(fixture("states_california.html").toString("utf8"));
  const page = parseStatePage($, readShell($), url, index[url]!.time, "USA.gov", "CA");
  assert.deepEqual(page.problems, []);
  assert.deepEqual(page.unheld, []);
  for (const want of fixtureOffices) assert.deepEqual(page.offices.find((o) => o.id === want.id), want, want.id);
  assert.equal(page.offices.length, 14);
  for (const o of page.offices) {
    assert.equal(o.description, null);
    assert.deepEqual(o.other_fields, []);
    assert.equal(o.id, `states/california/${o.office_type}`);
  }
  // Every field element is either an office or a part of the governor's record.
  const parts = ["governor-contact", "street-1", "city", "state-abbr", "zip"];
  assert.deepEqual(Object.keys(page.fields).filter((f) => !parts.includes(f)).sort(), page.offices.map((o) => o.office_type!).sort());
});

test("a third street line is reported as text the contract cannot hold, never dropped silently", () => {
  const html = fixture("states_california.html").toString("utf8").replace(/(<span class="field field--name-field-street-1[^>]*>[^<]*<\/span>)/, '$1<br><span class="field field--name-field-street-3 field__item">Third Floor</span>');
  const $ = load(html);
  const page = parseStatePage($, readShell($), "https://www.usa.gov/states/california", "2026-12-03T19:32:10Z", "USA.gov", "CA");
  assert.deepEqual(page.unheld, [{ field: "street-3", text: "Third Floor" }]);
  assert.deepEqual(page.problems, []);
});

test("a /states/ field outside the block it belongs to is a problem, not a guess", () => {
  const html = fixture("states_california.html").toString("utf8").replace('<h2 class="usa-prose line-height-2">State agencies</h2>', '<h2>State agencies</h2><span class="field field--name-field-zip">99999</span>');
  const $ = load(html);
  const page = parseStatePage($, readShell($), "https://www.usa.gov/states/california", "2026-12-03T19:32:10Z", "USA.gov", "CA");
  assert.match(page.problems.join("\n"), /field zip: (outside the governor block|stated more than once)/);
});

test("the directory parser reads every entry of the page's own list", () => {
  const entries = parseDirectory(load(fixture("state-motor-vehicle-services.html").toString("utf8")), "https://www.usa.gov/state-motor-vehicle-services");
  assert.equal(entries.length, 54);
  assert.deepEqual(entries.find((e) => e.code === "CA"), { code: "CA", text: "California (CA)", url: "https://www.dmv.ca.gov/portal/" });
  const index58 = parseDirectory(load(FX("state-layer", "state-governments.html").toString("utf8")), STATE_GOVERNMENTS);
  assert.deepEqual(index58.find((e) => e.code === "CA"), { code: "CA", text: "California (CA)", url: "https://www.usa.gov/states/california" });
});

test("the CDC index parser returns the state links under the letter headings and nothing else", () => {
  const links = parseCdcIndex(load(FX("www.cdc.gov", "nchs_w2w_index.htm").toString("utf8")), CDC_INDEX_URL);
  assert.equal(links.length, 59);
  assert.deepEqual(links[0], { text: "Alabama", url: "https://www.cdc.gov/nchs/w2w/alabama.htm" });
  assert.ok(links.some((l) => l.text === "New York (except New York City)"));
  assert.ok(!links.some((l) => /guidelines|passport|index\.htm/.test(l.url)));
});

test("the CDC state parser reads labeled facts, splits events at the rule, and returns no Remarks text", () => {
  const page = parseCdcState(load(FX("www.cdc.gov", "nchs_w2w_california.htm").toString("utf8")), CDC_CA);
  assert.equal(page.title, "California");
  assert.equal(page.last_updated, "2022-05-16");
  assert.deepEqual(page.sections.map((s) => [s.heading, s.events.length]), [["Birth", 1], ["Death", 1], ["Marriage", 2], ["Divorce", 2]]);
  const birth = page.sections[0]!.events[0]!;
  assert.deepEqual(birth.cost, { label: "Cost of copy", text: "$29.00" });
  assert.deepEqual(birth.address, ["CA Department of Public Health – Vital Records", "MS: 5103", "P.O. Box 997410", "Sacramento, CA 95899-7410"]);
  assert.deepEqual(birth.phones, ["(916) 445-2684"]);
  assert.deepEqual(page.sections[2]!.events[1]!.address, ["See remarks."]);
  // No field of the parse can hold the Remarks paragraphs.
  assert.ok(!JSON.stringify(page).includes("sworn statement"));
  assert.ok(!JSON.stringify(page).includes("has maintained vital event records"));
});

test("a link's text-fragment directive is dropped, and the address before it is kept as stated", () => {
  const twice = "https://www.nmhealth.org/about/erd/bvrhs/vrp/#:~:text=Vital%20Records#:~:text=Vital%20Records";
  assert.equal(documentAddress(twice), "https://www.nmhealth.org/about/erd/bvrhs/vrp/");
  assert.equal(documentAddress("https://example.gov/page#fees"), "https://example.gov/page#fees");
  assert.equal(documentAddress(null), null);
});

test("several governor phone numbers in one labeled block each take the block's label", () => {
  const html = fixture("states_california.html").toString("utf8").replace(/<p class="phoneNumberField">[^<]*<\/p>/, '<ul class="usa-list"><li class="phoneNumberField">1-302-744-4101 (Dover Office)</li><li class="phoneNumberField">1-302-577-3210 (Wilmington Office)</li></ul>');
  const $ = load(html);
  const page = parseStatePage($, readShell($), "https://www.usa.gov/states/california", "2026-12-03T19:32:10Z", "USA.gov", "CA");
  assert.deepEqual(page.problems, []);
  assert.deepEqual(page.offices.find((o) => o.office_type === "governor")!.phones, [{ label: "Phone", number: "1-302-744-4101 (Dover Office)" }, { label: "Phone", number: "1-302-577-3210 (Wilmington Office)" }]);
});

test("phone numbers are taken as stated, and a number the text calls a fax is left out", () => {
  assert.deepEqual(phonesIn("Call (916) 445-2684 or 800-555-0100. Fax: (916) 445-9999. ZIP 95899-7410."), ["(916) 445-2684", "800-555-0100"]);
  assert.deepEqual(phonesIn("TDD: Relay Alaska, 711"), []);
});

test("the Medicaid parser reads every state block: program, links, phone lines, and short notes", () => {
  const blocks = parseMedicaid(load(FX("www.medicaid.gov", "where-can-people-get-help-medicaid-chip.html").toString("utf8")), MEDICAID_URL);
  assert.equal(blocks.length, 56);
  const ak = blocks.find((b) => b.code === "AK")!;
  assert.equal(ak.office_name, "Alaska Medicaid");
  assert.deepEqual(ak.notes, ["TDD: Relay Alaska, 711"]);
  assert.deepEqual(ak.phones[0], { label: "Medicaid coverage or billing", number: "800-780-9972", as_stated: "Medicaid coverage or billing: 800-780-9972" });
  // The page's anchor for the Northern Mariana Islands is "NMI", not a postal code. The heading names the place.
  assert.equal(blocks.find((b) => b.name === "Northern Mariana Islands")!.code, "NMI");
  assert.ok(blocks.every((b) => b.office_name && b.office_url));
  // A phone link that holds more than a number: the number is the phone pattern in it, and the line is kept as stated.
  const nh = blocks.find((b) => b.code === "NH")!;
  assert.deepEqual(nh.phones[0], { label: null, number: "844-275-3447", as_stated: "844-275-3447 (844-ASK-DHHS), select option #3" });
});

// ---------------------------------------------------------------- prose guard (step 7)

test("the prose guard fails a string past the contract's limit and a note with more than one sentence", () => {
  const base = fixtureVersions.find((v) => v.id === "medicaid-chip-insurance.AK.medicaid-state-contacts")!;
  assert.deepEqual(stateVersionProseProblems(base), []);
  assert.match(stateVersionProseProblems({ ...base, office_name: "x".repeat(201) }).join("\n"), /office_name is 201 characters; the limit is 200/);
  assert.match(stateVersionProseProblems({ ...base, notes: ["The office moved. Call before you visit."] }).join("\n"), /notes\[0\] holds more than one sentence/);
  assert.match(stateVersionProseProblems({ ...base, notes: ["x".repeat(161)] }).join("\n"), /notes\[0\] is 161 characters; the limit is 160/);
  assert.match(stateVersionProseProblems({ ...base, hours: "Mon\nTue" }).join("\n"), /hours holds a line break/);
  // A long URL is not prose.
  assert.deepEqual(stateVersionProseProblems({ ...base, office_url: `https://example.gov/${"a".repeat(400)}` }), []);
  assert.equal(moreThanOneSentence("TDD: Relay Alaska, 711"), false);
  assert.equal(moreThanOneSentence("Persons with a hearing or speech disability dial: 711"), false);
  const office = fixtureOffices[0]!;
  assert.deepEqual(stateOfficeProseProblems(office), []);
  assert.match(stateOfficeProseProblems({ ...office, description: "The governor leads the state." }).join("\n"), /description is not null/);
  assert.match(stateOfficeProseProblems({ ...office, other_fields: [{ label: "About", text: "x", links: [] }] }).join("\n"), /other_fields is not empty/);
  assert.match(stateOfficeProseProblems({ ...office, name: "x".repeat(301) }).join("\n"), /name is 301 characters/);
});

// ---------------------------------------------------------------- gap discipline in the builder

const page = (url: string, body: string): PageRead => {
  const b = Buffer.from(body, "utf8");
  return { url, status: 200, outcome: "ok", fetched_at: "2026-12-03T20:00:00Z", bytes: b.length, sha256: sha(b), content_type: "text/html", body: b };
};
const ledgerRow = (p: PageRead, extra: Partial<LedgerRow>): LedgerRow => ({ url: p.url, bucket: "fetched", reason: "x", url_class: "content", page_type: null, status: 200, fetched_at: p.fetched_at, bytes: p.bytes, sha256: p.sha256, record_type: null, record_id: null, ...extra });

test("a directory entry that names no contract jurisdiction, or has no link, gives no record and is named as a gap", () => {
  const url = "https://www.usa.gov/state-motor-vehicle-services";
  const dir = page(
    url,
    `<html><body><main id="main-content" data-pagetype="State Office Page"><h1>State motor vehicle services</h1><ul id="statelist">
      <li><a class="url" id="AL" href="https://example.alabama.gov/mv">Alabama (AL)</a></li>
      <li><a class="url" id="ZZ" href="https://example.zz.gov/">Atlantis (ZZ)</a></li>
      <li><a class="url" id="AK" href="https://example.alaska.gov/">Alabama (AK)</a></li>
      <li><a class="url" id="AZ">Arizona (AZ)</a></li>
    </ul></main></body></html>`,
  );
  const task = { id: "real-id", title: "REAL ID", varies_by_state_basis: ["state_link"], state_routing: [{ text: "state motor vehicle agency", url, kind: "usa_gov_state_directory", source_id: null, section_index: 0 }] } as unknown as TaskRecord;
  const built = buildStateLayer([task], [ledgerRow(dir, { page_type: "State Office Page" })], (source, u) => (source === "usa-gov" && u === url ? dir : null));
  assert.deepEqual(built.versions.map((v) => v.id), ["real-id.AL.state-motor-vehicle-services"]);
  const v = built.versions[0]!;
  assert.deepEqual([v.office_name, v.office_url, v.fee, v.address_lines, v.hours], [null, "https://example.alabama.gov/mv", null, null, null]);
  const rows = built.ledger.filter((r) => r.source_id === "state-motor-vehicle-services");
  assert.deepEqual(rows.map((r) => [r.unit, r.bucket, r.records]), [["Alabama (AL)", "parsed", 1], ["Atlantis (ZZ)", "skipped", 0], ["Alabama (AK)", "skipped", 0], ["Arizona (AZ)", "skipped", 0]]);
  assert.match(rows[1]!.reason!, /code is not in contract\/jurisdictions.json/);
  assert.match(rows[2]!.reason!, /the contract names AK "Alaska"/);
  assert.match(rows[3]!.reason!, /no usable link/);
  // No record is fabricated for the three gaps, and no reason reads as a statement about the state.
  for (const r of rows) assert.ok(!/no requirement|not required|free/i.test(r.reason ?? ""));
  // A roster source that is not in the cache stops the build: nothing ships with a source silently missing.
  assert.match(built.problems.join("\n"), /Run `npm run crawl:medicaid`/);
  assert.match(built.problems.join("\n"), /Run `npm run crawl:cdc`/);
});

test("the state-varying list comes from each task's own routing links", () => {
  const dirs = new Set(["https://www.usa.gov/state-motor-vehicle-services"]);
  const tasks = jsonl<TaskRecord>(join(CONTRACT_FIXTURES, "tasks.jsonl"));
  const list = stateVaryingTasks(tasks, dirs, new Set(Object.values(loadCdcEventMap())));
  const by = new Map(list.map((t) => [t.task_id, t.sources]));
  assert.deepEqual(by.get("real-id"), ["state-motor-vehicle-services"]);
  assert.deepEqual(by.get("birth-certificate"), ["cdc-w2w", "state-motor-vehicle-services"]);
  assert.deepEqual(by.get("medicaid-chip-insurance"), ["medicaid-state-contacts"]);
  // A link whose text names a state and leads off the roster: on the list, with no source.
  assert.deepEqual(by.get("child-support"), []);
  // A task with no state link is not on the list.
  assert.equal(by.has("food-stamps"), false);
});

// ---------------------------------------------------------------- end to end

const html = { "content-type": "text/html" };
const usaPages = Object.keys(index).filter((u) => index[u]!.file.endsWith(".html"));
let cache: string;
let out: string;
const RUN = "run-state";
const run = (script: string, args: string[]) => spawnSync(process.execPath, [join(DATA_DIR, "ingest", "src", script), ...args], { cwd: DATA_DIR, encoding: "utf8", env: { ...process.env, MGH_CACHE_DIR: cache } });

/** Write one roster source's cache as its crawl would: robots.txt first, then each page, 11 seconds apart. */
function seedSource(source: "cdc-w2w" | "medicaid-state-contacts", robots: Buffer, pages: { url: string; body: Buffer | null }[]): void {
  const dir = join(cache, "sources", source);
  mkdirSync(join(dir, "raw"), { recursive: true });
  const host = SOURCE_HOSTS[source];
  const runId = `run-${source}`;
  writeFileSync(join(dir, "run.json"), JSON.stringify({ run_id: runId, started_at: "2026-12-03T21:00:00Z" }));
  let t = Date.UTC(2026, 11, 3, 21, 0, 0);
  const log: LogEntry[] = [];
  const add = (kind: "robots" | "page", url: string, body: Buffer | null) => {
    const ok = body !== null;
    const entry: LogEntry = {
      seq: log.length, run_id: runId, invocation: "i1", kind, url, host, attempt: 1,
      started_at: new Date(t).toISOString(), ended_at: new Date(t + 400).toISOString(), started_ms: t, ended_ms: t + 400,
      status: ok ? 200 : 404, outcome: ok ? "ok" : "http_error", error: null, bytes: ok ? body.length : 0, sha256: ok ? sha(body) : sha(Buffer.alloc(0)),
      content_type: kind === "robots" ? "text/plain" : "text/html", location: null, conditional: false, user_agent: USER_AGENT, delay_s: 10,
    };
    if (kind === "robots") entry.robots = parseRobots(body!.toString("utf8"));
    log.push(entry);
    if (kind === "page") {
      const stem = join(dir, "raw", sha(Buffer.from(url)));
      const meta = { url, kind, run_id: runId, status: entry.status, outcome: entry.outcome, error: null, location: null, fetched_at: entry.ended_at.replace(/\.\d{3}Z$/, "Z"), content_type: "text/html", etag: null, last_modified: null, bytes: entry.bytes, sha256: entry.sha256, attempts: 1 };
      writeFileSync(`${stem}.json`, JSON.stringify(meta));
      if (ok) writeFileSync(`${stem}.bin`, body);
    }
    t += 11_400;
  };
  add("robots", `https://${host}/robots.txt`, robots);
  for (const p of pages) add("page", p.url, p.body);
  writeFileSync(join(dir, "crawl_log.jsonl"), log.map((e) => JSON.stringify(e) + "\n").join(""));
}

before(async () => {
  cache = freshCache();
  out = mkdtempSync(join(tmpdir(), "mgh-state-"));
  const sitemap = [...usaPages, STATE_GOVERNMENTS];
  const io = fakeIo(
    sampleRoute({
      [SITEMAP_URL]: { status: 200, body: `<urlset>${sitemap.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`, headers: { "content-type": "text/xml" } },
      [STATE_GOVERNMENTS]: { status: 200, body: FX("state-layer", "state-governments.html"), headers: html },
    }),
  );
  assert.equal((await crawlAll(new Fetcher(RUN, "i1", io), { limit: null })).state, "done");
  writeFileSync(paths.run(), JSON.stringify({ run_id: RUN, started_at: "2026-12-03T20:00:00Z" }));
  // The saved CDC samples are the index and one state page. Every other state page answers 404 here.
  const cdcIndex = FX("www.cdc.gov", "nchs_w2w_index.htm");
  const links = parseCdcIndex(load(cdcIndex.toString("utf8")), CDC_INDEX_URL);
  seedSource("cdc-w2w", FX("www.cdc.gov", "robots.txt"), [{ url: CDC_INDEX_URL, body: cdcIndex }, ...links.map((l) => ({ url: l.url, body: l.url === CDC_CA ? FX("www.cdc.gov", "nchs_w2w_california.htm") : null }))]);
  seedSource("medicaid-state-contacts", FX("www.medicaid.gov", "robots.txt"), [{ url: MEDICAID_URL, body: FX("www.medicaid.gov", "where-can-people-get-help-medicaid-chip.html") }]);
});

test("build:state adds the state layer, and validate:dataset, check:coverage, and check:politeness accept the result", () => {
  const federal = run("build.ts", ["--out", out]);
  assert.equal(federal.status, 0, federal.stderr);
  const built = run("build-state.ts", ["--out", out]);
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const valid = run("validate.ts", ["--dir", out, "--verify-cache"]);
  assert.equal(valid.status, 0, valid.stdout + valid.stderr);
  assert.match(valid.stdout, /validate:dataset --layer all passed/);
  assert.match(valid.stdout, /prose guard: no state-layer string is past the contract's limit/);
  assert.match(valid.stdout, /crawl log \(cdc-w2w\): 61 requests to www.cdc.gov/);
  assert.match(valid.stdout, /crawl log \(medicaid-state-contacts\): 2 requests to www.medicaid.gov/);
  // The federal crawl report no longer says the state layer is absent, and a second build leaves it unchanged.
  const report = readFileSync(join(out, "CRAWL_REPORT.md"), "utf8");
  assert.ok(!report.includes("which this node does not build"));
  assert.match(report, /\| state_version \| [1-9]\d* \| [1-9]\d* \|/);
  assert.equal(run("build-state.ts", ["--out", out]).status, 0);
  assert.equal(readFileSync(join(out, "CRAWL_REPORT.md"), "utf8"), report);
  const coverage = run("check-coverage.ts", ["--dir", out]);
  assert.equal(coverage.status, 0, coverage.stdout + coverage.stderr);
  for (const f of readdirSync(out).filter((f) => /^crawl_log.*\.jsonl$/.test(f))) {
    const polite = run("check-politeness.ts", ["--log", join(out, f)]);
    assert.equal(polite.status, 0, f + polite.stdout + polite.stderr);
  }
});

test("the built records equal the contract fixtures, apart from the fetch time", () => {
  const versions = jsonl<StateVersion>(join(out, "state_versions.jsonl"));
  for (const want of fixtureVersions) {
    const got = versions.find((v) => v.id === want.id);
    assert.ok(got, `no record ${want.id}`);
    assert.deepEqual({ ...got, last_checked: want.last_checked }, want, want.id);
  }
  const agencies = jsonl<AgencyRecord>(join(out, "agencies.jsonl"));
  for (const want of fixtureOffices) {
    const got = agencies.find((a) => a.id === want.id);
    assert.ok(got, `no record ${want.id}`);
    assert.deepEqual({ ...got, last_checked: want.last_checked }, want, want.id);
  }
  // Federal agencies come first and are unchanged; state offices follow.
  const kinds = agencies.map((a) => a.kind);
  assert.equal(kinds.lastIndexOf("federal_agency") + 1, kinds.indexOf("state_office"));
});

test("a place with no source record gets no record, and the ledger and the report name the gap", () => {
  const versions = jsonl<StateVersion>(join(out, "state_versions.jsonl"));
  const ledger = jsonl<StateLedgerRow>(join(out, "state_ledger.jsonl"));
  // CDC: one state page was fetched; the other contract jurisdictions have no record and a failed row.
  assert.deepEqual([...new Set(versions.filter((v) => v.source_id === "cdc-w2w").map((v) => v.jurisdiction))], ["CA"]);
  const cdc = ledger.filter((r) => r.source_id === "cdc-w2w");
  assert.equal(cdc.length, 59);
  assert.equal(cdc.filter((r) => r.bucket === "parsed").length, 1);
  assert.match(cdc.find((r) => r.url.endsWith("/canal_zone.htm"))!.reason!, /not a name in contract\/jurisdictions.json/);
  assert.match(cdc.find((r) => r.url.endsWith("/texas.htm"))!.reason!, /HTTP 404/);
  // Medicaid: 56 blocks, every one a contract jurisdiction by its heading.
  assert.equal(ledger.filter((r) => r.source_id === "medicaid-state-contacts" && r.bucket === "parsed").length, 56);
  const report = readFileSync(join(out, "COVERAGE.md"), "utf8");
  // The saved directory sample lists 54 of the contract's 58 jurisdictions. The four others are named as gaps.
  const listed = new Set(parseDirectory(load(fixture("state-motor-vehicle-services.html").toString("utf8")), "https://www.usa.gov/state-motor-vehicle-services").map((e) => e.code));
  const gaps = loadJurisdictions().map((j) => j.code).filter((c) => !listed.has(c));
  assert.equal(gaps.length, 4);
  assert.ok(report.includes(`| \`real-id\` | \`state-motor-vehicle-services\` | 54 of 58 |`));
  assert.ok(report.split("\n").some((l) => l.startsWith("| `real-id` |") && l.endsWith(`| ${gaps.join(", ")} |`)));
  for (const c of gaps) assert.equal(versions.some((v) => v.task_id === "real-id" && v.jurisdiction === c), false);
  assert.match(report, /A gap does not mean the state has no rule, no fee, or no office/);
  assert.ok(!/no requirement/i.test(report));
  // Every record states at least one fact; none is an empty shell standing in for a gap.
  for (const v of versions) assert.ok(v.office_name || v.office_url || v.links.length || v.phones.length || v.address_lines || v.fee || v.notes.length, v.id);
  // No stored string is a Remarks paragraph of the CDC page.
  assert.ok(!readFileSync(join(out, "state_versions.jsonl"), "utf8").includes("sworn statement"));
});

test("the coverage report is the same bytes when recomputed from the written files", () => {
  const lines = <T>(f: string) => jsonl<T>(join(out, f));
  const again = renderCoverage({ tasks: lines("tasks.jsonl"), versions: lines("state_versions.jsonl"), agencies: lines("agencies.jsonl"), ledger: lines("crawl_ledger.jsonl"), stateLedger: lines("state_ledger.jsonl") }, loadJurisdictions(), loadCdcEventMap());
  assert.equal(again, readFileSync(join(out, "COVERAGE.md"), "utf8"));
});

function tampered(edit: (dir: string) => void, script = "validate.ts"): { status: number | null; text: string } {
  const dir = mkdtempSync(join(tmpdir(), "mgh-state-tamper-"));
  for (const f of readdirSync(out)) writeFileSync(join(dir, f), readFileSync(join(out, f)));
  edit(dir);
  const r = run(script, ["--dir", dir]);
  return { status: r.status, text: r.stdout + r.stderr };
}
const rewrite = (dir: string, file: string, fn: (rows: Record<string, any>[]) => Record<string, any>[]) =>
  writeFileSync(join(dir, file), fn(jsonl<Record<string, any>>(join(dir, file))).map((r) => JSON.stringify(r) + "\n").join(""));
const editVersion = (id: string, fn: (v: Record<string, any>) => void) => (dir: string) =>
  rewrite(dir, "state_versions.jsonl", (rows) => {
    fn(rows.find((r) => r.id === id)!);
    return rows;
  });

test("validate:dataset fails on prose, on an empty record, on a wrong jurisdiction, and on an unlicensed source", () => {
  const AK = "medicaid-chip-insurance.AK.medicaid-state-contacts";
  assert.equal(tampered(() => {}).status, 0);
  const twoSentences = tampered(editVersion(AK, (v) => (v.notes = ["The office moved. Call before you visit."])));
  assert.equal(twoSentences.status, 1);
  assert.match(twoSentences.text, /prose guard: state_version .*notes\[0\] holds more than one sentence/);
  const long = tampered(editVersion(AK, (v) => (v.hours = "x".repeat(161))));
  assert.equal(long.status, 1);
  const office = tampered((d) => rewrite(d, "agencies.jsonl", (rows) => rows.map((r) => (r.id === "states/california/governor" ? { ...r, description: "The governor leads the executive branch." } : r))));
  assert.match(office.text, /prose guard: agency states\/california\/governor: description is not null/);
  const empty = tampered(editVersion("real-id.CA.state-motor-vehicle-services", (v) => (v.office_url = null)));
  assert.match(empty.text, /the record states no fact; a gap is never written as a record/);
  const moved = tampered(editVersion(AK, (v) => (v.jurisdiction_name = "Alabama")));
  assert.match(moved.text, /jurisdiction_name differs from contract\/jurisdictions.json/);
  const unlicensed = tampered((d) => rewrite(d, "state_versions.jsonl", (rows) => [...rows, { ...rows.find((r) => r.id === AK), id: "food-stamps.AK.medicaid-state-contacts", task_id: "food-stamps" }]));
  assert.match(unlicensed.text, /task food-stamps is not on the state-varying task list/);
  const dropped = tampered((d) => rewrite(d, "state_versions.jsonl", (rows) => rows.filter((r) => r.id !== AK)));
  assert.equal(dropped.status, 1);
  assert.match(dropped.text, /COVERAGE.md differs|records is 1; 0 state version/);
  const noLog = tampered((d) => writeFileSync(join(d, "crawl_log.cdc-w2w.jsonl"), ""));
  assert.match(noLog.text, /the crawl log is empty|holds no successful fetch/);
});

test("check:coverage fails when COVERAGE.md disagrees with the dataset or a jurisdiction is not in the contract's list", () => {
  assert.equal(tampered(() => {}, "check-coverage.ts").status, 0);
  const edited = tampered((d) => writeFileSync(join(d, "COVERAGE.md"), readFileSync(join(d, "COVERAGE.md"), "utf8").replace("56 of 58", "58 of 58")), "check-coverage.ts");
  assert.equal(edited.status, 1);
  assert.match(edited.text, /COVERAGE.md differs from the table recomputed from the dataset/);
  const foreign = tampered(editVersion("real-id.CA.state-motor-vehicle-services", (v) => (v.jurisdiction = "MH")), "check-coverage.ts");
  assert.equal(foreign.status, 1);
  assert.match(foreign.text, /jurisdiction MH is not in contract\/jurisdictions.json/);
});

test("the roster crawl logs pass the politeness rules with each host's own robots.txt", () => {
  for (const f of ["crawl_log.cdc-w2w.jsonl", "crawl_log.medicaid-state-contacts.jsonl"]) {
    const report = checkPoliteness(jsonl<LogEntry>(join(out, f)));
    assert.deepEqual(report.problems, [], f);
    assert.equal(report.hosts.length, 1);
  }
  // A log whose first request is another host's robots.txt fails.
  const log = jsonl<LogEntry>(join(out, "crawl_log.cdc-w2w.jsonl"));
  log[0] = { ...log[0]!, url: "https://www.usa.gov/robots.txt" };
  assert.match(checkPoliteness(log).problems.join("\n"), /is not robots.txt/);
});
