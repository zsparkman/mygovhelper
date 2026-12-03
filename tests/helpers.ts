import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FetcherIo } from "../ingest/src/fetcher.ts";

export const TESTS = dirname(fileURLToPath(import.meta.url));
export const FIX = join(TESTS, "fixtures", "www.usa.gov");
export const CONTRACT_FIXTURES = join(TESTS, "..", "contract", "fixtures");

export interface Sample {
  time: string;
  file: string;
  status: number;
  content_type: string;
}
/** The recon samples: URL to saved file and fetch time. */
export const index = JSON.parse(readFileSync(join(TESTS, "fixtures", "index.json"), "utf8")) as Record<string, Sample>;
export const fixture = (file: string): Buffer => readFileSync(join(FIX, file));
export const fixtureText = (file: string): string => fixture(file).toString("utf8");
export const jsonl = <T>(path: string): T[] =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T);
export const sampleUrls = (filter: (url: string) => boolean): string[] => Object.keys(index).filter(filter);

export interface Route {
  status: number;
  body?: Buffer | string;
  headers?: Record<string, string>;
  /** Throw a network error instead of answering. */
  error?: string;
}

export interface FakeIo extends FetcherIo {
  calls: { url: string; at: number; headers: Record<string, string> }[];
  sleeps: number[];
  clock: { t: number };
}

/** A scripted transport and a clock that only moves when the code sleeps or a request takes its 400 ms. */
export function fakeIo(route: (url: string, nth: number, headers: Record<string, string>) => Route, start = Date.UTC(2026, 11, 3, 20, 0, 0)): FakeIo {
  const clock = { t: start };
  const calls: FakeIo["calls"] = [];
  const sleeps: number[] = [];
  const seen = new Map<string, number>();
  return {
    calls,
    sleeps,
    clock,
    now: () => clock.t,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock.t += ms;
    },
    fetch: async (url, init) => {
      const nth = (seen.get(url) ?? 0) + 1;
      seen.set(url, nth);
      calls.push({ url, at: clock.t, headers: init.headers });
      clock.t += 400;
      const r = route(url, nth, init.headers);
      if (r.error) throw new Error(r.error);
      const body = typeof r.body === "string" ? Buffer.from(r.body, "utf8") : (r.body ?? Buffer.alloc(0));
      const headers = new Map(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
      return {
        status: r.status,
        headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
        arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
      };
    },
  };
}

/** Serve the recon samples by URL. Anything else is a 404 with the site's own error page. */
export function sampleRoute(extra: Record<string, Route> = {}): (url: string, nth: number) => Route {
  return (url) => {
    if (extra[url]) return extra[url]!;
    const s = index[url];
    if (s) return { status: 200, body: fixture(s.file), headers: { "content-type": s.content_type } };
    return { status: 404, body: fixture("developer.status404.html"), headers: { "content-type": "text/html" } };
  };
}
