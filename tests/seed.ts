// Offline caches for the end-to-end tests: a scripted USA.gov crawl through the real fetcher, and the two
// roster sources written as their crawls would write them. Import ./setup.ts before this file.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CDC_INDEX_URL, parseCdcIndex } from "../ingest/sources/cdc-w2w.ts";
import { MEDICAID_URL } from "../ingest/sources/medicaid-state-contacts.ts";
import { SITEMAP_URL, SOURCE_HOSTS, USER_AGENT, paths } from "../ingest/src/config.ts";
import { crawlAll } from "../ingest/src/crawler.ts";
import { Fetcher, type LogEntry } from "../ingest/src/fetcher.ts";
import { load } from "../ingest/src/html.ts";
import { parseRobots } from "../ingest/src/robots.ts";
import { TESTS, fakeIo, index, sampleRoute } from "./helpers.ts";
import { freshCache } from "./setup.ts";

const FX = (...p: string[]) => readFileSync(join(TESTS, "fixtures", ...p));
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const STATE_GOVERNMENTS = "https://www.usa.gov/state-governments";
const CDC_CA = "https://www.cdc.gov/nchs/w2w/california.htm";
const html = { "content-type": "text/html" };

/** Write one roster source's cache as its crawl would: robots.txt first, then each page, 11 seconds apart. */
function seedSource(cache: string, source: "cdc-w2w" | "medicaid-state-contacts", robots: Buffer, pages: { url: string; body: Buffer | null }[]): void {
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

/**
 * A fresh cache that holds a USA.gov crawl of the saved sample pages. With `limit`, the crawl stops after that
 * many pages, the way `npm run crawl -- --limit N` does. Without it the crawl is complete and both roster
 * sources are in the cache too, so build:dataset and build:state both run.
 */
export async function seedCache(opts: { limit?: number; runId?: string } = {}): Promise<string> {
  const cache = freshCache();
  const runId = opts.runId ?? "run-seed";
  const sitemap = [...Object.keys(index).filter((u) => index[u]!.file.endsWith(".html")), STATE_GOVERNMENTS];
  const io = fakeIo(
    sampleRoute({
      [SITEMAP_URL]: { status: 200, body: `<urlset>${sitemap.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`, headers: { "content-type": "text/xml" } },
      [STATE_GOVERNMENTS]: { status: 200, body: FX("state-layer", "state-governments.html"), headers: html },
    }),
  );
  const result = await crawlAll(new Fetcher(runId, "i1", io), { limit: opts.limit ?? null });
  assert.equal(result.state, opts.limit === undefined ? "done" : "limit_reached");
  writeFileSync(paths.run(), JSON.stringify({ run_id: runId, started_at: "2026-12-03T20:00:00Z" }));
  if (opts.limit !== undefined) return cache;
  // The saved CDC samples are the index and one state page. Every other state page answers 404 here.
  const cdcIndex = FX("www.cdc.gov", "nchs_w2w_index.htm");
  const links = parseCdcIndex(load(cdcIndex.toString("utf8")), CDC_INDEX_URL);
  seedSource(cache, "cdc-w2w", FX("www.cdc.gov", "robots.txt"), [{ url: CDC_INDEX_URL, body: cdcIndex }, ...links.map((l) => ({ url: l.url, body: l.url === CDC_CA ? FX("www.cdc.gov", "nchs_w2w_california.htm") : null }))]);
  seedSource(cache, "medicaid-state-contacts", FX("www.medicaid.gov", "robots.txt"), [{ url: MEDICAID_URL, body: FX("www.medicaid.gov", "where-can-people-get-help-medicaid-chip.html") }]);
  return cache;
}
