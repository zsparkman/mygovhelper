import { freshCache } from "./setup.ts";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { MAX_REQUESTS_PER_RUN, ROBOTS_URL, SITEMAP_URL, USER_AGENT } from "../ingest/src/config.ts";
import { crawlAll } from "../ingest/src/crawler.ts";
import { CapError, Fetcher, RefusalError, RobotsUnavailableError, readLog, readMeta } from "../ingest/src/fetcher.ts";
import { checkPoliteness } from "../ingest/src/politeness.ts";
import { type Route, fakeIo, fixture, sampleRoute } from "./helpers.ts";

const PAGE = "https://www.usa.gov/real-id";
const html = { "content-type": "text/html; charset=utf-8" };
const sitemap = (urls: string[]): Route => ({ status: 200, body: `<urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`, headers: { "content-type": "text/xml" } });
beforeEach(() => {
  freshCache();
});
let n = 0;
const runId = () => `run-${process.pid}-${++n}`;

test("every request carries the D8 user agent and waits the delay plus margin after the previous one ends", async () => {
  const io = fakeIo(sampleRoute());
  const f = new Fetcher(runId(), "i1", io);
  await f.loadRobots();
  await f.get(PAGE, "page");
  await f.get("https://www.usa.gov/fafsa", "page");
  assert.deepEqual(io.calls.map((c) => c.url), [ROBOTS_URL, PAGE, "https://www.usa.gov/fafsa"]);
  for (const c of io.calls) assert.equal(c.headers["User-Agent"], USER_AGENT);
  // Each request takes 400 ms on the fake clock; the next starts 11 s after it ends.
  assert.equal(io.calls[1]!.at - io.calls[0]!.at, 400 + 11_000);
  assert.equal(io.calls[2]!.at - io.calls[1]!.at, 400 + 11_000);
  assert.equal(f.delaySeconds, 10);
});

test("a larger crawl-delay in robots.txt replaces the floor", async () => {
  const io = fakeIo(sampleRoute({ [ROBOTS_URL]: { status: 200, body: "User-agent: *\nCrawl-delay: 25\n" } }));
  const f = new Fetcher(runId(), "i1", io);
  await f.loadRobots();
  await f.get(PAGE, "page");
  assert.equal(f.delaySeconds, 25);
  assert.ok(io.calls[1]!.at - io.calls[0]!.at >= 400 + 26_000);
});

test("a URL is requested once per run: the second get is served from the cache", async () => {
  const io = fakeIo(sampleRoute());
  const f = new Fetcher(runId(), "i1", io);
  await f.loadRobots();
  const first = await f.get(PAGE, "page");
  const again = await f.get(PAGE, "page");
  assert.equal(first.fromCache, false);
  assert.equal(again.fromCache, true);
  assert.deepEqual(again.body, fixture("real-id.html"));
  assert.equal(io.calls.filter((c) => c.url === PAGE).length, 1);
});

test("a path robots.txt disallows is never requested", async () => {
  const io = fakeIo(sampleRoute());
  const f = new Fetcher(runId(), "i1", io);
  await f.loadRobots();
  await assert.rejects(f.get("https://www.usa.gov/node/1", "page"), /disallows/);
  await assert.rejects(f.get("https://example.gov/x", "page"), /disallows|off www.usa.gov/);
  assert.equal(io.calls.length, 1);
});

for (const status of [403, 429, 401]) {
  test(`HTTP ${status} stops the host at once: no retry, and no later request`, async () => {
    const io = fakeIo(sampleRoute({ [PAGE]: { status, body: "no", headers: html } }));
    const f = new Fetcher(runId(), "i1", io);
    await f.loadRobots();
    await assert.rejects(f.get(PAGE, "page"), RefusalError);
    await assert.rejects(f.get("https://www.usa.gov/fafsa", "page"), RefusalError);
    assert.equal(io.calls.length, 2);
    // A new invocation of the same run reads the refusal from the log and makes no request at all.
    const io2 = fakeIo(sampleRoute(), io.clock.t + 3_600_000);
    const again = new Fetcher(f.runId, "i2", io2);
    await assert.rejects(again.loadRobots(), RefusalError);
    assert.equal(io2.calls.length, 0);
  });
}

test("a CAPTCHA page on HTTP 200 is a refusal", async () => {
  const io = fakeIo(sampleRoute({ [PAGE]: { status: 200, body: "<html><body>Please complete the CAPTCHA to continue</body></html>", headers: html } }));
  const f = new Fetcher(runId(), "i1", io);
  await f.loadRobots();
  await assert.rejects(f.get(PAGE, "page"), RefusalError);
  assert.equal(readMeta(PAGE)?.run_id === f.runId, false);
});

test("an unusable robots.txt means the host is not crawled", async () => {
  for (const r of [{ status: 404, body: "nope" }, { status: 200, body: "<html>hello</html>" }, { status: 500, body: "" }] as Route[]) {
    const io = fakeIo(sampleRoute({ [ROBOTS_URL]: r }));
    await assert.rejects(new Fetcher(runId(), "i1", io).loadRobots(), RobotsUnavailableError);
    assert.equal(io.calls.length, 1);
  }
});

test("a 5xx or a network error is retried three times with backoff, then deferred", async () => {
  const io = fakeIo((url, nth) => (url === PAGE ? (nth % 2 ? { status: 503, body: "", headers: html } : { status: 0, error: "socket hang up" }) : sampleRoute()(url, nth)));
  const f = new Fetcher(runId(), "i1", io);
  await f.loadRobots();
  const { meta, body } = await f.get(PAGE, "page");
  assert.equal(io.calls.filter((c) => c.url === PAGE).length, 4);
  assert.equal(meta.outcome, "transient");
  assert.equal(meta.attempts, 4);
  assert.equal(body, null);
  assert.deepEqual(io.sleeps.filter((s) => [30_000, 60_000, 120_000].includes(s)), [30_000, 60_000, 120_000]);
  // Deferred, not re-selected: the run does not request it again (disposition 18).
  await f.get(PAGE, "page");
  assert.equal(io.calls.filter((c) => c.url === PAGE).length, 4);
  assert.deepEqual(checkPoliteness(readLog()).problems, []);
});

test("a transient fault that clears is a normal fetch", async () => {
  const io = fakeIo((url, nth) => (url === PAGE && nth === 1 ? { status: 502, body: "", headers: html } : sampleRoute()(url, nth)));
  const f = new Fetcher(runId(), "i1", io);
  await f.loadRobots();
  const { meta } = await f.get(PAGE, "page");
  assert.equal(meta.outcome, "ok");
  assert.equal(meta.attempts, 2);
});

test("a redirect and a 404 are recorded and not followed or retried", async () => {
  const io = fakeIo(sampleRoute({ [PAGE]: { status: 301, headers: { location: "/elsewhere" } } }));
  const f = new Fetcher(runId(), "i1", io);
  await f.loadRobots();
  const moved = await f.get(PAGE, "page");
  assert.deepEqual([moved.meta.outcome, moved.meta.status, moved.meta.location, moved.body], ["redirect", 301, "/elsewhere", null]);
  const gone = await f.get("https://www.usa.gov/developer", "page");
  assert.deepEqual([gone.meta.outcome, gone.meta.status, gone.body], ["http_error", 404, null]);
  assert.equal(io.calls.length, 3);
});

test("a new run revalidates an older run's body with a conditional request", async () => {
  const etag = { ...html, etag: '"v1"', "last-modified": "Wed, 02 Dec 2026 10:00:00 GMT" };
  const io1 = fakeIo(sampleRoute({ [PAGE]: { status: 200, body: fixture("real-id.html"), headers: etag } }));
  const first = new Fetcher(runId(), "i1", io1);
  await first.loadRobots();
  const a = await first.get(PAGE, "page");

  const io2 = fakeIo((url, nth, headers) => (url === PAGE ? (headers["If-None-Match"] === '"v1"' ? { status: 304 } : { status: 500 }) : sampleRoute()(url, nth)), io1.clock.t + 7 * 86_400_000);
  const second = new Fetcher(runId(), "i1", io2);
  await second.loadRobots();
  const b = await second.get(PAGE, "page");
  const call = io2.calls.find((c) => c.url === PAGE)!;
  assert.equal(call.headers["If-None-Match"], '"v1"');
  assert.equal(call.headers["If-Modified-Since"], "Wed, 02 Dec 2026 10:00:00 GMT");
  assert.equal(b.meta.outcome, "not_modified");
  assert.equal(b.meta.sha256, a.meta.sha256);
  assert.deepEqual(b.body, fixture("real-id.html"));
  assert.notEqual(b.meta.fetched_at, a.meta.fetched_at);
  assert.equal(b.meta.run_id, second.runId);
});

test("the request ceiling stops the run", async () => {
  const id = runId();
  const io = fakeIo(sampleRoute());
  const f = new Fetcher(id, "i1", io);
  await f.loadRobots();
  (f as unknown as { requests: number }).requests = MAX_REQUESTS_PER_RUN;
  await assert.rejects(f.get(PAGE, "page"), CapError);
  assert.equal(io.calls.length, 1);
});

test("the crawl loop: robots first, then the sitemap, then in-scope URLs only, with --limit and resume", async () => {
  const urls = [PAGE, "https://www.usa.gov/es/real-id", "https://www.usa.gov/agencies/internal-revenue-service", "https://www.usa.gov/node/7", "https://www.usa.gov/fafsa", "https://www.usa.gov/states/california"];
  const route = sampleRoute({ [SITEMAP_URL]: sitemap(urls) });
  const id = runId();
  const io = fakeIo(route);
  const part = await crawlAll(new Fetcher(id, "i1", io), { limit: 2 });
  assert.deepEqual([part.state, part.sitemap_urls, part.in_scope, part.pages_this_invocation], ["limit_reached", 6, 4, 2]);
  assert.deepEqual(io.calls.map((c) => c.url), [ROBOTS_URL, SITEMAP_URL, PAGE, "https://www.usa.gov/agencies/internal-revenue-service"]);

  const io2 = fakeIo(route, io.clock.t + 60_000);
  const rest = await crawlAll(new Fetcher(id, "i2", io2), { limit: null });
  assert.deepEqual([rest.state, rest.already_done, rest.pages_this_invocation], ["done", 2, 2]);
  // The resumed invocation reads robots.txt again, reuses the cached sitemap, and skips what is done.
  assert.deepEqual(io2.calls.map((c) => c.url), [ROBOTS_URL, "https://www.usa.gov/states/california", "https://www.usa.gov/fafsa"]);
  const log = readLog().filter((e) => e.run_id === id);
  assert.equal(log.length, 7);
  assert.deepEqual(checkPoliteness(log).problems, []);
});
