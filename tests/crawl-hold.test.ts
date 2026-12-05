// The crawl hold survives a failed report job. After a refresh that ends stopped_refusal, the refresh job
// itself places the `crawl-hold` label, so the next run stops before any request even when the job that
// reports a failed refresh fails or never starts.
// These tests run the real refresh command to its stopped_refusal end from a refusal that is already on record,
// then the real crawl-hold command, then the workflow's own hold check and report step, read out of
// .github/workflows/refresh.yml. `gh` is a stand-in (tests/fake-gh.ts) that keeps its issues in a file.
// Nothing here contacts a source host or GitHub.
import "./setup.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { DATA_DIR } from "../ingest/src/config.ts";
import { type Gh, HOLD_LABEL, HOLD_RETRY_WAITS_S, ISSUE_TITLE, main, placeHold } from "../ingest/src/crawl-hold.ts";
import type { FakeIssue, FakeState } from "./fake-gh.ts";
import { TESTS } from "./helpers.ts";

const tmp = (name: string) => mkdtempSync(join(tmpdir(), `mgh-${name}-`));
const WORKFLOW = readFileSync(join(DATA_DIR, ".github", "workflows", "refresh.yml"), "utf8");
const RUN_URL = "https://github.com/example/repo/actions/runs/1";

/** One step of the workflow, as text: from its `- name:` line to the next step or job. */
function stepText(name: string): string {
  const lines = WORKFLOW.split("\n");
  const at = lines.findIndex((l) => l === `      - name: ${name}`);
  assert.notEqual(at, -1, `refresh.yml has no step named ${name}`);
  let end = at + 1;
  while (end < lines.length && !/^ {6}- |^ {0,4}\S/.test(lines[end]!)) end += 1;
  return lines.slice(at, end).join("\n");
}
/** The shell script of a step's `run: |` block. */
function runBlock(name: string): string {
  const lines = stepText(name).split("\n");
  const at = lines.findIndex((l) => /^ {8}run: \|$/.test(l));
  assert.notEqual(at, -1, `step ${name} has no run block`);
  return lines.slice(at + 1).map((l) => l.slice(10)).join("\n");
}

/** A directory whose `gh` is the stand-in, and the file that holds its issues and the calls it got. */
function fakeGh(issues: FakeIssue[] = []): { path: string; state: () => FakeState; env: (extra?: Record<string, string>) => Record<string, string> } {
  const dir = tmp("fake-gh");
  const file = join(dir, "state.json");
  writeFileSync(file, JSON.stringify({ issues, labels: [], calls: [], failed: 0 } satisfies FakeState));
  writeFileSync(join(dir, "gh"), `#!/bin/sh\nexec "${process.execPath}" "${join(TESTS, "fake-gh.ts")}" "$@"\n`);
  chmodSync(join(dir, "gh"), 0o755);
  // The stand-in is first on the path. The real GitHub CLI is never reached, and no token is passed on.
  const path = `${dir}:${dirname(process.execPath)}:/usr/bin:/bin`;
  return {
    path,
    state: () => JSON.parse(readFileSync(file, "utf8")) as FakeState,
    env: (extra = {}) => ({ PATH: path, HOME: dir, FAKE_GH_STATE: file, GH_TOKEN: "not-a-token", GH_REPO: "example/repo", ...extra }),
  };
}
const holdCommand = (env: Record<string, string>) => {
  const r = spawnSync(process.execPath, [join(DATA_DIR, "ingest", "src", "crawl-hold.ts")], { cwd: DATA_DIR, encoding: "utf8", env: { ...env, RUN_URL } });
  return { status: r.status, text: r.stdout + r.stderr };
};
/** Run a step's shell block the way the runner does: bash, stop on the first error, outputs to a file. */
const bashStep = (name: string, env: Record<string, string>) => {
  const dir = tmp("step");
  const output = join(dir, "output");
  writeFileSync(output, "");
  const r = spawnSync("/bin/bash", ["-e", "-o", "pipefail", "-c", runBlock(name)], { cwd: dir, encoding: "utf8", env: { ...env, GITHUB_OUTPUT: output } });
  return { status: r.status, text: r.stdout + r.stderr, output: readFileSync(output, "utf8") };
};
const holdCheck = (env: Record<string, string>) => bashStep("Stop if a crawl hold is in place", env);
const openHeld = (s: FakeState) => s.issues.filter((i) => i.state === "open" && i.labels.includes(HOLD_LABEL));

test("the workflow places the hold in the refresh job, on stopped_refusal, whatever happened to the steps around it", () => {
  const step = stepText("Place the crawl hold");
  assert.match(step, /^ {8}if: \$\{\{ always\(\) && steps\.refresh\.outputs\.state == 'stopped_refusal' \}\}$/m);
  assert.match(step, /^ {8}run: node ingest\/src\/crawl-hold\.ts$/m);
  // It is a step of the refresh job, after the refresh and before the job can end, not a step of the report job.
  const names = [...WORKFLOW.matchAll(/^ {6}- name: (.+)$/gm)].map((m) => m[1]!);
  const at = (n: string) => names.indexOf(n);
  assert.ok(at("Refresh") !== -1 && at("Place the crawl hold") === at("Refresh") + 1, names.join(" | "));
  assert.ok(WORKFLOW.indexOf("- name: Place the crawl hold") < WORKFLOW.indexOf("\n  report:"));
  // The hold check that every run starts with still reads the same label.
  assert.match(runBlock("Stop if a crawl hold is in place"), new RegExp(`gh issue list --state open --label ${HOLD_LABEL} `));
});

test("after a refusal, the hold is in place and the next run makes no request, though the report job never ran", () => {
  // 1. A refresh ends stopped_refusal. The refusal is already on record in the cache, so no request is made.
  const cache = tmp("refused");
  writeFileSync(join(cache, "run.json"), JSON.stringify({ run_id: "run-refused", started_at: "2026-12-03T20:00:00Z" }));
  const refusal = { seq: 0, run_id: "run-refused", kind: "page", url: "https://www.usa.gov/real-id", host: "www.usa.gov", status: 403, outcome: "refusal", ended_at: "2026-12-03T20:00:11.000Z", ended_ms: Date.UTC(2026, 11, 3, 20, 0, 11), delay_s: 10 };
  writeFileSync(join(cache, "crawl_log.jsonl"), JSON.stringify(refusal) + "\n");
  const output = join(tmp("gh-output"), "output");
  writeFileSync(output, "");
  const published = tmp("published");
  const refresh = spawnSync(process.execPath, [join(DATA_DIR, "ingest", "src", "refresh.ts"), "--published", published, "--scratch", tmp("scratch")], {
    cwd: DATA_DIR,
    encoding: "utf8",
    env: { ...process.env, MGH_CACHE_DIR: cache, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(tmp("gh-output"), "summary") },
  });
  assert.equal(refresh.status, 3, refresh.stdout + refresh.stderr);
  assert.match(readFileSync(output, "utf8"), /^state=stopped_refusal\npublished=false\n/);
  assert.equal(readFileSync(join(cache, "crawl_log.jsonl"), "utf8").trim().split("\n").length, 1, "the refresh made a request");

  // 2. Before the hold is placed, the hold check lets a run through. This is the gap the step closes.
  const gh = fakeGh();
  const before = holdCheck(gh.env());
  assert.equal(before.status, 0, before.text);
  assert.equal(before.output, "");

  // 3. The refresh job's own step places the hold. The report job is not run at all.
  const placed = holdCommand(gh.env());
  assert.equal(placed.status, 0, placed.text);
  assert.match(placed.text, /The crawl hold is in place: issue 1 is open and carries the crawl-hold label/);
  const s = gh.state();
  assert.equal(s.issues.length, 1);
  assert.deepEqual([s.issues[0]!.title, s.issues[0]!.state, s.issues[0]!.labels], [ISSUE_TITLE, "open", [HOLD_LABEL]]);
  assert.ok(s.issues[0]!.body.includes(RUN_URL) && s.issues[0]!.body.includes("A host refused the crawler"));

  // 4. The next run: the workflow's own hold check stops it before the checkout, the crawl, or any request.
  const next = holdCheck(gh.env());
  assert.equal(next.status, 1, next.text);
  assert.equal(next.output, "state=held\n");
  assert.match(next.text, /An open issue carries the crawl-hold label/);

  // Every call went to the stand-in, and each one is a label or issue call.
  for (const call of gh.state().calls) assert.ok(["label", "issue"].includes(call[0]!), call.join(" "));
});

test("the hold goes on the issue that is already open, and the report job then adds to the same issue", () => {
  const earlier: FakeIssue = { number: 7, title: ISSUE_TITLE, state: "open", labels: [], body: "An earlier failed run.", comments: [] };
  const closed: FakeIssue = { number: 3, title: ISSUE_TITLE, state: "closed", labels: [], body: "", comments: [] };
  const gh = fakeGh([closed, earlier]);
  const placed = holdCommand(gh.env());
  assert.equal(placed.status, 0, placed.text);
  let s = gh.state();
  assert.equal(s.issues.length, 2, "a second issue was opened");
  assert.deepEqual(openHeld(s).map((i) => i.number), [7]);
  assert.equal(s.issues.find((i) => i.number === 7)!.comments.length, 1);
  assert.deepEqual(s.issues.find((i) => i.number === 3)!.labels, []);
  // The report job runs afterward, as it does when nothing else goes wrong: one issue, one more comment, the label kept.
  const report = bashStep("Open or update the issue", gh.env({ RESULT: "failure", STATE: "stopped_refusal", PUSHED: "skipped", EVENT: "schedule", LIMIT: "", RUN_URL }));
  assert.equal(report.status, 0, report.text);
  assert.match(report.text, /Updated issue 7/);
  s = gh.state();
  assert.equal(s.issues.length, 2);
  assert.deepEqual(openHeld(s).map((i) => i.number), [7]);
  assert.equal(s.issues.find((i) => i.number === 7)!.comments.length, 2);
  // And the reverse order holds too: a hold placed twice is one label on one issue.
  assert.equal(holdCommand(gh.env()).status, 0);
  assert.deepEqual(openHeld(gh.state()).map((i) => i.number), [7]);
  assert.equal(gh.state().issues.length, 2);
});

test("a GitHub fault is retried, and a hold that cannot be placed or read back fails the step", async () => {
  // Two faults, then an answer: the hold is placed. The waits are the ones in the code; no time passes here.
  const flaky = fakeGh();
  const waits: number[] = [];
  const through = (env: Record<string, string>): Gh => (args) => {
    const r = spawnSync("gh", args, { encoding: "utf8", env });
    return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  };
  const quiet = { sleep: async (ms: number) => void waits.push(ms), say: () => {} };
  const r = await placeHold({ runUrl: RUN_URL, gh: through(flaky.env({ FAKE_GH_FAIL: "2 issue create" })), ...quiet });
  assert.deepEqual([r.issue, r.opened, r.held], [1, true, 1]);
  assert.deepEqual(waits, HOLD_RETRY_WAITS_S.slice(0, 2).map((s) => s * 1000));
  assert.equal(flaky.state().issues.length, 1);

  // GitHub never answers: the command exits 1 and says what to do by hand. It does not report a hold.
  const down = fakeGh();
  await assert.rejects(placeHold({ runUrl: RUN_URL, gh: through(down.env({ FAKE_GH_FAIL: "99 label create" })), ...quiet }), /create the label failed after 4 tries/);
  assert.equal(openHeld(down.state()).length, 0);
  const said: string[] = [];
  const code = await main({ runUrl: RUN_URL, gh: through(down.env({ FAKE_GH_FAIL: "99 issue list" })), ...quiet, warn: (m) => void said.push(m) });
  assert.equal(code, 1);
  assert.match(said.join("\n"), /^::error::The crawl hold was not placed: list the open issues failed after 4 tries .* Add the crawl-hold label to an open issue by hand/);
  assert.equal(openHeld(down.state()).length, 0);

  // The label call succeeded and the label cannot be read back: that is a failure, not a hold.
  const unseen = through(fakeGh().env());
  const blind: Gh = (args) => (args.includes("--jq") ? { status: 0, stdout: "0\n", stderr: "" } : unseen(args));
  await assert.rejects(placeHold({ runUrl: RUN_URL, gh: blind, ...quiet }), /read the hold back failed after 4 tries \(unexpected answer: 0\)/);
});
