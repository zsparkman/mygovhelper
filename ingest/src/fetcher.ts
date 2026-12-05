// The only module that talks to the network. One request at a time, one host, the D8 user agent,
// the D8 delay with margin, an on-disk raw cache keyed by URL, conditional requests against an older
// run's cache, and a hard stop on any refusal (disposition 3).
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DELAY_FLOOR_S,
  DELAY_MARGIN_S,
  HOST,
  MAX_REQUESTS_PER_RUN,
  REQUEST_TIMEOUT_MS,
  RETRY_WAITS_S,
  ROBOTS_URL,
  USER_AGENT,
  paths,
} from "./config.ts";
import { type RobotsRules, effectiveDelayS, isAllowed, parseRobots, pathOf } from "./robots.ts";

export type RequestKind = "robots" | "sitemap" | "page";
export type Outcome = "ok" | "not_modified" | "http_error" | "redirect" | "transient" | "refusal";

export interface LogEntry {
  seq: number;
  run_id: string;
  invocation: string;
  kind: RequestKind;
  url: string;
  host: string;
  attempt: number;
  started_at: string;
  ended_at: string;
  started_ms: number;
  ended_ms: number;
  status: number | null;
  outcome: Outcome;
  error: string | null;
  bytes: number | null;
  /** SHA-256 of the body this response carried. A 304 carries none, so on a 304 this is not the page's hash. */
  sha256: string | null;
  /** On a 304 only: SHA-256 of the cached body the host confirmed, read from the cache when the answer came. */
  revalidated_sha256?: string;
  content_type: string | null;
  location: string | null;
  conditional: boolean;
  user_agent: string;
  /** The delay in force when the request was made, in seconds. */
  delay_s: number;
  /** On a robots.txt request that returned 200: the rules every later request is held to. */
  robots?: RobotsRules;
}

export interface CacheMeta {
  url: string;
  kind: RequestKind;
  run_id: string;
  /** Final status for this URL in this run. 200 also covers a 304 revalidation of an older body. */
  status: number | null;
  outcome: Outcome;
  error: string | null;
  location: string | null;
  /** UTC time of the fetch that produced or revalidated the body, to the second. */
  fetched_at: string;
  content_type: string | null;
  etag: string | null;
  last_modified: string | null;
  bytes: number | null;
  sha256: string | null;
  attempts: number;
}

export class RefusalError extends Error {}
export class CapError extends Error {}
export class RobotsUnavailableError extends Error {}

const REFUSAL_STATUS = new Set([401, 403, 407, 429]);
const REFUSAL_BODY = /captcha|cf-challenge|challenge-platform|are you a (human|robot)|unusual traffic|access denied|request unsuccessful|incapsula|pardon our interruption/i;

/** A CAPTCHA or block page: refusal text on a page that lacks the site's own main-content shell. */
export function looksLikeRefusalPage(body: Buffer): boolean {
  const text = body.toString("latin1");
  if (/id="main-content"/.test(text)) return false;
  return REFUSAL_BODY.test(text);
}

export const sha256 = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex");
export const isoSeconds = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The transport, clock, and sleep. Tests replace them; the crawl uses the defaults. */
export interface FetcherIo {
  fetch: (url: string, init: { headers: Record<string, string>; redirect: "manual"; signal: AbortSignal }) => Promise<{ status: number; headers: { get(name: string): string | null }; arrayBuffer(): Promise<ArrayBuffer> }>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}
const defaultIo: FetcherIo = { fetch: (url, init) => fetch(url, init), now: () => Date.now(), sleep: realSleep };

export function readLog(file: string = paths.log()): LogEntry[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as LogEntry);
}

export function cacheKey(url: string): string {
  return sha256(url);
}

export function readMeta(url: string): CacheMeta | null {
  const file = join(paths.raw(), `${cacheKey(url)}.json`);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as CacheMeta) : null;
}

export function readBody(url: string): Buffer | null {
  const file = join(paths.raw(), `${cacheKey(url)}.bin`);
  return existsSync(file) ? readFileSync(file) : null;
}

export class Fetcher {
  readonly runId: string;
  readonly invocation: string;
  private seq: number;
  private requests: number;
  private lastEndMs: number;
  private delayS: number;
  private refused: string | null;
  rules: RobotsRules | null = null;
  private io: FetcherIo;

  constructor(runId: string, invocation: string, io: FetcherIo = defaultIo) {
    this.io = io;
    this.runId = runId;
    this.invocation = invocation;
    mkdirSync(paths.raw(), { recursive: true });
    const log = readLog();
    const mine = log.filter((e) => e.run_id === runId);
    this.seq = log.length;
    this.requests = mine.length;
    this.lastEndMs = log.length ? Math.max(...log.map((e) => e.ended_ms)) : 0;
    // Until this invocation reads robots.txt, hold to the largest delay this log has seen.
    this.delayS = Math.max(DELAY_FLOOR_S, ...log.map((e) => e.delay_s));
    const refusal = log.find((e) => e.outcome === "refusal");
    this.refused = refusal ? `${refusal.url} at ${refusal.ended_at}` : null;
  }

  get requestCount(): number {
    return this.requests;
  }
  get delaySeconds(): number {
    return this.delayS;
  }

  /** Fetch robots.txt. Called first in every invocation (disposition 21). */
  async loadRobots(): Promise<RobotsRules> {
    const { entry, body } = await this.request(ROBOTS_URL, "robots", null);
    if (entry.status !== 200 || !body || !/user-agent\s*:/i.test(body.toString("latin1"))) {
      throw new RobotsUnavailableError(`robots.txt was not usable (status ${entry.status}, outcome ${entry.outcome}); the host is not crawled in this run`);
    }
    return this.rules!;
  }

  allowed(url: string): boolean {
    if (!this.rules) throw new Error("robots.txt has not been loaded");
    return new URL(url).host === HOST && isAllowed(this.rules, pathOf(url));
  }

  /**
   * Fetch one URL at most once per run. A URL that already has a result in this run is returned from
   * the cache with no request. Retries happen only for infrastructure faults (disposition 2).
   */
  async get(url: string, kind: RequestKind): Promise<{ meta: CacheMeta; body: Buffer | null; fromCache: boolean }> {
    const prior = readMeta(url);
    if (prior && prior.run_id === this.runId) return { meta: prior, body: readBody(url), fromCache: true };
    if (!this.allowed(url)) throw new Error(`refusing to fetch a path robots.txt disallows: ${url}`);

    let attempts = 0;
    for (;;) {
      attempts += 1;
      const { entry, body } = await this.request(url, kind, prior);
      if (entry.outcome === "transient" && attempts <= RETRY_WAITS_S.length) {
        await this.io.sleep(RETRY_WAITS_S[attempts - 1]! * 1000);
        continue;
      }
      const reused = entry.outcome === "not_modified";
      const meta: CacheMeta = {
        url,
        kind,
        run_id: this.runId,
        status: reused ? 200 : entry.status,
        outcome: entry.outcome,
        error: entry.error,
        location: entry.location,
        fetched_at: isoSeconds(entry.ended_ms),
        content_type: reused ? prior!.content_type : entry.content_type,
        etag: reused ? prior!.etag : (body ? this.lastHeaders.etag : null),
        last_modified: reused ? prior!.last_modified : (body ? this.lastHeaders.lastModified : null),
        bytes: reused ? prior!.bytes : entry.bytes,
        // The cached body is the page of this run. Its hash is the one the log row names, so the two agree.
        sha256: reused ? entry.revalidated_sha256! : entry.sha256,
        attempts,
      };
      const base = join(paths.raw(), cacheKey(url));
      if (entry.outcome === "ok" && body) writeFileSync(`${base}.bin`, body);
      writeFileSync(`${base}.json`, JSON.stringify(meta, null, 1));
      return { meta, body: entry.outcome === "ok" ? body : reused ? readBody(url) : null, fromCache: false };
    }
  }

  private lastHeaders: { etag: string | null; lastModified: string | null } = { etag: null, lastModified: null };

  private async request(url: string, kind: RequestKind, prior: CacheMeta | null): Promise<{ entry: LogEntry; body: Buffer | null }> {
    if (this.refused) throw new RefusalError(`the host refused earlier in this run (${this.refused}); no further request is made`);
    if (new URL(url).host !== HOST) throw new Error(`refusing to fetch a URL off ${HOST}: ${url}`);
    if (this.requests >= MAX_REQUESTS_PER_RUN) throw new CapError(`request ceiling of ${MAX_REQUESTS_PER_RUN} reached for this run`);

    const earliest = this.lastEndMs + (this.delayS + DELAY_MARGIN_S) * 1000;
    const wait = earliest - this.io.now();
    if (wait > 0) await this.io.sleep(wait);

    const headers: Record<string, string> = {
      "User-Agent": USER_AGENT,
      Accept: kind === "page" ? "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1" : "*/*",
      "Accept-Language": "en",
    };
    // Pages only. The sitemap is the denominator of the run, so it is always fetched whole and its hash logged.
    // A body that an earlier run revalidated is still a body the host confirmed, so it can be revalidated again.
    const conditional = Boolean(kind === "page" && prior && (prior.outcome === "ok" || prior.outcome === "not_modified") && readBody(url) && (prior.etag || prior.last_modified));
    if (conditional) {
      if (prior!.etag) headers["If-None-Match"] = prior!.etag;
      if (prior!.last_modified) headers["If-Modified-Since"] = prior!.last_modified;
    }

    const startedMs = this.io.now();
    let status: number | null = null;
    let error: string | null = null;
    let body: Buffer | null = null;
    let contentType: string | null = null;
    let location: string | null = null;
    this.lastHeaders = { etag: null, lastModified: null };
    try {
      const res = await this.io.fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      status = res.status;
      contentType = res.headers.get("content-type");
      location = res.headers.get("location");
      this.lastHeaders = { etag: res.headers.get("etag"), lastModified: res.headers.get("last-modified") };
      body = Buffer.from(await res.arrayBuffer());
    } catch (e) {
      const cause = (e as { cause?: { code?: string; message?: string } }).cause;
      error = `${(e as Error).name}: ${(e as Error).message}${cause ? ` (${cause.code ?? cause.message})` : ""}`;
    }
    const endedMs = this.io.now();

    let outcome: Outcome;
    if (status === null) outcome = "transient";
    else if (REFUSAL_STATUS.has(status) || (body && body.length && looksLikeRefusalPage(body) && status !== 404)) outcome = "refusal";
    else if (status === 200) outcome = "ok";
    else if (status === 304 && conditional) outcome = "not_modified";
    else if (status >= 300 && status < 400) outcome = "redirect";
    else if (status >= 500) outcome = "transient";
    else outcome = "http_error";

    const keep = outcome === "ok" && body !== null;
    const entry: LogEntry = {
      seq: this.seq,
      run_id: this.runId,
      invocation: this.invocation,
      kind,
      url,
      host: new URL(url).host,
      attempt: 0,
      started_at: new Date(startedMs).toISOString(),
      ended_at: new Date(endedMs).toISOString(),
      started_ms: startedMs,
      ended_ms: endedMs,
      status,
      outcome,
      error,
      bytes: body ? body.length : null,
      sha256: body ? sha256(body) : null,
      content_type: contentType,
      location,
      conditional,
      user_agent: USER_AGENT,
      delay_s: this.delayS,
    };
    entry.attempt = readLogAttempts(this.attempts, url);
    // The run stands on the cached body from here on. The log names it, so that a manifest that cites the
    // page's hash can be checked against the run's own log (validate:dataset, roster index pages).
    if (outcome === "not_modified") entry.revalidated_sha256 = sha256(readBody(url)!);
    if (kind === "robots" && keep && /user-agent\s*:/i.test(body!.toString("latin1"))) {
      this.rules = parseRobots(body!.toString("utf8"));
      this.delayS = Math.max(this.delayS, effectiveDelayS(this.rules));
      entry.robots = this.rules;
    }
    appendFileSync(paths.log(), JSON.stringify(entry) + "\n");
    this.seq += 1;
    this.requests += 1;
    this.lastEndMs = endedMs;

    if (outcome === "refusal") {
      this.refused = `${url} at ${entry.ended_at}`;
      throw new RefusalError(`refusal from ${HOST}: status ${status} on ${url}. The crawl ends here (disposition 3).`);
    }
    return { entry, body: keep ? body : null };
  }

  private attempts = new Map<string, number>();
}

function readLogAttempts(counter: Map<string, number>, url: string): number {
  const n = (counter.get(url) ?? 0) + 1;
  counter.set(url, n);
  return n;
}
