// Page-to-record for agencies: every `field--name-field-*` element inside the agency block of a page has its
// text in the record (two contract forms are counted instead: see agency-check.ts), and a field class the parser has no rule for fails the check, the build, and these tests.
// The record-to-page direction ("every value of the record is on the page") cannot see a dropped field.
import { freshCache } from "./setup.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { addToCensus, censusProblems, checkAgencyPage, emptyAgencyCensus } from "../ingest/src/agency-check.ts";
import { DATA_DIR, SITEMAP_URL, paths } from "../ingest/src/config.ts";
import { crawlAll } from "../ingest/src/crawler.ts";
import { buildFromCache, compileSchema, schemaErrors } from "../ingest/src/dataset.ts";
import { Fetcher } from "../ingest/src/fetcher.ts";
import { load, readShell } from "../ingest/src/html.ts";
import { type AgencyRecord, HANDLED_FIELD_CLASSES, parseAgency } from "../ingest/src/parse-agency.ts";
import { type Route, fakeIo, fixtureText, index, jsonl, sampleRoute } from "./helpers.ts";

const URL_ = "https://www.usa.gov/agencies/example-board";
const span = (name: string, inner: string) => `<span class="field field--name-field-${name} field--label-hidden field__item">${inner}</span>`;
const block = (label: string, inner: string) => `<div><h2 class="usa-prose">${label}</h2>${inner}</div>`;
/** An agency page with one element of every field class the site uses, laid out as the site lays it out. */
const page = (extra = "") => `<!doctype html><html lang="en"><body><main id="main-content"><h1><span>Example Board</span> (EB)</h1>
<div class="usagov-directory-table" id="Federal-Directory-Table">
${block("Website", span("website", '<a href="https://www.example.gov/">Example Board</a><a href="https://help.example.gov/">Example Board help</a>'))}
${block("Contact", span("contact-link", '<a href="https://www.example.gov/contact">Contact the Example Board</a>'))}
${block("Email", span("email", '<a href="mailto:info@example.gov">info@example.gov</a>'))}
${block("Phone number", '<p class="phoneNumberField">1-202-555-0100</p>')}
${block("Find an office near you", span("offices-near-you", '<a href="https://www.example.gov/offices">Example Board offices</a>'))}
${block("Popular services", span("popular-services", '<a href="https://www.example.gov/a">Service A</a><a href="https://www.example.gov/b">Service B</a>'))}
${block(
  "Main address",
  `${span("street-1", "Example Service Center")}\n<br>\n${span("street-2", "C/O Example Processing")}\n<br>\n${span("street-3", "P.O. Box 1600")}\n<br>${span("city", "\n  Newark,\n")}\n\n${span("state-abbr", "NJ")}\n${span("zip", " 07101-1600")}`,
)}
${extra}
</div></main></body></html>`;
const parse = (html: string, url = URL_): { $: ReturnType<typeof load>; record: AgencyRecord } => {
  const $ = load(html);
  return { $, record: parseAgency($, readShell($), url, "2026-12-03T20:00:00Z", "USA.gov") };
};

test("a third street line is kept: every line of the address block, in page order, under the page's own label", () => {
  const { $, record } = parse(page());
  assert.deepEqual(record.address, { street_1: "Example Service Center", street_2: "C/O Example Processing", city: "Newark", state: "NJ", zip: "07101-1600" });
  assert.deepEqual(record.other_fields.find((f) => f.label === "Main address"), {
    label: "Main address",
    text: "Example Service Center\nC/O Example Processing\nP.O. Box 1600\nNewark, NJ 07101-1600",
    links: [],
  });
  const v = compileSchema("agency.schema.json");
  assert.ok(v(record), schemaErrors(v));
  const check = checkAgencyPage($, record);
  assert.deepEqual(check.unhandled, []);
  assert.deepEqual(check.missing, []);
});

test("an address with two street lines gains nothing: the address object already holds every line", () => {
  const { $, record } = parse(page().replace(/<span class="field field--name-field-street-3[^]*?<\/span>\n<br>/, ""));
  assert.equal(record.other_fields.some((f) => f.label === "Main address"), false);
  assert.deepEqual(checkAgencyPage($, record).missing, []);
});

test("the sample page carries every field class the parser handles, so removing a rule turns this file red", () => {
  const { $, record } = parse(page());
  assert.deepEqual(Object.keys(checkAgencyPage($, record).elements).sort(), [...HANDLED_FIELD_CLASSES].sort());
});

test("the check sees a dropped field: a record without the third street line fails", () => {
  const { $, record } = parse(page());
  const dropped = { ...record, other_fields: record.other_fields.filter((f) => f.label !== "Main address") };
  assert.deepEqual(checkAgencyPage($, dropped).missing, [{ field: "street-3", text: "P.O. Box 1600" }]);
  for (const [name, without] of [
    ["website", { ...record, website: null, other_fields: [] }],
    ["email", { ...record, other_fields: record.other_fields.filter((f) => f.label !== "Email") }],
    ["offices-near-you", { ...record, office_locator_links: [] }],
    ["popular-services", { ...record, popular_services: record.popular_services.slice(0, 1) }],
    ["contact-link", { ...record, contact_url: null }],
    ["zip", { ...record, address: { ...record.address!, zip: null }, other_fields: [] }],
  ] as [string, AgencyRecord][]) {
    assert.ok(checkAgencyPage($, without).missing.some((m) => m.field === name), `${name} dropped and not reported`);
  }
});

test("a field class the parser does not handle fails the check", () => {
  const { $, record } = parse(page(block("Fax", span("fax", "1-202-555-0199"))));
  const check = checkAgencyPage($, record);
  assert.deepEqual(check.unhandled, ["fax"]);
  const census = emptyAgencyCensus();
  addToCensus(census, record.id, check);
  assert.match(censusProblems(census)[0]!, /example-board: the page has field class\(es\) the parser does not handle: fax/);
});

test("where the contract's field has a narrower form, the check counts it for every record and does not call it held", () => {
  const { $, record } = parse(page());
  // The address block in other_fields holds "Newark," and that copy does not hide the city's form.
  assert.deepEqual(checkAgencyPage($, record).contract_form.map((c) => c.field).sort(), ["city", "contact-link"]);
  const twoLines = parse(page().replace(/<span class="field field--name-field-street-3[^]*?<\/span>\n<br>/, ""));
  assert.deepEqual(checkAgencyPage(twoLines.$, twoLines.record).contract_form.map((c) => c.field).sort(), ["city", "contact-link"]);
  // A record that repeats the Contact link's text in another field still counts the form.
  const echoed = { ...record, description: "Contact the Example Board" };
  assert.deepEqual(checkAgencyPage($, echoed).contract_form.filter((c) => c.field === "contact-link"), [{ field: "contact-link", text: "Contact the Example Board" }]);
});

test("the address check is field-exact: a value in the wrong address field fails", () => {
  const { $, record } = parse(page());
  const a = record.address!;
  for (const [name, wrong] of [
    ["state and ZIP code swapped", { ...a, state: a.zip, zip: a.state }],
    ["street lines swapped", { ...a, street_1: a.street_2, street_2: a.street_1 }],
    ["city in the second street line", { ...a, street_2: a.city, city: a.street_2 }],
    ["ZIP code cut short", { ...a, zip: "07101" }],
  ] as [string, AgencyRecord["address"]][]) {
    const missing = checkAgencyPage($, { ...record, address: wrong }).missing;
    assert.ok(missing.length >= 1, `${name}: not reported`);
  }
  // The third street line must be a whole line of the address entry, not a part of one.
  const partial = { ...record, other_fields: record.other_fields.map((f) => (f.label === "Main address" ? { ...f, text: f.text!.replace("P.O. Box 1600", "P.O. Box 16000") } : f)) };
  assert.deepEqual(checkAgencyPage($, partial).missing, [{ field: "street-3", text: "P.O. Box 1600" }]);
  assert.deepEqual(checkAgencyPage($, record).missing, []);
});

const agencySamples = Object.entries(index).filter(([u, s]) => u.includes("/agencies/") && s.file.endsWith(".html"));
test("every field element of the five sample agency pages has a parser rule and no missing text", () => {
  assert.equal(agencySamples.length, 5);
  for (const [url, s] of agencySamples) {
    const { $, record } = parse(fixtureText(s.file), url);
    const check = checkAgencyPage($, record);
    assert.deepEqual(check.unhandled, [], url);
    assert.deepEqual(check.missing, [], url);
  }
});

// The committed dataset against the pages it was built from. The raw cache is not committed, so on a fresh clone
// this test is skipped and says so; on the machine that ran the crawl it reads every cached agency page.
const RAW = join(DATA_DIR, "ingest", ".cache", "raw");
test("dataset/agencies.jsonl: every field element of every cached agency page has a parser rule and no missing text", { skip: existsSync(RAW) ? false : "no raw cache on this machine (ingest/.cache/raw/ is not committed)" }, () => {
  const records = jsonl<AgencyRecord>(join(DATA_DIR, "dataset", "agencies.jsonl"));
  const census = emptyAgencyCensus();
  let street3 = 0;
  for (const r of records) {
    const file = join(RAW, `${createHash("sha256").update(r.source_url).digest("hex")}.bin`);
    assert.ok(existsSync(file), `no cached page for ${r.id}`);
    const $ = load(readFileSync(file, "utf8"));
    const check = checkAgencyPage($, r);
    addToCensus(census, r.id, check);
    if (check.elements["street-3"]) street3++;
  }
  assert.deepEqual(censusProblems(census), []);
  assert.equal(census.pages, records.length);
  assert.ok(street3 > 0, "no cached page has a third street line; the check is not exercising the case it was written for");
});

// The build itself refuses: a page with an unhandled field class writes no dataset.
const run = (cache: string, args: string[]) =>
  spawnSync(process.execPath, [join(DATA_DIR, "ingest", "src", "build.ts"), ...args], { cwd: DATA_DIR, encoding: "utf8", env: { ...process.env, MGH_CACHE_DIR: cache } });
async function crawl(agencyHtml: string): Promise<{ cache: string; id: string }> {
  const cache = freshCache();
  const id = `run-${createHash("sha256").update(agencyHtml).digest("hex").slice(0, 8)}`;
  const routes: Record<string, Route> = {
    [SITEMAP_URL]: { status: 200, body: `<urlset><url><loc>${URL_}</loc></url></urlset>`, headers: { "content-type": "text/xml" } },
    [URL_]: { status: 200, body: agencyHtml, headers: { "content-type": "text/html" } },
  };
  const result = await crawlAll(new Fetcher(id, "i1", fakeIo(sampleRoute(routes))), { limit: null });
  assert.equal(result.state, "done");
  writeFileSync(paths.run(), JSON.stringify({ run_id: id, started_at: "2026-12-03T20:00:00Z" }));
  return { cache, id };
}

test("build:dataset keeps the third street line, and stops on a field class the parser does not handle", async () => {
  const good = await crawl(page());
  const b = buildFromCache(good.id);
  assert.equal(b.agencies.length, 1);
  assert.ok(JSON.stringify(b.agencies[0]).includes("P.O. Box 1600"));
  assert.deepEqual(censusProblems(b.census.agency_check), []);
  assert.deepEqual(b.census.agency_check.elements["street-3"], 1);

  const bad = await crawl(page(block("Fax", span("fax", "1-202-555-0199"))));
  const out = mkdtempSync(join(tmpdir(), "mgh-agency-"));
  const r = run(bad.cache, ["--out", out]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /field class\(es\) the parser does not handle: fax/);
  assert.equal(existsSync(join(out, "agencies.jsonl")), false, "the build wrote a dataset it had refused");
});
