// crawl:cdc and crawl:medicaid: fetch one rostered state-layer source, politely, through the same fetcher and
// robots modules as the USA.gov crawl. The source is picked by MGH_SOURCE (the npm scripts set it); the host
// comes from the fixed table in config.ts.
// Usage: MGH_SOURCE=<source> node ingest/src/crawl-source.ts [--limit N] [--resume]
//   --limit N  request at most N pages in this invocation. First contact with a host is a probe of 5 pages
//              or fewer (disposition 19): run with --limit 5, check the result, then run with --resume.
//   --resume   continue the current run: cached URLs are not requested again.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { CDC_INDEX_URL, parseCdcIndex } from "../sources/cdc-w2w.ts";
import { MEDICAID_URL } from "../sources/medicaid-state-contacts.ts";
import { HOST, MAX_REQUESTS_PER_RUN, SOURCE_KEY, cacheDir, paths } from "./config.ts";
import { CapError, Fetcher, RefusalError, RobotsUnavailableError, isoSeconds, readLog, readMeta } from "./fetcher.ts";
import { decodeBody, load } from "./html.ts";

if (SOURCE_KEY === "usa-gov") {
  console.error("crawl-source is for the state-layer roster. Set MGH_SOURCE, or use `npm run crawl` for USA.gov.");
  process.exit(2);
}

const argv = process.argv.slice(2);
let limit: number | null = null;
let resume = false;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]!;
  if (a === "--resume") resume = true;
  else if (a === "--limit" && argv[i + 1] !== undefined) limit = Number(argv[++i]);
  else if (a.startsWith("--limit=")) limit = Number(a.slice(8));
  else {
    console.error(`unknown argument ${a}. Usage: crawl-source [--limit N] [--resume]`);
    process.exit(2);
  }
}
if (limit !== null && (!Number.isInteger(limit) || limit < 0)) {
  console.error("--limit takes a whole number");
  process.exit(2);
}

interface Progress {
  source: string;
  host: string;
  run_id: string;
  pid: number;
  state: "running" | "done" | "limit_reached" | "stopped_refusal" | "stopped_cap" | "robots_unavailable" | "error";
  detail: string | null;
  updated_at: string;
  pages_planned: number | null;
  pages_done: number;
  requests_this_run: number;
  last_url: string | null;
  resume_command: string;
}

async function main(): Promise<number> {
  mkdirSync(cacheDir(), { recursive: true });
  let run: { run_id: string; started_at: string };
  if (resume) {
    if (!existsSync(paths.run())) throw new Error("--resume: there is no run to resume for this source");
    run = JSON.parse(readFileSync(paths.run(), "utf8"));
  } else {
    if (existsSync(paths.run()) && existsSync(paths.log())) {
      const old = JSON.parse(readFileSync(paths.run(), "utf8")) as { run_id: string };
      const refusal = readLog().find((e) => e.outcome === "refusal");
      if (refusal) {
        // Disposition 3: after a refusal, any further request to the host is the owner's decision.
        console.error(`crawl not started: ${refusal.host} refused on ${refusal.ended_at} (${refusal.url}, status ${refusal.status}). A new run after a refusal is OWNER-REQUIRED.`);
        return 3;
      }
      renameSync(paths.log(), paths.log().replace(/\.jsonl$/, `.${old.run_id}.jsonl`));
    }
    run = { run_id: randomUUID(), started_at: isoSeconds(Date.now()) };
    writeFileSync(paths.run(), JSON.stringify(run, null, 1));
  }

  const fetcher = new Fetcher(run.run_id, randomUUID());
  const progress: Progress = {
    source: SOURCE_KEY,
    host: HOST,
    run_id: run.run_id,
    pid: process.pid,
    state: "running",
    detail: null,
    updated_at: isoSeconds(Date.now()),
    pages_planned: null,
    pages_done: 0,
    requests_this_run: fetcher.requestCount,
    last_url: null,
    resume_command: `MGH_SOURCE=${SOURCE_KEY} node ingest/src/crawl-source.ts --resume`,
  };
  const save = (patch: Partial<Progress> = {}) => {
    Object.assign(progress, patch, { updated_at: isoSeconds(Date.now()), requests_this_run: fetcher.requestCount });
    const tmp = `${paths.progress()}.tmp`;
    writeFileSync(tmp, JSON.stringify(progress, null, 1));
    renameSync(tmp, paths.progress());
  };
  const stop = (state: Progress["state"], detail: string, code: number): number => {
    save({ state, detail });
    console.error(`crawl ${state}: ${detail}`);
    return code;
  };
  save();

  try {
    await fetcher.loadRobots();
    const home = SOURCE_KEY === "cdc-w2w" ? CDC_INDEX_URL : MEDICAID_URL;
    let made = 0;
    const isDone = (u: string) => readMeta(u)?.run_id === run.run_id;
    const fetchOne = async (url: string): Promise<Buffer | null | "limit"> => {
      if (!isDone(url)) {
        if (limit !== null && made >= limit) return "limit";
        made += 1;
      }
      const { meta, body, fromCache } = await fetcher.get(url, "page");
      if (!fromCache) console.log(`${meta.status ?? "ERR"} ${meta.outcome} ${url}`);
      save({ pages_done: progress.pages_done + (fromCache ? 0 : 1), last_url: url });
      return body;
    };

    if (!fetcher.allowed(home)) return stop("error", `robots.txt disallows ${home}; the source is not crawled`, 6);
    const first = await fetchOne(home);
    if (first === "limit") return stop("limit_reached", `--limit ${limit} reached`, 0);
    // The pages to fetch come from the fetched index, never from a remembered list (disposition 6).
    let targets: string[] = [];
    if (SOURCE_KEY === "cdc-w2w") {
      if (!first) return stop("error", "the index page was not fetched; no state page is requested", 1);
      const links = parseCdcIndex(load(decodeBody(first, readMeta(home)?.content_type ?? null).text), home);
      targets = links.map((l) => l.url).filter((u) => new URL(u).host === HOST && fetcher.allowed(u));
    }
    save({ pages_planned: 1 + targets.length, pages_done: 1 + targets.filter(isDone).length });
    for (const url of targets) {
      if ((await fetchOne(url)) === "limit") return stop("limit_reached", `--limit ${limit} reached`, 0);
    }
    save({ state: "done", detail: `every planned page has a result; ${fetcher.requestCount} of ${MAX_REQUESTS_PER_RUN} requests used` });
    console.log(`crawl done: ${progress.detail}`);
    return 0;
  } catch (e) {
    if (e instanceof RefusalError) return stop("stopped_refusal", e.message, 3);
    if (e instanceof CapError) return stop("stopped_cap", e.message, 4);
    if (e instanceof RobotsUnavailableError) return stop("robots_unavailable", e.message, 5);
    return stop("error", (e as Error).stack ?? String(e), 1);
  }
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
