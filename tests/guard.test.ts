// The regression guard is fail-closed (CONFIG D16, disposition 31). These tests feed the refresh a dataset
// that fails validation and a dataset with an 11% drop in each record type, and assert that nothing is
// published: the published directory is byte-for-byte what it was. They run offline.
import "./setup.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, test } from "node:test";
import { DATA_DIR } from "../ingest/src/config.ts";
import { AGENCY_KINDS, type CountsOf, MAX_DROP_PERCENT, RECORD_TYPES, changeSummary, floorFor, nextVersion, regressionGuard } from "../ingest/src/guard.ts";
import { seedCache } from "./seed.ts";

const tmp = (name: string) => mkdtempSync(join(tmpdir(), `mgh-${name}-`));
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
/** Every file of a directory and its hash: the proof that a directory did not change. */
const fingerprint = (dir: string): Record<string, string> => Object.fromEntries(readdirSync(dir).sort().map((f) => [f, sha(readFileSync(join(dir, f)))]));
const copyOf = (dir: string, name: string): string => {
  const to = tmp(name);
  cpSync(dir, to, { recursive: true });
  return to;
};
const manifestOf = (dir: string) => JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as CountsOf;

interface Ran {
  status: number | null;
  text: string;
  output: string;
}
/** Run the real refresh command. GITHUB_OUTPUT points at a file of the test's own, never at a workflow's. */
function refresh(args: string[], cache: string): Ran {
  const out = join(tmp("gh"), "output");
  writeFileSync(out, "");
  const r = spawnSync(process.execPath, [join(DATA_DIR, "ingest", "src", "refresh.ts"), ...args, "--scratch", tmp("scratch")], {
    cwd: DATA_DIR,
    encoding: "utf8",
    env: { ...process.env, MGH_CACHE_DIR: cache, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: join(tmp("gh"), "summary") },
  });
  return { status: r.status, text: r.stdout + r.stderr, output: readFileSync(out, "utf8") };
}

// ---------------------------------------------------------------- the guard as a function

const counts = (task: number, life_event: number, agency: number, state_version: number, federal = agency, state = 0): CountsOf => ({
  dataset_version: "2026-12-05",
  counts: { task, life_event, agency, state_version },
  agency_by_kind: { federal_agency: federal, state_office: state },
});
const passed = [{ name: "validate:dataset", ok: true }, { name: "check:coverage", ok: true }];
const base = counts(100, 100, 200, 1000, 100, 100);

test("the guard publishes when every check passed and no count fell past the limit", () => {
  assert.equal(MAX_DROP_PERCENT, 10);
  const g = regressionGuard({ checks: passed, published: base, candidate: base });
  assert.deepEqual([g.publish, g.reasons], [true, []]);
  assert.equal(g.rows.length, RECORD_TYPES.length + AGENCY_KINDS.length);
  // Growth publishes, and so does a drop of exactly 10%: the rule is "more than 10% below".
  assert.equal(regressionGuard({ checks: passed, published: base, candidate: counts(140, 100, 260, 5000, 130, 130) }).publish, true);
  assert.equal(regressionGuard({ checks: passed, published: base, candidate: counts(90, 90, 180, 900, 90, 90) }).publish, true);
  assert.deepEqual([floorFor(100), floorFor(292), floorFor(6), floorFor(0)], [90, 263, 6, 0]);
});

test("a failed validation blocks the refresh, whatever the counts are", () => {
  for (const name of ["validate:dataset", "check:coverage"]) {
    const g = regressionGuard({ checks: passed.map((c) => (c.name === name ? { ...c, ok: false } : c)), published: base, candidate: base });
    assert.equal(g.publish, false);
    assert.deepEqual(g.reasons, [`validation failed: ${name}`]);
  }
  // No validation at all is not a pass.
  assert.equal(regressionGuard({ checks: [], published: base, candidate: base }).publish, false);
});

test("an 11% drop in any one record type blocks the refresh and names the type", () => {
  const dropped: Record<string, CountsOf> = {
    task: counts(89, 100, 200, 1000, 100, 100),
    life_event: counts(100, 89, 200, 1000, 100, 100),
    agency: counts(100, 100, 178, 1000, 89, 89),
    state_version: counts(100, 100, 200, 890, 100, 100),
  };
  for (const type of RECORD_TYPES) {
    const g = regressionGuard({ checks: passed, published: base, candidate: dropped[type]! });
    assert.equal(g.publish, false, type);
    assert.match(g.reasons[0]!, new RegExp(`^${type}: \\d+ records, down from \\d+\\. That is more than 10% below`), type);
    assert.equal(g.rows.find((r) => r.what === type)!.ok, false);
  }
  // One agency kind can fall past the limit while the agency total does not.
  const kind = regressionGuard({ checks: passed, published: base, candidate: counts(100, 100, 189, 1000, 89, 100) });
  assert.equal(kind.publish, false);
  assert.match(kind.reasons.join("\n"), /^agency \(federal_agency\): 89 records, down from 100/);
});

test("a missing manifest or a count that is not a number blocks the refresh", () => {
  assert.match(regressionGuard({ checks: passed, published: null, candidate: base }).reasons.join("\n"), /no published manifest/);
  assert.match(regressionGuard({ checks: passed, published: base, candidate: null }).reasons.join("\n"), /no readable manifest/);
  const broken = { ...base, counts: { ...base.counts, task: undefined as unknown as number } };
  const g = regressionGuard({ checks: passed, published: base, candidate: broken });
  assert.equal(g.publish, false);
  assert.match(g.reasons.join("\n"), /task: a count is not a whole number/);
});

test("the dataset version is the UTC date, with the next sequence number on a date that already has a dataset", () => {
  assert.equal(nextVersion("2026-12-05", "2026-12-07"), "2026-12-07");
  assert.equal(nextVersion("2026-12-05", "2026-12-05"), "2026-12-05.1");
  assert.equal(nextVersion("2026-12-05.1", "2026-12-05"), "2026-12-05.2");
  assert.equal(nextVersion("2026-12-05.9", "2026-12-05"), "2026-12-05.10");
  assert.equal(nextVersion(null, "2026-12-05"), "2026-12-05");
  assert.throws(() => nextVersion("2026-12-05", "today"));
});

// ---------------------------------------------------------------- the refresh command, end to end

let cache: string;
/** A valid dataset built from the seeded cache: the "last published" dataset of these tests. */
let good: string;
const node = (script: string, args: string[]) =>
  spawnSync(process.execPath, [join(DATA_DIR, "ingest", "src", script), ...args], { cwd: DATA_DIR, encoding: "utf8", env: { ...process.env, MGH_CACHE_DIR: cache } });

before(async () => {
  cache = await seedCache();
  good = tmp("good");
  for (const script of ["build.ts", "build-state.ts"]) {
    const r = node(script, ["--out", good]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  }
  for (const t of RECORD_TYPES) assert.ok(manifestOf(good).counts[t] > 0, `the seeded dataset has no ${t} record`);
});

test("refresh publishes nothing when the refreshed dataset fails validation", () => {
  const candidate = copyOf(good, "candidate");
  // A record without source_url does not ship (disposition 23).
  const file = join(candidate, "tasks.jsonl");
  const lines = readFileSync(file, "utf8").split("\n");
  const first = JSON.parse(lines[0]!) as Record<string, unknown>;
  delete first.source_url;
  lines[0] = JSON.stringify(first);
  writeFileSync(file, lines.join("\n"));
  const published = copyOf(good, "published");
  const was = fingerprint(published);
  const r = refresh(["--candidate", candidate, "--published", published], cache);
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /guard {2}validation failed: validate:dataset/);
  assert.match(r.text, /Nothing was published/);
  assert.match(r.output, /^state=guard_blocked\npublished=false\n/);
  assert.deepEqual(fingerprint(published), was);
  assert.equal(existsSync(join(published, "changes.json")), false);
});

for (const type of RECORD_TYPES) {
  test(`refresh publishes nothing when ${type} records fall 11% or more below the published dataset`, () => {
    const candidate = copyOf(good, "candidate");
    const n = manifestOf(candidate).counts[type];
    // The published dataset held enough records that the refreshed count is at least 11% lower.
    const publishedCount = Math.ceil((n * 100) / 89);
    assert.ok((publishedCount - n) * 100 >= publishedCount * 11, "the test's own arithmetic");
    const published = copyOf(good, "published");
    const m = manifestOf(published);
    m.counts[type] = publishedCount;
    writeFileSync(join(published, "manifest.json"), JSON.stringify(m, null, 1) + "\n");
    const was = fingerprint(published);
    const r = refresh(["--candidate", candidate, "--published", published], cache);
    assert.equal(r.status, 1, r.text);
    assert.match(r.text, new RegExp(`guard {2}${type}: ${n} records, down from ${publishedCount}\\. That is more than 10% below`));
    assert.match(r.output, /^state=guard_blocked\npublished=false\n/);
    assert.deepEqual(fingerprint(published), was);
    // The refreshed dataset itself was valid: the count alone blocked it.
    assert.match(r.text, /validate:dataset --layer all passed/);
  });
}

test("refresh publishes nothing when build:dataset stops on its page-to-record check", async () => {
  const published = copyOf(good, "published");
  const was = fingerprint(published);
  // An agency page gains a field class the parser has no rule for. The cache is otherwise a complete crawl.
  const broken = await seedCache({ runId: "run-broken" });
  const raw = join(broken, "raw");
  const meta = readdirSync(raw).filter((f) => f.endsWith(".json")).map((f) => ({ f, m: JSON.parse(readFileSync(join(raw, f), "utf8")) as { url: string } })).find((x) => x.m.url.includes("/agencies/"))!;
  const bin = join(raw, meta.f.replace(/\.json$/, ".bin"));
  const html = readFileSync(bin, "utf8");
  const at = html.indexOf('id="Federal-Directory-Table"');
  const open = html.indexOf(">", at) + 1;
  writeFileSync(bin, `${html.slice(0, open)}<div><h2>Fax</h2><span class="field field--name-field-fax field__item">1-202-555-0199</span></div>${html.slice(open)}`);
  const r = refresh(["--skip-crawl", "--published", published], broken);
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /page-to-record check: 1 problem\(s\) on agency pages/);
  assert.match(r.output, /^state=build_failed\npublished=false\n/);
  assert.deepEqual(fingerprint(published), was);
});

test("a refusal on record stops the refresh before any request, with its own exit code", () => {
  const refused = tmp("refused");
  mkdirSync(refused, { recursive: true });
  writeFileSync(join(refused, "run.json"), JSON.stringify({ run_id: "run-refused", started_at: "2026-12-03T20:00:00Z" }));
  writeFileSync(join(refused, "crawl_log.jsonl"), JSON.stringify({ seq: 0, run_id: "run-refused", kind: "page", url: "https://www.usa.gov/real-id", host: "www.usa.gov", status: 403, outcome: "refusal", ended_at: "2026-12-03T20:00:11.000Z", ended_ms: Date.UTC(2026, 11, 3, 20, 0, 11), delay_s: 10 }) + "\n");
  const published = copyOf(good, "published");
  const was = fingerprint(published);
  const r = refresh(["--published", published], refused);
  assert.equal(r.status, 3, r.text);
  assert.match(r.text, /crawl not started: www.usa.gov refused/);
  assert.match(r.output, /^state=stopped_refusal\npublished=false\n/);
  assert.deepEqual(fingerprint(published), was);
  // The crawl log gained no line: no request was made.
  assert.equal(readFileSync(join(refused, "crawl_log.jsonl"), "utf8").trim().split("\n").length, 1);
});

test("a smoke run builds what was fetched, checks the delay, and publishes nothing", async () => {
  const partial = await seedCache({ limit: 5, runId: "run-smoke" });
  const published = copyOf(good, "published");
  const was = fingerprint(published);
  const r = refresh(["--skip-crawl", "--limit", "5", "--published", published], partial);
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /delay {6}required 10s; shortest same-host gap 1[01]\.\d+s/);
  assert.match(r.text, /smoke_ok: smoke run with --limit 5: 1 crawl log\(s\) pass the politeness check/);
  assert.match(r.output, /^state=smoke_ok\npublished=false\n/);
  assert.deepEqual(fingerprint(published), was);
  // A smoke run of ten pages or more that parses nothing is a failure: green must mean something was read.
  const empty = await seedCache({ limit: 0, runId: "run-empty" });
  const none = refresh(["--skip-crawl", "--limit", "25", "--published", published], empty);
  assert.equal(none.status, 1, none.text);
  assert.match(none.text, /the build parsed no page into a record/);
});

test("refresh publishes a valid dataset: new version, change summary, and the published copy validates", () => {
  const published = copyOf(good, "published");
  const before = manifestOf(published);
  const r = refresh(["--skip-crawl", "--published", published], cache);
  assert.equal(r.status, 0, r.text);
  const after = manifestOf(published);
  // The published dataset carried today's date, so the refresh takes the next sequence number.
  assert.equal(after.dataset_version, `${before.dataset_version}.1`);
  assert.deepEqual(after.counts, before.counts);
  assert.match(r.output, new RegExp(`^state=published\\npublished=true\\nversion=${after.dataset_version.replace(".", "\\.")}\\n`));
  const changes = JSON.parse(readFileSync(join(published, "changes.json"), "utf8")) as ReturnType<typeof changeSummary>;
  assert.deepEqual([changes.from_version, changes.to_version], [before.dataset_version, after.dataset_version]);
  for (const t of RECORD_TYPES) assert.deepEqual([changes.added[t], changes.removed[t], changes.changed[t]], [[], [], []], t);
  const valid = node("validate.ts", ["--dir", published]);
  assert.equal(valid.status, 0, valid.stdout + valid.stderr);
});

test("the change summary lists added, removed, and changed record IDs, and ignores last_checked", () => {
  const a = copyOf(good, "a");
  const b = copyOf(good, "b");
  const file = join(b, "tasks.jsonl");
  const records = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { id: string; title: string; last_checked: string });
  const [removed, changed, checkedOnly] = [records[0]!, records[1]!, records[2]!];
  changed.title = `${changed.title} (new title)`;
  checkedOnly.last_checked = "2027-01-04T10:17:00Z";
  const added = { ...records[3]!, id: "a-new-task" };
  writeFileSync(file, [...records.slice(1), added].map((r) => JSON.stringify(r) + "\n").join(""));
  const s = changeSummary(a, b);
  assert.deepEqual([s.added.task, s.removed.task, s.changed.task], [["a-new-task"], [removed.id], [changed.id]]);
  assert.deepEqual(s.counts.task, { published: records.length, refreshed: records.length, added: 1, removed: 1, changed: 1 });
  assert.deepEqual([s.added.agency, s.removed.agency, s.changed.agency], [[], [], []]);
});
