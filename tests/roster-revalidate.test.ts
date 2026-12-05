// A weekly refresh revalidates the roster's index pages too. The host answers 304, the cached body stands, and
// the manifest's denominator evidence names that body's SHA-256. The crawl log of the run must name the same
// hash, or validate:dataset cannot tie the evidence to the run and the refresh never publishes.
// Found by full refresh run 47462995465: www.medicaid.gov answered 304 for its index page, the log row carried
// no hash of the page, and the run ended guard_blocked on its own candidate.
import { freshCache } from "./setup.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, test } from "node:test";
import { CDC_INDEX_URL } from "../ingest/sources/cdc-w2w.ts";
import { MEDICAID_URL } from "../ingest/sources/medicaid-state-contacts.ts";
import { DATA_DIR, ROBOTS_URL, SITEMAP_URL, paths } from "../ingest/src/config.ts";
import { crawlAll } from "../ingest/src/crawler.ts";
import { Fetcher, type LogEntry } from "../ingest/src/fetcher.ts";
import type { Manifest } from "../ingest/src/manifest.ts";
import { TESTS, fakeIo, index, jsonl, sampleRoute } from "./helpers.ts";

const FX = (...p: string[]) => readFileSync(join(TESTS, "fixtures", ...p));
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const tmp = (name: string) => mkdtempSync(join(tmpdir(), `mgh-${name}-`));
const STATE_GOVERNMENTS = "https://www.usa.gov/state-governments";
const WEEK = 7 * 86_400_000;
const ROSTER = [
  { id: "cdc-w2w", home: CDC_INDEX_URL, body: FX("www.cdc.gov", "nchs_w2w_index.htm") },
  { id: "medicaid-state-contacts", home: MEDICAID_URL, body: FX("www.medicaid.gov", "where-can-people-get-help-medicaid-chip.html") },
] as const;
const usaPages = [...Object.keys(index).filter((u) => index[u]!.file.endsWith(".html")), STATE_GOVERNMENTS];
const serve = sampleRoute({
  [SITEMAP_URL]: { status: 200, body: `<urlset>${usaPages.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`, headers: { "content-type": "text/xml" } },
  [STATE_GOVERNMENTS]: { status: 200, body: FX("state-layer", "state-governments.html"), headers: { "content-type": "text/html" } },
});

let cache: string;
const dirs: string[] = [];
const env = () => ({ ...process.env, MGH_CACHE_DIR: cache });
const run = (script: string, args: string[]) => spawnSync(process.execPath, [join(DATA_DIR, "ingest", "src", script), ...args], { cwd: DATA_DIR, encoding: "utf8", env: env() });

/** One weekly run of all three sources, then build:dataset and build:state, the way the refresh job runs them. */
async function week(n: number): Promise<void> {
  const start = Date.UTC(2026, 11, 7, 10, 17, 0) + (n - 1) * WEEK;
  if (n > 1) renameSync(paths.log(), paths.log().replace(/\.jsonl$/, `.run-week-${n - 1}.jsonl`));
  const io = fakeIo((url, nth, headers) => {
    const r = serve(url, nth);
    if (r.status !== 200 || url === ROBOTS_URL || url === SITEMAP_URL) return r;
    const etag = `"v1-${url.length}"`;
    if (headers["If-None-Match"] === etag) return { status: 304, headers: { etag } };
    return { ...r, headers: { ...r.headers, etag } };
  }, start);
  assert.equal((await crawlAll(new Fetcher(`run-week-${n}`, "i1", io), { limit: null })).state, "done");
  writeFileSync(paths.run(), JSON.stringify({ run_id: `run-week-${n}`, started_at: new Date(start).toISOString() }));
  for (const s of ROSTER) {
    const crawl = spawnSync(process.execPath, [join(TESTS, "roster-crawl.ts"), `run-${s.id}-week-${n}`, String(start + 3_600_000)], { cwd: DATA_DIR, encoding: "utf8", env: { ...env(), MGH_SOURCE: s.id } });
    assert.equal(crawl.status, 0, crawl.stdout + crawl.stderr);
  }
  const out = tmp(`roster-week${n}`);
  for (const script of ["build.ts", "build-state.ts"]) {
    const built = run(script, ["--out", out]);
    assert.equal(built.status, 0, built.stdout + built.stderr);
  }
  dirs[n] = out;
}

before(async () => {
  cache = freshCache();
  await week(1);
  await week(2);
});

const manifest = (dir: string) => JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as Manifest;
const logOf = (dir: string, id: string) => jsonl<LogEntry>(join(dir, id === "usa-gov" ? "crawl_log.jsonl" : `crawl_log.${id}.jsonl`));
/** A copy of the week-2 dataset with one change, and what validate:dataset says about it. */
function tampered(change: (dir: string) => void): { status: number | null; text: string } {
  const dir = tmp("roster-tampered");
  cpSync(dirs[2]!, dir, { recursive: true });
  change(dir);
  const r = run("validate.ts", ["--dir", dir]);
  return { status: r.status, text: r.stdout + r.stderr };
}
const editManifest = (fn: (m: Manifest) => void) => (dir: string) => {
  const m = manifest(dir);
  fn(m);
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(m, null, 1) + "\n");
};
const editLog = (id: string, fn: (rows: LogEntry[]) => void) => (dir: string) => {
  const rows = logOf(dir, id);
  fn(rows);
  writeFileSync(join(dir, `crawl_log.${id}.jsonl`), rows.map((r) => JSON.stringify(r) + "\n").join(""));
};
const NOT_NAMED = (id: string) => new RegExp(`source ${id} denominator evidence does not name the SHA-256 of its fetched index page`);

test("in the second week each roster index page is revalidated, and the log names the body the 304 confirmed", () => {
  for (const s of ROSTER) {
    const first = logOf(dirs[1]!, s.id).find((e) => e.url === s.home)!;
    assert.deepEqual([first.status, first.outcome, first.sha256], [200, "ok", sha(s.body)], s.id);
    const second = logOf(dirs[2]!, s.id).find((e) => e.url === s.home)!;
    assert.deepEqual([second.status, second.outcome, second.conditional], [304, "not_modified", true], s.id);
    // The 304 has no body. The page the run stands on is the cached one, and the log row says which.
    assert.equal(second.revalidated_sha256, sha(s.body), `${s.id}: the 304 log row does not name the SHA-256 of the body it revalidated`);
    const evidence = manifest(dirs[2]!).sources.find((x) => x.id === s.id)!.denominator.evidence;
    assert.ok(evidence.includes(`sha256 ${sha(s.body)}`), `${s.id}: ${evidence}`);
  }
  // USA.gov's denominator is the sitemap. It is never requested conditionally, so its log row always carries the hash.
  const sm = logOf(dirs[2]!, "usa-gov").find((e) => e.kind === "sitemap")!;
  assert.deepEqual([sm.status, sm.outcome, sm.conditional], [200, "ok", false]);
  assert.ok(manifest(dirs[2]!).sources[0]!.denominator.evidence.includes(sm.sha256!));
});

test("a dataset built on revalidated index pages passes validate:dataset, with and without the cache", () => {
  const cached = run("validate.ts", ["--dir", dirs[2]!, "--verify-cache"]);
  assert.equal(cached.status, 0, cached.stdout + cached.stderr);
  assert.match(cached.stdout, /validate:dataset --layer all passed/);
  assert.match(cached.stdout, /crawl log \(medicaid-state-contacts\): 2 requests to www.medicaid.gov/);
  assert.match(cached.stdout, /crawl log \(cdc-w2w\): \d+ requests to www.cdc.gov/);
  assert.equal(tampered(() => {}).status, 0);
  assert.deepEqual(manifest(dirs[2]!).counts, manifest(dirs[1]!).counts);
});

test("the refresh publishes a dataset whose roster index pages were revalidated", () => {
  // The case that failed in run 47462995465: last week's dataset is published, and this week's crawl is in the cache.
  const published = tmp("roster-published");
  cpSync(dirs[1]!, published, { recursive: true });
  const output = join(tmp("gh"), "output");
  writeFileSync(output, "");
  const r = spawnSync(process.execPath, [join(DATA_DIR, "ingest", "src", "refresh.ts"), "--skip-crawl", "--published", published, "--scratch", tmp("scratch")], {
    cwd: DATA_DIR,
    encoding: "utf8",
    env: { ...env(), GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(tmp("gh"), "summary") },
  });
  assert.equal(r.status, 0, (r.stdout + r.stderr).split("\n").filter((l) => /FAIL|refresh {2}/.test(l)).join("\n"));
  assert.match(readFileSync(output, "utf8"), /^state=published\npublished=true\nversion=\d{4}-\d{2}-\d{2}(\.\d+)?\n/);
  for (const s of ROSTER) assert.ok(manifest(published).sources.find((x) => x.id === s.id)!.denominator.evidence.includes(`sha256 ${sha(s.body)}`), s.id);
});

test("the validator still fails evidence that does not name the hash of the index page, for every source", () => {
  const other = "0".repeat(64);
  const emptyBody = sha(Buffer.alloc(0));
  for (const s of ROSTER) {
    const at = (m: Manifest) => m.sources.find((x) => x.id === s.id)!.denominator;
    // Another hash, no hash, and the hash of the 304's own empty body: none of them is the page.
    for (const hash of [other, "", emptyBody]) {
      const r = tampered(editManifest((m) => (at(m).evidence = at(m).evidence.replace(/sha256 [0-9a-f]{64}/, `sha256 ${hash}`))));
      assert.equal(r.status, 1, `${s.id} ${hash}`);
      assert.match(r.text, NOT_NAMED(s.id));
    }
    // A 304 row that names no body, or names another body, proves nothing about the page.
    const unnamed = tampered(editLog(s.id, (rows) => delete rows.find((e) => e.url === s.home)!.revalidated_sha256));
    assert.equal(unnamed.status, 1, s.id);
    assert.match(unnamed.text, NOT_NAMED(s.id));
    const wrong = tampered(editLog(s.id, (rows) => (rows.find((e) => e.url === s.home)!.revalidated_sha256 = other)));
    assert.equal(wrong.status, 1, s.id);
    assert.match(wrong.text, NOT_NAMED(s.id));
    // The same holds in the first week, when the index page was fetched whole.
    const dir = tmp("roster-week1-tampered");
    cpSync(dirs[1]!, dir, { recursive: true });
    editManifest((m) => (at(m).evidence = at(m).evidence.replace(/sha256 [0-9a-f]{64}/, `sha256 ${other}`)))(dir);
    const whole = run("validate.ts", ["--dir", dir]);
    assert.equal(whole.status, 1, s.id);
    assert.match(whole.stdout + whole.stderr, NOT_NAMED(s.id));
  }
  const usa = tampered(editManifest((m) => (m.sources[0]!.denominator.evidence = m.sources[0]!.denominator.evidence.replace(/sha256 [0-9a-f]{64}/, `sha256 ${other}`))));
  assert.equal(usa.status, 1);
  assert.match(usa.text, /denominator evidence does not name the SHA-256 of dataset\/sitemap.xml/);
});

test("a revalidated page whose log row names a body other than the ledger's fails", () => {
  // The Medicaid page is its own unit page: 56 ledger rows stand on the one revalidated body.
  const r = tampered((dir) => {
    editLog("medicaid-state-contacts", (rows) => (rows.find((e) => e.url === MEDICAID_URL)!.revalidated_sha256 = "1".repeat(64)))(dir);
    editManifest((m) => {
      const d = m.sources.find((x) => x.id === "medicaid-state-contacts")!.denominator;
      d.evidence = d.evidence.replace(/sha256 [0-9a-f]{64}/, `sha256 ${"1".repeat(64)}`);
    })(dir);
  });
  assert.equal(r.status, 1);
  assert.match(r.text, /state_ledger .*: body SHA-256 differs from crawl_log.medicaid-state-contacts.jsonl/);
});
