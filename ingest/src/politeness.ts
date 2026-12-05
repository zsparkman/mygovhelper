// Politeness rules checked against a crawl log. The log is the evidence; nothing is assumed.
import { DELAY_FLOOR_S, MAX_REQUESTS_PER_RUN, USER_AGENT } from "./config.ts";
import type { LogEntry } from "./fetcher.ts";
import { type RobotsRules, effectiveDelayS, isAllowed, pathOf } from "./robots.ts";

export interface PolitenessReport {
  problems: string[];
  requests: number;
  hosts: string[];
  invocations: number;
  robots_fetches: number;
  min_gap_s: number | null;
  required_delay_s: number;
  retries: number;
  refusals: number;
  by_status: Record<string, number>;
  by_kind: Record<string, number>;
  first_request: string | null;
  last_request: string | null;
}

export function checkPoliteness(log: LogEntry[]): PolitenessReport {
  const problems: string[] = [];
  const entries = [...log].sort((a, b) => a.started_ms - b.started_ms || a.seq - b.seq);
  const by_status: Record<string, number> = {};
  const by_kind: Record<string, number> = {};
  let minGap: number | null = null;
  let requiredDelay = DELAY_FLOOR_S;
  let retries = 0;

  const lastEnd = new Map<string, LogEntry>();
  const refused = new Map<string, LogEntry>();
  const rules = new Map<string, RobotsRules>();
  const delay = new Map<string, number>();
  const completed = new Map<string, LogEntry>();
  const attempts = new Map<string, number>();
  const seenInvocation = new Set<string>();
  const perRun = new Map<string, number>();

  if (!entries.length) problems.push("the crawl log is empty");

  for (const e of entries) {
    const where = `seq ${e.seq} ${e.url}`;
    by_status[String(e.status ?? "no response")] = (by_status[String(e.status ?? "no response")] ?? 0) + 1;
    by_kind[e.kind] = (by_kind[e.kind] ?? 0) + 1;
    perRun.set(e.run_id, (perRun.get(e.run_id) ?? 0) + 1);

    if (e.user_agent !== USER_AGENT) problems.push(`${where}: user agent is not the CONFIG D8 string`);
    if (e.ended_ms < e.started_ms) problems.push(`${where}: ends before it starts`);

    // Robots first, in every invocation.
    if (!seenInvocation.has(e.invocation)) {
      seenInvocation.add(e.invocation);
      if (e.kind !== "robots" || e.url !== `https://${e.host}/robots.txt`) problems.push(`${where}: the first request of invocation ${e.invocation} is not robots.txt`);
    }

    // No request after a refusal.
    const r = refused.get(e.host);
    if (r) problems.push(`${where}: request after a refusal (seq ${r.seq}, status ${r.status}, ${r.ended_at})`);

    // Same-host gap: this request starts no sooner than the delay after the previous one ended.
    const prev = lastEnd.get(e.host);
    const need = Math.max(DELAY_FLOOR_S, delay.get(e.host) ?? 0, e.delay_s ?? 0);
    requiredDelay = Math.max(requiredDelay, need);
    if (prev) {
      const gap = (e.started_ms - prev.ended_ms) / 1000;
      if (minGap === null || gap < minGap) minGap = gap;
      if (e.started_ms < prev.ended_ms) problems.push(`${where}: overlaps the previous request to ${e.host} (more than one connection)`);
      else if (gap < need) problems.push(`${where}: gap of ${gap.toFixed(3)}s after seq ${prev.seq} is shorter than the ${need}s delay`);
    }
    if (e.delay_s < need) problems.push(`${where}: ran with a ${e.delay_s}s delay; ${need}s is required`);

    // Disallowed paths, judged by the robots.txt this invocation read.
    if (e.kind !== "robots") {
      const rr = rules.get(`${e.invocation} ${e.host}`);
      if (!rr) problems.push(`${where}: requested before robots.txt was read in this invocation`);
      else if (!isAllowed(rr, pathOf(e.url))) problems.push(`${where}: robots.txt disallows this path`);
    }

    // No URL fetched twice. A retry is allowed only after an infrastructure fault, at most three times.
    if (e.kind === "robots") {
      const key = `${e.invocation} ${e.url}`;
      if (completed.has(key)) problems.push(`${where}: robots.txt fetched twice in one invocation`);
      if (e.outcome !== "transient") completed.set(key, e);
    } else {
      const key = `${e.run_id} ${e.url}`;
      const done = completed.get(key);
      if (done) problems.push(`${where}: URL fetched twice in one run (first at seq ${done.seq})`);
      const n = (attempts.get(key) ?? 0) + 1;
      attempts.set(key, n);
      if (n > 1) retries += 1;
      if (n > 4) problems.push(`${where}: attempt ${n}; the limit is one request and three retries`);
      if (e.outcome !== "transient") completed.set(key, e);
    }

    if (e.kind === "robots" && e.robots) {
      rules.set(`${e.invocation} ${e.host}`, e.robots);
      delay.set(e.host, Math.max(delay.get(e.host) ?? 0, effectiveDelayS(e.robots)));
    }
    if (e.outcome === "refusal" || e.status === 403 || e.status === 429) refused.set(e.host, e);
    lastEnd.set(e.host, e);
  }

  for (const [run, n] of perRun) if (n > MAX_REQUESTS_PER_RUN) problems.push(`run ${run}: ${n} requests exceed the ceiling of ${MAX_REQUESTS_PER_RUN}`);

  return {
    problems,
    requests: entries.length,
    hosts: [...new Set(entries.map((e) => e.host))],
    invocations: seenInvocation.size,
    robots_fetches: by_kind.robots ?? 0,
    min_gap_s: minGap,
    required_delay_s: requiredDelay,
    retries,
    refusals: refused.size,
    by_status,
    by_kind,
    first_request: entries[0]?.started_at ?? null,
    last_request: entries[entries.length - 1]?.ended_at ?? null,
  };
}
