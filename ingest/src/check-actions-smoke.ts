// check:actions-smoke: read the latest smoke run of the refresh workflow from GitHub Actions and pass only
// when that run concluded `success`. A smoke run is a `workflow_dispatch` run that was given a `limit`; the
// workflow names such a run "Smoke refresh (limit N)", and that name is how this command tells it from a full
// refresh that was dispatched by hand.
// Usage: npm run check:actions-smoke
// It needs the GitHub CLI, signed in, and it runs `gh run list` in this repository.
import { spawnSync } from "node:child_process";
import { DATA_DIR } from "./config.ts";

const WORKFLOW = "refresh.yml";
const SMOKE_TITLE = /^Smoke refresh \(limit [0-9]+\)$/;

interface Run {
  databaseId: number;
  displayTitle: string;
  event: string;
  status: string;
  conclusion: string | null;
  createdAt: string;
  url: string;
}

const r = spawnSync("gh", ["run", "list", "--workflow", WORKFLOW, "--event", "workflow_dispatch", "--limit", "50", "--json", "databaseId,displayTitle,event,status,conclusion,createdAt,url"], { cwd: DATA_DIR, encoding: "utf8" });
if (r.status !== 0) {
  console.error(`FAIL  gh run list did not run (exit ${r.status}): ${(r.stderr || String(r.error ?? "")).trim()}`);
  process.exit(1);
}
const runs = (JSON.parse(r.stdout) as Run[]).filter((x) => x.event === "workflow_dispatch" && SMOKE_TITLE.test(x.displayTitle)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
const latest = runs[0];
if (!latest) {
  console.error(`FAIL  ${WORKFLOW} has no workflow_dispatch smoke run. Start one: gh workflow run ${WORKFLOW} -f limit=25`);
  process.exit(1);
}
console.log(`latest smoke run  ${latest.displayTitle}, created ${latest.createdAt}`);
console.log(`url               ${latest.url}`);
console.log(`status            ${latest.status}; conclusion ${latest.conclusion || "none yet"}`);
if (latest.status !== "completed" || latest.conclusion !== "success") {
  console.error(`FAIL  the latest smoke run did not conclude success`);
  process.exit(1);
}
console.log("check:actions-smoke passed");
