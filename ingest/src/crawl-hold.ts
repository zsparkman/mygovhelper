// crawl-hold: place the crawl hold after a host refused the crawler (disposition 3).
// The refresh job runs this itself, in the step after a refresh that ended stopped_refusal. The hold is the
// `crawl-hold` label on an open issue: the step "Stop if a crawl hold is in place" reads it at the start of
// every run. The job that reports a failed refresh adds the same label later; this step does not wait for
// that job, so the hold is in place when that job fails or never starts.
// Usage: node ingest/src/crawl-hold.ts
//   Reads RUN_URL. Calls the GitHub CLI, which reads GH_TOKEN and GH_REPO. It makes no request to a source host.
// Exit codes: 0 an open issue carries the label, checked after it was placed. 1 the hold could not be placed
// or could not be confirmed.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const HOLD_LABEL = "crawl-hold";
export const ISSUE_TITLE = "Weekly refresh failed";
const LABEL_DESCRIPTION = "A host refused the crawler. No refresh run makes a request while an open issue carries this label.";
/** Disposition 2: an infrastructure fault is retried three times, with these waits in seconds. */
export const HOLD_RETRY_WAITS_S = [5, 15, 30];

export interface GhResult {
  status: number | null;
  stdout: string;
  stderr: string;
}
export type Gh = (args: string[]) => GhResult;
export interface HoldResult {
  issue: number;
  /** True when this step opened the issue; false when it labeled the issue that was already open. */
  opened: boolean;
  /** Open issues that carry the label, read back after the label was placed. */
  held: number;
}

const realGh: Gh = (args) => {
  const r = spawnSync("gh", args, { encoding: "utf8" });
  return { status: r.error ? null : r.status, stdout: r.stdout ?? "", stderr: r.error ? String(r.error) : (r.stderr ?? "") };
};
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function holdText(runUrl: string): string {
  return [
    `A host refused the crawler. The refresh job placed the \`${HOLD_LABEL}\` label on this issue, and no later run makes a request while an open issue carries it.`,
    "",
    `- Run: ${runUrl || "not reported"}`,
    "",
    "Read the run log, decide whether the crawl may continue, and then remove the label or close this issue.",
    "",
    "What each state means and what to do: docs/TROUBLESHOOTING.md.",
  ].join("\n");
}

/**
 * Put the label on the open "Weekly refresh failed" issue, or open that issue with the label when none is
 * open, and then read the label back with the query the hold check uses. Throws when any call still fails
 * after its retries, or when the label cannot be read back.
 */
export async function placeHold(opts: { runUrl: string; gh?: Gh; sleep?: (ms: number) => Promise<void>; say?: (m: string) => void }): Promise<HoldResult> {
  const gh = opts.gh ?? realGh;
  const sleep = opts.sleep ?? realSleep;
  const say = opts.say ?? ((m: string) => console.log(m));
  /** One GitHub CLI call. `accept` says whether the answer is the one wanted; anything else is retried. */
  const call = async (what: string, args: string[], accept: (out: string) => boolean = () => true): Promise<string> => {
    let last = "";
    for (let attempt = 0; ; attempt++) {
      const r = gh(args);
      if (r.status === 0 && accept(r.stdout)) return r.stdout;
      last = r.status === 0 ? `unexpected answer: ${r.stdout.trim().slice(0, 200)}` : `exit ${r.status ?? "none"}: ${r.stderr.trim().slice(0, 200)}`;
      if (attempt >= HOLD_RETRY_WAITS_S.length) break;
      say(`${what}: ${last}. Trying again in ${HOLD_RETRY_WAITS_S[attempt]} s.`);
      await sleep(HOLD_RETRY_WAITS_S[attempt]! * 1000);
    }
    throw new Error(`${what} failed after ${HOLD_RETRY_WAITS_S.length + 1} tries (${last})`);
  };
  const isJsonList = (out: string): boolean => {
    try {
      return Array.isArray(JSON.parse(out));
    } catch {
      return false;
    }
  };

  await call("create the label", ["label", "create", HOLD_LABEL, "--color", "B60205", "--description", LABEL_DESCRIPTION, "--force"]);
  const open = JSON.parse(await call("list the open issues", ["issue", "list", "--state", "open", "--limit", "200", "--json", "number,title"], isJsonList)) as { number: number; title: string }[];
  // The same issue the report job picks: the first open issue with the title. One issue, never a second.
  const existing = open.find((i) => i.title === ISSUE_TITLE);
  let issue: number;
  if (existing) {
    issue = existing.number;
    await call(`label issue ${issue}`, ["issue", "edit", String(issue), "--add-label", HOLD_LABEL]);
    await call(`comment on issue ${issue}`, ["issue", "comment", String(issue), "--body", holdText(opts.runUrl)]);
    say(`Placed the ${HOLD_LABEL} label on issue ${issue}.`);
  } else {
    const url = (await call("open the issue", ["issue", "create", "--title", ISSUE_TITLE, "--label", HOLD_LABEL, "--body", holdText(opts.runUrl)], (out) => /\/issues\/\d+\s*$/.test(out))).trim();
    issue = Number(url.slice(url.lastIndexOf("/") + 1));
    say(`Opened ${url} with the ${HOLD_LABEL} label.`);
  }
  // Read it back with the hold check's own query. A hold that the next run cannot see is not a hold.
  const held = Number((await call("read the hold back", ["issue", "list", "--state", "open", "--label", HOLD_LABEL, "--limit", "1", "--json", "number", "--jq", "length"], (out) => /^[1-9]\d*\s*$/.test(out))).trim());
  return { issue, opened: !existing, held };
}

/** The command: place the hold, say what happened, and give the exit code. */
export async function main(opts: { runUrl: string; gh?: Gh; sleep?: (ms: number) => Promise<void>; say?: (m: string) => void; warn?: (m: string) => void }): Promise<number> {
  const say = opts.say ?? ((m: string) => console.log(m));
  const warn = opts.warn ?? ((m: string) => console.error(m));
  try {
    const r = await placeHold({ ...opts, say });
    say(`The crawl hold is in place: issue ${r.issue} is open and carries the ${HOLD_LABEL} label. No run makes a request until the owner removes the label or closes the issue.`);
    return 0;
  } catch (e) {
    warn(`::error::The crawl hold was not placed: ${(e as Error).message}. Add the ${HOLD_LABEL} label to an open issue by hand before the next run.`);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(await main({ runUrl: process.env.RUN_URL ?? "" }));
