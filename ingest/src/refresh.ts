// refresh: the weekly job. Crawl every source, build the dataset into a scratch directory, validate it,
// compare it with the published dataset, and publish only when the regression guard passes (CONFIG D16,
// disposition 31). On any failure it exits nonzero and leaves dataset/ exactly as it was.
//
// Usage: npm run refresh -- [--limit N] [--skip-crawl] [--candidate DIR] [--published DIR] [--scratch DIR]
//   --limit N        smoke run. Request at most N USA.gov pages (and at most 5 CDC pages and 1 Medicaid page),
//                    build what was fetched, check politeness, and publish nothing. Exit 0 when that works.
//   --skip-crawl     make no request. Build from the raw cache that is already on this machine.
//   --candidate DIR  make no request and build nothing. Validate DIR and, if the guard passes, publish it.
//   --published DIR  the published dataset to compare with and replace. Default: dataset/.
//   --scratch DIR    where the refreshed dataset is built. Default: ingest/.cache/refresh/. It must be on the
//                    same file system as the published dataset.
//
// Exit codes: 0 published, or a smoke run that worked. 1 a failure; nothing was published. 3 a host refused;
// nothing was published, and a new request to that host is the owner's decision (disposition 3).
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DATASET_DIR, DATA_DIR, SOURCE_KEYS, type SourceKey, cacheDirFor, cacheRoot } from "./config.ts";
import { type Check, type GuardResult, MAX_DROP_PERCENT, changeSummary, nextVersion, readCounts, regressionGuard, swapIn } from "./guard.ts";

const SRC = dirname(fileURLToPath(import.meta.url));
/** The most roster pages a smoke run requests: a first-use probe is five pages or fewer (disposition 19). */
const SMOKE_ROSTER_LIMIT: Record<Exclude<SourceKey, "usa-gov">, number> = { "cdc-w2w": 5, "medicaid-state-contacts": 1 };

/** From this limit up, a smoke run that parses no page is a failure, not a pass. */
const SMOKE_MIN_LIMIT_FOR_RECORDS = 10;

type State = "published" | "smoke_ok" | "stopped_refusal" | "crawl_failed" | "build_failed" | "guard_blocked" | "publish_failed" | "usage";

const argv = process.argv.slice(2);
let limit: number | null = null;
let skipCrawl = false;
let candidateArg: string | null = null;
let published = DATASET_DIR;
let scratchRoot = join(cacheRoot(), "refresh");
const usage = (m: string): never => {
  console.error(`${m}\nUsage: refresh [--limit N] [--skip-crawl] [--candidate DIR] [--published DIR] [--scratch DIR]`);
  process.exit(2);
};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]!;
  const value = () => argv[++i] ?? usage(`${a} takes a value`);
  if (a === "--limit") limit = Number(value());
  else if (a.startsWith("--limit=")) limit = Number(a.slice(8));
  else if (a === "--skip-crawl") skipCrawl = true;
  else if (a === "--candidate") candidateArg = resolve(value());
  else if (a === "--published") published = resolve(value());
  else if (a === "--scratch") scratchRoot = resolve(value());
  else usage(`unknown argument ${a}.`);
}
if (limit !== null && (!Number.isInteger(limit) || limit < 0)) usage("--limit takes a whole number.");
if (limit !== null && candidateArg) usage("--limit and --candidate do not go together.");

const say = (m: string) => console.log(`refresh  ${m}`);
const node = (script: string, args: string[], env: Record<string, string> = {}): number => {
  console.log(`\n$ node ingest/src/${script} ${args.join(" ")}`.trimEnd());
  const r = spawnSync(process.execPath, [join(SRC, script), ...args], { cwd: DATA_DIR, stdio: "inherit", env: { ...process.env, ...env } });
  return r.status ?? 1;
};

/** Tell the workflow what happened: step outputs and the run summary. Outside GitHub Actions this prints only. */
function finish(state: State, code: number, detail: string, extra: { version?: string | null; guard?: GuardResult; summary?: string[] } = {}): never {
  const didPublish = state === "published";
  const line = `${state}: ${detail}`;
  if (code === 0) say(line);
  else console.error(`refresh  FAILED  ${line}\nrefresh  Nothing was published. ${published} is unchanged.`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `state=${state}\npublished=${didPublish}\nversion=${extra.version ?? ""}\n`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const out = [`### Refresh: ${state}`, "", detail, ""];
    if (extra.guard?.rows.length) {
      out.push(`Regression guard: a count more than ${MAX_DROP_PERCENT}% below the published dataset blocks the refresh.`, "", "| Records | Published | Refreshed | Floor | Result |", "|---|---|---|---|---|");
      for (const r of extra.guard.rows) out.push(`| ${r.what} | ${r.published} | ${r.candidate} | ${r.floor} | ${r.ok ? "pass" : "BLOCKED"} |`);
      out.push("");
    }
    if (extra.guard?.reasons.length) out.push("Reasons the refresh did not publish:", "", ...extra.guard.reasons.map((r) => `- ${r}`), "");
    if (extra.summary) out.push(...extra.summary, "");
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, out.join("\n") + "\n");
  }
  process.exit(code);
}

// ---------------------------------------------------------------- 1. crawl
if (!skipCrawl && !candidateArg) {
  for (const source of SOURCE_KEYS) {
    const args: string[] = [];
    if (limit !== null) args.push("--limit", String(source === "usa-gov" ? limit : Math.min(limit, SMOKE_ROSTER_LIMIT[source])));
    const code = source === "usa-gov" ? node("crawl.ts", args) : node("crawl-source.ts", args, { MGH_SOURCE: source });
    if (code === 3) finish("stopped_refusal", 3, `${source}: the host refused a request, or a refusal is on record from an earlier run. The crawl made no further request to it. A new request to that host is the owner's decision.`);
    if (code !== 0) finish("crawl_failed", 1, `${source}: the crawl ended with exit code ${code}. See the crawl output above.`);
  }
}

// ---------------------------------------------------------------- 2. smoke run: build what was fetched, check the delay, publish nothing
if (limit !== null) {
  const scratch = join(scratchRoot, "smoke");
  rmSync(scratch, { recursive: true, force: true });
  mkdirSync(scratch, { recursive: true });
  if (node("build.ts", ["--partial", "--out", scratch]) !== 0) finish("build_failed", 1, "smoke run: build:dataset could not build the pages that were fetched.");
  let logs = 0;
  for (const source of SOURCE_KEYS) {
    const log = join(cacheDirFor(source), "crawl_log.jsonl");
    if (!existsSync(log)) continue;
    logs += 1;
    if (node("check-politeness.ts", ["--log", log]) !== 0) finish("crawl_failed", 1, `smoke run: the ${source} crawl log breaks a politeness rule.`);
  }
  if (!logs) finish("crawl_failed", 1, "smoke run: there is no crawl log to check.");
  const c = readCounts(scratch);
  // A green smoke run must have read something. Ten pages of mixed classes always hold a page that gives a record.
  const parsed = (JSON.parse(readFileSync(join(scratch, "manifest.json"), "utf8")) as { sources: { pages: { parsed: number } }[] }).sources[0]?.pages.parsed ?? 0;
  if (limit >= SMOKE_MIN_LIMIT_FOR_RECORDS && parsed === 0) finish("build_failed", 1, `smoke run with --limit ${limit}: the crawl finished and the build parsed no page into a record.`);
  finish("smoke_ok", 0, `smoke run with --limit ${limit}: ${logs} crawl log(s) pass the politeness check; the partial build parsed ${parsed} page(s) and holds ${c?.counts.task ?? 0} task(s), ${c?.counts.life_event ?? 0} life event(s), ${c?.counts.agency ?? 0} agency record(s). A smoke run never publishes.`);
}

// ---------------------------------------------------------------- 3. build into the scratch directory
const before = readCounts(published);
let candidate: string;
if (candidateArg) {
  candidate = candidateArg;
} else {
  candidate = join(scratchRoot, "candidate");
  rmSync(candidate, { recursive: true, force: true });
  mkdirSync(candidate, { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  const version = nextVersion(before?.dataset_version ?? null, today);
  // The build names a dataset by its UTC date. A second dataset on one date needs the next sequence number.
  const env: Record<string, string> = version === today ? {} : { MGH_DATASET_VERSION: version };
  // build:dataset holds the page-to-record check. Its exit 1 ends the refresh here, with nothing published.
  if (node("build.ts", ["--out", candidate], env) !== 0) finish("build_failed", 1, "build:dataset failed. See its output above.");
  if (node("build-state.ts", ["--out", candidate], env) !== 0) finish("build_failed", 1, "build:state failed. See its output above.");
}

// ---------------------------------------------------------------- 4. validate, then the regression guard
const checks: Check[] = [
  { name: candidateArg ? "validate:dataset" : "validate:dataset --verify-cache", ok: node("validate.ts", candidateArg ? ["--dir", candidate] : ["--dir", candidate, "--verify-cache"]) === 0 },
  { name: "check:coverage", ok: node("check-coverage.ts", ["--dir", candidate]) === 0 },
];
const after = readCounts(candidate);
const guard = regressionGuard({ checks, published: before, candidate: after });
console.log("");
for (const r of guard.rows) say(`guard  ${r.ok ? "pass   " : "BLOCKED"}  ${r.what}: published ${r.published}, refreshed ${r.candidate}, floor ${r.floor}`);
if (!guard.publish) {
  for (const r of guard.reasons) console.error(`refresh  guard  ${r}`);
  finish("guard_blocked", 1, `the regression guard blocked the refresh: ${guard.reasons.join("; ")}`, { guard });
}

// ---------------------------------------------------------------- 5. publish: change summary, swap, check, keep or undo
const changes = changeSummary(published, candidate);
writeFileSync(join(candidate, "changes.json"), JSON.stringify(changes, null, 1) + "\n");
const swap = (() => {
  try {
    return swapIn(candidate, published, join(scratchRoot, "previous"));
  } catch (e) {
    return finish("publish_failed", 1, `the refreshed dataset could not be moved into place: ${(e as Error).message}`, { guard });
  }
})();
// The published copy must pass with no cache at hand, the way a fresh clone reads it.
if (node("validate.ts", ["--dir", published]) !== 0) {
  swap.undo();
  finish("publish_failed", 1, "the dataset failed validation in its published place. The previous dataset is back.", { guard });
}
swap.discardOld();
const lines = (Object.keys(changes.counts) as (keyof typeof changes.counts)[]).map((t) => {
  const c = changes.counts[t];
  return `| ${t} | ${c.published} | ${c.refreshed} | ${c.added} | ${c.removed} | ${c.changed} |`;
});
const table = ["| Records | Published before | Now | Added | Removed | Changed |", "|---|---|---|---|---|---|", ...lines];
console.log(`\n${table.join("\n")}\n`);
finish("published", 0, `dataset ${changes.to_version} replaces ${changes.from_version} in ${published}. The record IDs that changed are in changes.json.`, { version: changes.to_version, guard, summary: table });
