// One roster crawl, offline, for the tests. It is not a test file: a test starts it as a child process with
// MGH_SOURCE and MGH_CACHE_DIR set, because the fetcher takes its host and its cache from those when it loads.
// It follows ingest/src/crawl-source.ts step for step (the old log moved aside, a new run file, robots.txt, the
// index page, then the pages the fetched index names) through the real Fetcher, with a scripted transport.
// Usage: MGH_SOURCE=<source> MGH_CACHE_DIR=<dir> node tests/roster-crawl.ts <run-id> <start-ms>
// Every 200 carries an ETag. A request that names that ETag is answered 304 with no body.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { CDC_INDEX_URL, parseCdcIndex } from "../ingest/sources/cdc-w2w.ts";
import { MEDICAID_URL } from "../ingest/sources/medicaid-state-contacts.ts";
import { HOST, ROBOTS_URL, SOURCE_KEY, cacheDir, paths } from "../ingest/src/config.ts";
import { Fetcher, isoSeconds, readMeta } from "../ingest/src/fetcher.ts";
import { decodeBody, load } from "../ingest/src/html.ts";
import { type Route, TESTS, fakeIo } from "./helpers.ts";
import { join } from "node:path";

const [runId, startMs] = process.argv.slice(2);
if (!runId || !startMs || SOURCE_KEY === "usa-gov") {
  console.error("usage: MGH_SOURCE=cdc-w2w|medicaid-state-contacts node tests/roster-crawl.ts <run-id> <start-ms>");
  process.exit(2);
}
const FX = (...p: string[]) => readFileSync(join(TESTS, "fixtures", ...p));
const html = { "content-type": "text/html" };
const pages: Record<string, Buffer> =
  SOURCE_KEY === "cdc-w2w"
    ? { [CDC_INDEX_URL]: FX("www.cdc.gov", "nchs_w2w_index.htm"), "https://www.cdc.gov/nchs/w2w/california.htm": FX("www.cdc.gov", "nchs_w2w_california.htm") }
    : { [MEDICAID_URL]: FX("www.medicaid.gov", "where-can-people-get-help-medicaid-chip.html") };

const io = fakeIo((url, _nth, headers): Route => {
  if (url === ROBOTS_URL) return { status: 200, body: FX(HOST, "robots.txt"), headers: { "content-type": "text/plain" } };
  const body = pages[url];
  // The saved CDC samples are the index and one state page. Every other state page answers 404 here.
  if (!body) return { status: 404, body: "<html><body><h1>Page not found</h1></body></html>", headers: html };
  const etag = `"v1-${body.length}"`;
  if (headers["If-None-Match"] === etag) return { status: 304, headers: { etag } };
  return { status: 200, body, headers: { ...html, etag } };
}, Number(startMs));

mkdirSync(cacheDir(), { recursive: true });
if (existsSync(paths.run()) && existsSync(paths.log())) {
  const old = JSON.parse(readFileSync(paths.run(), "utf8")) as { run_id: string };
  renameSync(paths.log(), paths.log().replace(/\.jsonl$/, `.${old.run_id}.jsonl`));
}
writeFileSync(paths.run(), JSON.stringify({ run_id: runId, started_at: isoSeconds(Number(startMs)) }, null, 1));

const fetcher = new Fetcher(runId, "i1", io);
await fetcher.loadRobots();
const home = SOURCE_KEY === "cdc-w2w" ? CDC_INDEX_URL : MEDICAID_URL;
const first = await fetcher.get(home, "page");
console.log(`${first.meta.status} ${first.meta.outcome} ${home}`);
if (SOURCE_KEY === "cdc-w2w") {
  if (!first.body) throw new Error("the index page was not fetched");
  const links = parseCdcIndex(load(decodeBody(first.body, readMeta(home)?.content_type ?? null).text), home);
  for (const url of links.map((l) => l.url).filter((u) => new URL(u).host === HOST && fetcher.allowed(u))) await fetcher.get(url, "page");
}
console.log(`crawl done: ${fetcher.requestCount} requests`);
