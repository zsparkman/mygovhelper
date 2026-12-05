// A weekly refresh starts from last week's raw cache and sends conditional requests. A page the host answers
// with 304 is a page whose cached body the host confirmed: the build must parse it exactly as it parsed the 200.
// Found by the first Actions run that restored a cache: every revalidated page had been counted as failed.
import { freshCache } from "./setup.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, test } from "node:test";
import { DATA_DIR, ROBOTS_URL, SITEMAP_URL, paths } from "../ingest/src/config.ts";
import { crawlAll } from "../ingest/src/crawler.ts";
import { buildFromCache } from "../ingest/src/dataset.ts";
import { Fetcher, readLog } from "../ingest/src/fetcher.ts";
import type { Manifest } from "../ingest/src/manifest.ts";
import { type FakeIo, fakeIo, index, sampleRoute } from "./helpers.ts";

const pages = Object.keys(index).filter((u) => index[u]!.file.endsWith(".html"));
const sitemap = { status: 200, body: `<urlset>${pages.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`, headers: { "content-type": "text/xml", etag: '"sitemap-v1"' } };
const serve = sampleRoute({ [SITEMAP_URL]: sitemap });
const WEEK = 7 * 86_400_000;
let cache: string;
const ios: FakeIo[] = [];
const dirs: string[] = [];
const run = (script: string, args: string[]) => spawnSync(process.execPath, [join(DATA_DIR, "ingest", "src", script), ...args], { cwd: DATA_DIR, encoding: "utf8", env: { ...process.env, MGH_CACHE_DIR: cache } });

/** One weekly run: a new run ID, the old log moved aside as `npm run crawl` does, then crawl and build. */
async function week(n: number): Promise<string> {
  const runId = `run-week-${n}`;
  if (n > 1) renameSync(paths.log(), paths.log().replace(/\.jsonl$/, `.run-week-${n - 1}.jsonl`));
  const start = Date.UTC(2026, 11, 7, 10, 17, 0) + (n - 1) * WEEK;
  // Every page carries a validator. From the second week on, the host answers 304 to a request that names it.
  const io = fakeIo((url, nth, headers) => {
    const r = serve(url, nth);
    if (r.status !== 200 || url === ROBOTS_URL) return r;
    const etag = `"v1-${url.length}"`;
    if (url !== SITEMAP_URL && headers["If-None-Match"] === etag) return { status: 304, headers: { etag } };
    return { ...r, headers: { ...r.headers, etag: url === SITEMAP_URL ? '"sitemap-v1"' : etag } };
  }, start);
  ios[n] = io;
  assert.equal((await crawlAll(new Fetcher(runId, "i1", io), { limit: null })).state, "done");
  writeFileSync(paths.run(), JSON.stringify({ run_id: runId, started_at: new Date(start).toISOString() }));
  const out = mkdtempSync(join(tmpdir(), `mgh-week${n}-`));
  const built = run("build.ts", ["--out", out]);
  assert.equal(built.status, 0, built.stdout + built.stderr);
  dirs[n] = out;
  return out;
}

before(async () => {
  cache = freshCache();
  await week(1);
  await week(2);
  await week(3);
});

const manifest = (n: number) => JSON.parse(readFileSync(join(dirs[n]!, "manifest.json"), "utf8")) as Manifest;
const records = (n: number, file: string) => readFileSync(join(dirs[n]!, file), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { id: string; last_checked: string });

test("the second week revalidates every page, and the build holds the same records with a new last_checked", () => {
  const week2 = readLog(paths.log().replace(/\.jsonl$/, ".run-week-2.jsonl"));
  const pageRows = week2.filter((e) => e.kind === "page" && e.status !== 404);
  assert.ok(pageRows.length >= pages.length - 1);
  assert.ok(pageRows.every((e) => e.conditional && e.status === 304 && e.outcome === "not_modified"), "a page was fetched whole in week 2");

  assert.ok(manifest(1).counts.task > 0 && manifest(1).counts.agency > 0 && manifest(1).counts.life_event > 0);
  assert.deepEqual(manifest(2).counts, manifest(1).counts);
  assert.deepEqual(manifest(2).sources[0]!.pages, manifest(1).sources[0]!.pages);
  for (const file of ["tasks.jsonl", "life_events.jsonl", "agencies.jsonl"]) {
    const a = records(1, file);
    const b = records(2, file);
    assert.deepEqual(b.map((r) => ({ ...r, last_checked: "" })), a.map((r) => ({ ...r, last_checked: "" })), file);
    // The page was checked again, a week later, and the record says so.
    for (const [i, r] of b.entries()) assert.ok(r.last_checked > a[i]!.last_checked, `${file} ${r.id}: last_checked did not move`);
  }
});

test("a dataset built from revalidated pages passes validate:dataset, with every record equal to a fresh parse", () => {
  // The cache holds week 3, and --verify-cache compares a dataset with the run that is in the cache.
  const valid3 = run("validate.ts", ["--layer", "federal", "--dir", dirs[3]!, "--verify-cache"]);
  assert.equal(valid3.status, 0, valid3.stdout + valid3.stderr);
  assert.match(valid3.stdout, /validate:dataset --layer federal passed/);
  const valid2 = run("validate.ts", ["--layer", "federal", "--dir", dirs[2]!]);
  assert.equal(valid2.status, 0, valid2.stdout + valid2.stderr);
  assert.deepEqual(buildFromCache("run-week-3").pending, []);
});

test("a body revalidated last week is revalidated again, and the sitemap is always fetched whole", () => {
  const io = ios[3]!;
  const real = "https://www.usa.gov/real-id";
  assert.ok(io.calls.find((c) => c.url === real)!.headers["If-None-Match"], "week 3 fetched a revalidated page whole");
  for (const n of [2, 3]) {
    const call = ios[n]!.calls.find((c) => c.url === SITEMAP_URL)!;
    assert.equal(call.headers["If-None-Match"], undefined);
    assert.equal(call.headers["If-Modified-Since"], undefined);
  }
  assert.deepEqual(manifest(3).counts, manifest(1).counts);
  // The crawl log of the run names the sitemap's hash, so the denominator has evidence of its own.
  const sm = readLog().find((e) => e.run_id === "run-week-3" && e.kind === "sitemap")!;
  assert.equal(sm.outcome, "ok");
  assert.ok(manifest(3).sources[0]!.denominator.evidence.includes(sm.sha256!));
});
