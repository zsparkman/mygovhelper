import assert from "node:assert/strict";
import { test } from "node:test";
import { ROBOTS_URL, USER_AGENT } from "../ingest/src/config.ts";
import type { LogEntry } from "../ingest/src/fetcher.ts";
import { checkPoliteness } from "../ingest/src/politeness.ts";
import { parseRobots } from "../ingest/src/robots.ts";
import { fixtureText } from "./helpers.ts";

const rules = parseRobots(fixtureText("robots.txt"));
const T0 = Date.UTC(2026, 11, 3, 20, 0, 0);

/** Build a log from (url, start offset in seconds) pairs. Each request takes 0.5 s. */
function log(rows: [string, number, Partial<LogEntry>?][]): LogEntry[] {
  return rows.map(([url, at, patch], seq) => {
    const started_ms = T0 + at * 1000;
    const kind = url === ROBOTS_URL ? "robots" : "page";
    return {
      seq,
      run_id: "r1",
      invocation: "i1",
      kind,
      url,
      host: "www.usa.gov",
      attempt: 1,
      started_at: new Date(started_ms).toISOString(),
      ended_at: new Date(started_ms + 500).toISOString(),
      started_ms,
      ended_ms: started_ms + 500,
      status: 200,
      outcome: "ok",
      error: null,
      bytes: 1,
      sha256: "x",
      content_type: "text/html",
      location: null,
      conditional: false,
      user_agent: USER_AGENT,
      delay_s: 10,
      ...(kind === "robots" ? { robots: rules } : {}),
      ...patch,
    } as LogEntry;
  });
}
const U = (p: string) => `https://www.usa.gov/${p}`;
const problems = (rows: [string, number, Partial<LogEntry>?][]) => checkPoliteness(log(rows)).problems;

test("a polite log passes and reports its shortest gap", () => {
  const r = checkPoliteness(log([[ROBOTS_URL, 0], [U("a"), 11.5], [U("b"), 23]]));
  assert.deepEqual(r.problems, []);
  assert.equal(r.min_gap_s, 11);
  assert.equal(r.required_delay_s, 10);
  assert.equal(r.requests, 3);
});

test("a same-host gap shorter than the delay fails", () => {
  assert.match(problems([[ROBOTS_URL, 0], [U("a"), 11.5], [U("b"), 21.9]])[0]!, /gap of 9\.900s .* shorter than the 10s delay/);
});

test("a gap exactly at the delay passes; the gap is measured from the end of the previous request", () => {
  assert.deepEqual(problems([[ROBOTS_URL, 0], [U("a"), 10.5]]), []);
  assert.equal(problems([[ROBOTS_URL, 0], [U("a"), 10.4]]).length, 1);
});

test("overlapping requests fail as more than one connection", () => {
  assert.match(problems([[ROBOTS_URL, 0], [U("a"), 0.2]])[0]!, /overlaps/);
});

test("any request after a refusal fails", () => {
  const p = problems([[ROBOTS_URL, 0], [U("a"), 11, { status: 403, outcome: "refusal" }], [U("b"), 3600]]);
  assert.equal(p.length, 1);
  assert.match(p[0]!, /request after a refusal/);
  assert.deepEqual(problems([[ROBOTS_URL, 0], [U("a"), 11, { status: 429, outcome: "refusal" }]]), []);
});

test("a URL fetched twice fails; a retry after an infrastructure fault does not", () => {
  assert.match(problems([[ROBOTS_URL, 0], [U("a"), 11], [U("a"), 22]])[0]!, /fetched twice/);
  assert.deepEqual(problems([[ROBOTS_URL, 0], [U("a"), 11, { status: 503, outcome: "transient" }], [U("a"), 45]]), []);
  const five = problems([[ROBOTS_URL, 0], ...[11, 45, 110, 240, 380].map((t): [string, number, Partial<LogEntry>] => [U("a"), t, { status: 503, outcome: "transient" }])]);
  assert.match(five[0]!, /attempt 5/);
});

test("a disallowed path fails", () => {
  assert.match(problems([[ROBOTS_URL, 0], [U("node/12"), 11]])[0]!, /robots.txt disallows/);
});

test("an invocation that does not start with robots.txt fails", () => {
  const p = problems([[U("a"), 0]]);
  assert.ok(p.some((x) => /first request of invocation/.test(x)));
  assert.ok(p.some((x) => /before robots.txt was read/.test(x)));
  const second = problems([[ROBOTS_URL, 0], [U("a"), 11], [U("b"), 5000, { invocation: "i2" }]]);
  assert.ok(second.some((x) => /first request of invocation i2/.test(x)));
});

test("a second invocation may read robots.txt again", () => {
  assert.deepEqual(problems([[ROBOTS_URL, 0], [U("a"), 11], [ROBOTS_URL, 5000, { invocation: "i2" }], [U("b"), 5011, { invocation: "i2" }]]), []);
});

test("a larger crawl-delay in robots.txt raises the required gap", () => {
  const slow = parseRobots("User-agent: *\nCrawl-delay: 30\n");
  const p = problems([[ROBOTS_URL, 0, { robots: slow }], [U("a"), 12, { delay_s: 30 }]]);
  assert.match(p[0]!, /shorter than the 30s delay/);
  assert.deepEqual(problems([[ROBOTS_URL, 0, { robots: slow }], [U("a"), 31, { delay_s: 30 }]]), []);
});

test("a wrong user agent and an empty log fail", () => {
  assert.match(problems([[ROBOTS_URL, 0, { user_agent: "curl/8" }]])[0]!, /user agent/);
  assert.deepEqual(checkPoliteness([]).problems, ["the crawl log is empty"]);
});
