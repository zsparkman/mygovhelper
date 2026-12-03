// crawl: fetch robots.txt, then the sitemap, then every in-scope sitemap URL once, politely.
// Usage: npm run crawl -- [--limit N] [--resume]
//   --resume   continue the current run: cached URLs are not requested again.
//   --limit N  request at most N pages in this invocation.
// Without --resume a new run starts; bodies cached by an older run are revalidated with conditional requests.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { cacheDir, MAX_REQUESTS_PER_RUN, paths } from "./config.ts";
import { crawlAll } from "./crawler.ts";
import { CapError, Fetcher, RefusalError, RobotsUnavailableError, isoSeconds, readLog } from "./fetcher.ts";

interface RunFile {
  run_id: string;
  started_at: string;
}

export interface Progress {
  run_id: string;
  invocation: string;
  pid: number;
  state: "running" | "done" | "limit_reached" | "stopped_refusal" | "stopped_cap" | "robots_unavailable" | "error";
  detail: string | null;
  started_at: string;
  updated_at: string;
  sitemap_urls: number;
  in_scope: number;
  /** In-scope URLs that have a result in this run, from this or an earlier invocation. */
  pages_done: number;
  pages_this_invocation: number;
  requests_this_run: number;
  last_url: string | null;
  resume_command: string;
}

function args(argv: string[]): { limit: number | null; resume: boolean } {
  let limit: number | null = null;
  let resume = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--resume") resume = true;
    else if (a === "--limit") {
      limit = Number(argv[++i]);
      if (!Number.isInteger(limit) || limit < 0) throw new Error("--limit takes a whole number");
    } else if (a.startsWith("--limit=")) {
      limit = Number(a.slice(8));
      if (!Number.isInteger(limit) || limit < 0) throw new Error("--limit takes a whole number");
    } else throw new Error(`unknown argument ${a}. Usage: crawl [--limit N] [--resume]`);
  }
  return { limit, resume };
}

async function main(): Promise<number> {
  const { limit, resume } = args(process.argv.slice(2));
  mkdirSync(cacheDir(), { recursive: true });

  let run: RunFile;
  if (resume) {
    if (!existsSync(paths.run())) throw new Error("--resume: there is no run to resume. Start one with `npm run crawl`.");
    run = JSON.parse(readFileSync(paths.run(), "utf8")) as RunFile;
  } else {
    if (existsSync(paths.run()) && existsSync(paths.log())) {
      const old = JSON.parse(readFileSync(paths.run(), "utf8")) as RunFile;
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

  const invocation = randomUUID();
  const fetcher = new Fetcher(run.run_id, invocation);
  const progress: Progress = {
    run_id: run.run_id,
    invocation,
    pid: process.pid,
    state: "running",
    detail: null,
    started_at: isoSeconds(Date.now()),
    updated_at: isoSeconds(Date.now()),
    sitemap_urls: 0,
    in_scope: 0,
    pages_done: 0,
    pages_this_invocation: 0,
    requests_this_run: fetcher.requestCount,
    last_url: null,
    resume_command: "npm run crawl:detached -- --resume",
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
    const result = await crawlAll(fetcher, {
      limit,
      onPlan: (plan) => {
        save({ sitemap_urls: plan.sitemap_urls, in_scope: plan.in_scope, pages_done: plan.already_done });
        console.log(`run ${run.run_id}: sitemap ${plan.sitemap_urls} URLs, ${plan.in_scope} in scope, ${plan.already_done} already done, delay ${fetcher.delaySeconds}s`);
      },
      onPage: (url, meta, done, total) => {
        save({ pages_done: done, pages_this_invocation: progress.pages_this_invocation + 1, last_url: url });
        console.log(`${done}/${total} ${meta.status ?? "ERR"} ${meta.outcome} ${url}`);
      },
    });
    if (result.state === "limit_reached") return stop("limit_reached", `--limit ${limit} reached`, 0);
    save({ state: "done", detail: `every in-scope URL has a result; ${fetcher.requestCount} of ${MAX_REQUESTS_PER_RUN} requests used` });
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
