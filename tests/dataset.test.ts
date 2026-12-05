// End to end, offline: crawl a small scripted site through the real fetcher, build the dataset from the cache,
// and run the real validator and politeness commands on the result.
import { freshCache } from "./setup.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, test } from "node:test";
import { DATA_DIR, SITEMAP_URL, paths } from "../ingest/src/config.ts";
import { crawlAll } from "../ingest/src/crawler.ts";
import { type LedgerRow, buildFromCache } from "../ingest/src/dataset.ts";
import { Fetcher } from "../ingest/src/fetcher.ts";
import type { Manifest } from "../ingest/src/manifest.ts";
import { type Route, fakeIo, fixture, index, jsonl, sampleRoute } from "./helpers.ts";

const U = (p: string) => `https://www.usa.gov/${p}`;
const pages = Object.keys(index).filter((u) => index[u]!.file.endsWith(".html"));
const extra = [U("es/"), U("es/real-id"), U("gone"), U("moved"), U("error-as-200"), U("flaky"), U("node/1"), U("challenges/quantum-enabled-NAMs"), U("notes.pdf"), U("garbled")];
const sitemapUrls = [...pages, ...extra];
const html = { "content-type": "text/html" };
const routes: Record<string, Route> = {
  [SITEMAP_URL]: { status: 200, body: `<urlset>${sitemapUrls.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`, headers: { "content-type": "text/xml" } },
  [U("moved")]: { status: 301, headers: { location: "https://www.usa.gov/real-id" } },
  [U("error-as-200")]: { status: 200, body: fixture("developer.status404.html"), headers: html },
  [U("flaky")]: { status: 503, headers: html },
  [U("challenges/quantum-enabled-NAMs")]: { status: 200, body: fixture("real-id.html").toString("utf8").replace("https://www.usa.gov/real-id", U("challenges/quantum-enabled-NAMs")), headers: html },
  [U("notes.pdf")]: { status: 200, body: "%PDF-1.7", headers: { "content-type": "application/pdf" } },
  [U("garbled")]: { status: 200, body: Buffer.from([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e, 0xe9, 0x3c]), headers: { "content-type": "text/html; charset=utf-8" } },
};

let cache: string;
let out: string;
const RUN = "run-e2e";
const run = (script: string, args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [join(DATA_DIR, "ingest", "src", script), ...args], { cwd: DATA_DIR, encoding: "utf8", env: { ...process.env, MGH_CACHE_DIR: cache, ...env } });

before(async () => {
  cache = freshCache();
  out = mkdtempSync(join(tmpdir(), "mgh-dataset-"));
  const io = fakeIo(sampleRoute(routes));
  const result = await crawlAll(new Fetcher(RUN, "i1", io), { limit: null });
  assert.equal(result.state, "done");
  writeFileSync(paths.run(), JSON.stringify({ run_id: RUN, started_at: "2026-12-03T20:00:00Z" }));
});

test("every sitemap URL lands in exactly one bucket, with a reason", () => {
  const b = buildFromCache(RUN);
  assert.equal(b.ledger.length, sitemapUrls.length);
  assert.equal(new Set(b.ledger.map((r) => r.url)).size, sitemapUrls.length);
  assert.deepEqual(b.pending, []);
  const row = (p: string) => b.ledger.find((r) => r.url === U(p))!;
  const is = (p: string, bucket: LedgerRow["bucket"], reason: RegExp | null) => {
    assert.equal(row(p).bucket, bucket, p);
    if (reason) assert.match(row(p).reason!, reason, p);
    else assert.equal(row(p).reason, null, p);
  };
  is("real-id", "parsed", null);
  is("agencies/internal-revenue-service", "parsed", null);
  is("early-childhood", "parsed", null);
  is("file-federal-taxes", "fetched", /page type: Navigation Page/);
  is("states/california", "fetched", /\/states\/ page/);
  is("state-health", "fetched", /State Office Page/);
  is("notes.pdf", "fetched", /not an HTML page \(application\/pdf\)/);
  is("challenges/quantum-enabled-NAMs", "fetched", /contract task ID rule does not cover/);
  is("es/", "skipped", /Spanish/);
  is("es/real-id", "skipped", /Spanish/);
  is("node/1", "skipped", /disallowed by robots.txt/);
  is("gone", "failed", /^HTTP 404$/);
  is("moved", "failed", /redirect \(HTTP 301\) to https:\/\/www.usa.gov\/real-id; not followed/);
  is("error-as-200", "failed", /canonical URL is https:\/\/www.usa.gov\/page-error/);
  is("flaky", "failed", /deferred after 4 attempts: infrastructure fault \(HTTP 503\)/);
  is("garbled", "failed", /decode: body is not valid utf-8/);
  const n = (bucket: string) => b.ledger.filter((r) => r.bucket === bucket).length;
  assert.deepEqual([n("parsed"), n("fetched"), n("skipped"), n("failed")], [29, 9, 3, 5]);
  assert.deepEqual([b.tasks.length, b.life_events.length, b.agencies.length], [18, 6, 5]);
});

test("records carry the fetch time of their own page, and life events resolve against what was fetched", () => {
  const b = buildFromCache(RUN);
  for (const r of [...b.tasks, ...b.life_events, ...b.agencies]) {
    const row = b.ledger.find((x) => x.url === r.source_url)!;
    assert.equal(r.last_checked, row.fetched_at);
    assert.match(r.last_checked, /^2026-12-03T2\d:\d\d:\d\dZ$/);
  }
  const hardship = b.life_events.find((e) => e.id === "financial-hardship")!;
  assert.deepEqual(hardship.task_ids, ["unemployment-benefits"]);
  assert.equal(hardship.members.filter((m) => m.kind === "unresolved").length, 6);
  const nat = b.tasks.find((t) => t.id === "naturalization")!;
  assert.deepEqual(nat.responsible_agency, [{ agency_id: "u-s-citizenship-and-immigration-services", name: "U.S. Citizenship and Immigration Services" }]);
});

test("build:dataset writes a dataset that validate:dataset and check:politeness accept", () => {
  const built = run("build.ts", ["--out", out]);
  assert.equal(built.status, 0, built.stderr);
  const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8")) as Manifest;
  const src = manifest.sources[0]!;
  assert.deepEqual(manifest.counts, { task: 18, life_event: 6, agency: 5, state_version: 0 });
  assert.equal(src.denominator.count, sitemapUrls.length);
  assert.equal(src.reconciled, true);
  assert.equal(src.pages.parsed + src.pages.failed + src.pages.skipped.reduce((a, s) => a + s.count, 0), sitemapUrls.length);
  assert.equal(src.pages.failed, 5);

  const valid = run("validate.ts", ["--layer", "federal", "--dir", out, "--verify-cache"]);
  assert.equal(valid.status, 0, valid.stdout + valid.stderr);
  assert.match(valid.stdout, /validate:dataset --layer federal passed/);
  assert.match(valid.stdout, /--verify-cache: all 29 records equal a fresh parse/);

  const polite = run("check-politeness.ts", ["--log", join(out, "crawl_log.jsonl")]);
  assert.equal(polite.status, 0, polite.stdout + polite.stderr);

  const report = readFileSync(join(out, "CRAWL_REPORT.md"), "utf8");
  assert.match(report, new RegExp(`\\*\\*${sitemapUrls.length}\\*\\* \`<loc>\` entries`));
  assert.match(report, /Reconciled: \*\*yes\*\* \(29 \+ 9 \+ 3 \+ 5 = 46; sitemap 46\)/);
  assert.match(report, /MyGov Helper is an unofficial guide to US government services\./);
});

test("validate:dataset names the accepted layers, and without --layer it checks the whole dataset", () => {
  const r = run("validate.ts", ["--layer", "state", "--dir", out]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--layer accepts: all, federal/);
  // A federal-only build is not the whole dataset: the default layer asks for the state-layer files.
  const all = run("validate.ts", ["--dir", out]);
  assert.equal(all.status, 1);
  assert.match(all.stderr, /state_ledger.jsonl is absent/);
});

function tampered(edit: (dir: string) => void): { status: number | null; text: string } {
  const dir = mkdtempSync(join(tmpdir(), "mgh-tamper-"));
  for (const f of ["tasks.jsonl", "life_events.jsonl", "agencies.jsonl", "state_versions.jsonl", "manifest.json", "crawl_ledger.jsonl", "crawl_log.jsonl", "sitemap.xml", "CRAWL_REPORT.md"]) {
    writeFileSync(join(dir, f), readFileSync(join(out, f)));
  }
  edit(dir);
  const r = run("validate.ts", ["--layer", "federal", "--dir", dir]);
  return { status: r.status, text: r.stdout + r.stderr };
}
const rewrite = (dir: string, file: string, fn: (rows: Record<string, unknown>[]) => Record<string, unknown>[]) =>
  writeFileSync(join(dir, file), fn(jsonl<Record<string, unknown>>(join(dir, file))).map((r) => JSON.stringify(r) + "\n").join(""));

test("a sitemap URL that is in no bucket fails the validator", () => {
  const r = tampered((d) => rewrite(d, "crawl_ledger.jsonl", (rows) => rows.filter((x) => x.url !== U("gone"))));
  assert.equal(r.status, 1);
  assert.match(r.text, /sitemap URL https:\/\/www.usa.gov\/gone is in no bucket/);
});

test("a URL in two buckets, or a ledger URL the sitemap does not list, fails", () => {
  const twice = tampered((d) => rewrite(d, "crawl_ledger.jsonl", (rows) => [...rows, { ...rows.find((x) => x.url === U("gone"))!, bucket: "skipped", reason: "x" }]));
  assert.equal(twice.status, 1);
  assert.match(twice.text, /is in 2 bucket rows/);
  const stray = tampered((d) => rewrite(d, "crawl_ledger.jsonl", (rows) => [...rows, { ...rows[0]!, url: U("invented") }]));
  assert.match(stray.text, /is not in the sitemap/);
});

test("a record without source_url or last_checked fails", () => {
  const r = tampered((d) => rewrite(d, "agencies.jsonl", (rows) => rows.map((x, i) => (i === 0 ? { ...x, last_checked: undefined } : x))));
  assert.equal(r.status, 1);
  assert.match(r.text, /missing source_url or last_checked/);
});

test("a named field that the mapping does not give, a hand-edited count, and a state record all fail", () => {
  const field = tampered((d) => rewrite(d, "tasks.jsonl", (rows) => rows.map((x) => (x.id === "real-id" ? { ...x, cost: { section_indexes: [3] } } : x))));
  assert.match(field.text, /task real-id: cost is .* mapping.json gives null/);
  const count = tampered((d) => {
    const m = JSON.parse(readFileSync(join(d, "manifest.json"), "utf8")) as Manifest;
    m.sources[0]!.pages.parsed += 1;
    writeFileSync(join(d, "manifest.json"), JSON.stringify(m));
  });
  assert.equal(count.status, 1);
  assert.match(count.text, /reconciled flag disagrees|manifest parsed is/);
  const state = tampered((d) => writeFileSync(join(d, "state_versions.jsonl"), '{"id":"x"}\n'));
  assert.match(state.text, /the federal layer holds none/);
});

test("a skipped URL that is in scope, and a fetched URL the log never requested, fail", () => {
  const hidden = tampered((d) => rewrite(d, "crawl_ledger.jsonl", (rows) => rows.map((x) => (x.url === U("gone") ? { ...x, bucket: "skipped", reason: "not fetched: looked boring" } : x))));
  assert.match(hidden.text, /in scope and skipped/);
  const unlogged = tampered((d) => rewrite(d, "crawl_log.jsonl", (rows) => rows.filter((x) => x.url !== U("fafsa"))));
  assert.match(unlogged.text, /in scope and never requested/);
});

test("build:dataset refuses an unfinished crawl unless --partial, and a partial dataset does not validate", async () => {
  const saved = cache;
  cache = freshCache();
  const io = fakeIo(sampleRoute(routes));
  await crawlAll(new Fetcher("run-part", "i1", io), { limit: 5 });
  writeFileSync(paths.run(), JSON.stringify({ run_id: "run-part" }));
  const dir = mkdtempSync(join(tmpdir(), "mgh-partial-"));
  const refused = run("build.ts", ["--out", dir]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /the crawl is incomplete: \d+ in-scope URL/);
  assert.equal(run("build.ts", ["--out", dir, "--partial"]).status, 0);
  const v = run("validate.ts", ["--layer", "federal", "--dir", dir]);
  assert.equal(v.status, 1);
  assert.match(v.stdout + v.stderr, /the crawl was incomplete when this dataset was built/);
  cache = saved;
  process.env.MGH_CACHE_DIR = saved;
});

test("no dataset is built from a crawl the host refused", async () => {
  const saved = cache;
  cache = freshCache();
  const io = fakeIo(sampleRoute({ ...routes, [U("fafsa")]: { status: 429, headers: html } }));
  await assert.rejects(crawlAll(new Fetcher("run-refused", "i1", io), { limit: null }), /refusal from www.usa.gov: status 429/);
  writeFileSync(paths.run(), JSON.stringify({ run_id: "run-refused" }));
  const r = run("build.ts", ["--out", mkdtempSync(join(tmpdir(), "mgh-refused-")), "--partial"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /the host refused during this run/);
  cache = saved;
  process.env.MGH_CACHE_DIR = saved;
});
