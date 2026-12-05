// The state-layer coverage table. Everything here is computed from files in dataset/ and contract/, so
// check:coverage can recompute it on a fresh clone (disposition 16: no count is typed by hand).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONTRACT_DIR } from "./config.ts";

export interface Jurisdiction {
  code: string;
  name: string;
}
export const loadJurisdictions = (): Jurisdiction[] => (JSON.parse(readFileSync(join(CONTRACT_DIR, "jurisdictions.json"), "utf8")) as { jurisdictions: Jurisdiction[] }).jurisdictions;

/** contract/mapping.json: which CDC event section belongs to which task. */
export const loadCdcEventMap = (): Record<string, string> =>
  (JSON.parse(readFileSync(join(CONTRACT_DIR, "mapping.json"), "utf8")) as { cdc_w2w_event_to_task: Record<string, string> }).cdc_w2w_event_to_task;

export const CDC_ID = "cdc-w2w";
export const MEDICAID_ID = "medicaid-state-contacts";

export interface Route {
  text: string;
  url: string;
  kind: "rostered_source" | "usa_gov_state_directory" | "state_link_text";
  source_id: string | null;
}
export interface TaskLite {
  id: string;
  title: string;
  state_routing: Route[];
  varies_by_state_basis: string[];
}
export interface VersionLite {
  id: string;
  task_id: string;
  jurisdiction: string;
  source_id: string;
}
export interface OfficeLite {
  id: string;
  kind: string;
  jurisdiction: string | null;
}
export interface LedgerLite {
  url: string;
  bucket: string;
  reason: string | null;
  page_type: string | null;
  status: number | null;
}
export interface StateLedgerLite {
  source_id: string;
  url: string;
  unit: string | null;
  bucket: string;
  reason: string | null;
}

export const bare = (u: string): string => u.replace(/#.*$/, "").replace(/\/+$/, "");
export const slugOf = (u: string): string => new URL(u).pathname.replace(/^\/+|\/+$/g, "");

/** What one routing link on a task page gives the state layer. */
export interface RouteUse {
  route: Route;
  /** The state-layer source this link leads to, or null when the link leads to no source on the roster. */
  source_id: string | null;
  why: string;
}
export interface StateTask {
  task_id: string;
  title: string;
  uses: RouteUse[];
  /** Distinct sources, in the order the page links them. */
  sources: string[];
}

/**
 * The state-varying task list (node A2 step 2). A task is on the list when its USA.gov page routes by state:
 * its state_routing[] holds at least one link (basis state_link, contract/mapping.json). A task that a roster
 * source covers per state is always such a task, because the source is found through that link.
 * `directories` holds the URLs of the fetched State Office pages (crawl_ledger.jsonl).
 */
export function stateVaryingTasks(tasks: TaskLite[], directories: Set<string>, cdcTasks: Set<string>): StateTask[] {
  const out: StateTask[] = [];
  for (const t of tasks) {
    if (!t.state_routing.length) continue;
    const uses: RouteUse[] = t.state_routing.map((route) => {
      if (route.kind === "usa_gov_state_directory") {
        return directories.has(bare(route.url))
          ? { route, source_id: slugOf(route.url), why: "USA.gov state directory page" }
          : { route, source_id: null, why: "USA.gov state path that is not a fetched state directory page" };
      }
      if (route.kind === "rostered_source" && route.source_id === MEDICAID_ID) return { route, source_id: MEDICAID_ID, why: "roster source" };
      if (route.kind === "rostered_source" && route.source_id === CDC_ID) {
        return cdcTasks.has(t.id) ? { route, source_id: CDC_ID, why: "roster source" } : { route, source_id: null, why: "roster source, but contract/mapping.json maps no CDC event to this task" };
      }
      return { route, source_id: null, why: "link text names a state; the link leads to no source on the roster" };
    });
    const sources: string[] = [];
    for (const u of uses) if (u.source_id && !sources.includes(u.source_id)) sources.push(u.source_id);
    // A CDC event that the contract maps to this task counts even when the page reaches CDC by another link.
    if (cdcTasks.has(t.id) && !sources.includes(CDC_ID)) sources.push(CDC_ID);
    out.push({ task_id: t.id, title: t.title, uses, sources });
  }
  return out;
}

export interface CoverageInput {
  tasks: TaskLite[];
  versions: VersionLite[];
  agencies: OfficeLite[];
  ledger: LedgerLite[];
  stateLedger: StateLedgerLite[];
}

export const directoryUrls = (ledger: LedgerLite[]): Set<string> =>
  new Set(ledger.filter((r) => r.page_type === "State Office Page" && r.status === 200 && (r.bucket === "parsed" || r.bucket === "fetched")).map((r) => bare(r.url)));

const cell = (s: string): string => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
const codes = (list: string[], total: number): string => (list.length === 0 ? "none" : list.length === total ? `all ${total}` : list.join(", "));

export interface Coverage {
  tasks: StateTask[];
  /** task_id to the jurisdictions that have at least one record. */
  covered: Map<string, Set<string>>;
  /** `${task_id} ${source_id}` to jurisdictions. */
  bySource: Map<string, Set<string>>;
  problems: string[];
}

export function computeCoverage(input: CoverageInput, jurisdictions: Jurisdiction[], cdcMap: Record<string, string>): Coverage {
  const known = new Set(jurisdictions.map((j) => j.code));
  const tasks = stateVaryingTasks(input.tasks, directoryUrls(input.ledger), new Set(Object.values(cdcMap)));
  const listed = new Map(tasks.map((t) => [t.task_id, t]));
  const covered = new Map<string, Set<string>>();
  const bySource = new Map<string, Set<string>>();
  const problems: string[] = [];
  for (const v of input.versions) {
    if (!known.has(v.jurisdiction)) problems.push(`state_version ${v.id}: jurisdiction ${v.jurisdiction} is not in contract/jurisdictions.json`);
    const t = listed.get(v.task_id);
    if (!t) problems.push(`state_version ${v.id}: task ${v.task_id} is not on the state-varying task list`);
    else if (!t.sources.includes(v.source_id)) problems.push(`state_version ${v.id}: source ${v.source_id} is not a source the task's page leads to`);
    if (!covered.has(v.task_id)) covered.set(v.task_id, new Set());
    covered.get(v.task_id)!.add(v.jurisdiction);
    const key = `${v.task_id} ${v.source_id}`;
    if (!bySource.has(key)) bySource.set(key, new Set());
    bySource.get(key)!.add(v.jurisdiction);
  }
  for (const a of input.agencies) {
    if (a.kind === "state_office" && (!a.jurisdiction || !known.has(a.jurisdiction))) problems.push(`agency ${a.id}: jurisdiction ${a.jurisdiction} is not in contract/jurisdictions.json`);
  }
  return { tasks, covered, bySource, problems };
}

/** COVERAGE.md. Deterministic: the same dataset files give the same bytes. */
export function renderCoverage(input: CoverageInput, jurisdictions: Jurisdiction[], cdcMap: Record<string, string>): string {
  const cov = computeCoverage(input, jurisdictions, cdcMap);
  const all = jurisdictions.map((j) => j.code);
  const N = all.length;
  const out: string[] = [];
  const withRecord = cov.tasks.filter((t) => (cov.covered.get(t.task_id)?.size ?? 0) > 0);
  const full = cov.tasks.filter((t) => (cov.covered.get(t.task_id)?.size ?? 0) === N);

  out.push("# State-layer coverage", "");
  out.push("This file is computed. To rebuild it, run `npm run check:coverage -- --write`. To check it against the dataset, run `npm run check:coverage`. Do not edit it by hand.", "");
  out.push("## How to read this file", "");
  out.push(`- The contract lists ${N} states and territories (\`contract/jurisdictions.json\`). The node packet asks for 56; this file covers all ${N}.`);
  out.push("- A state version is one record for one task, in one state or territory, from one source. It holds names, links, phone numbers, addresses, fees, and dates as the source states them. It holds no copied paragraph.");
  out.push("- A gap means this dataset has no state-specific record for that task and place. A gap does not mean the state has no rule, no fee, or no office. For a gap, see the federal guidance and the state's official site.");
  out.push("- No record is written for a gap. A place with no source record has no line in `state_versions.jsonl`.", "");

  out.push("## Summary", "");
  out.push("| Measure | Count |", "|---|---|");
  out.push(`| Tasks in \`tasks.jsonl\` | ${input.tasks.length} |`);
  out.push(`| State-varying tasks | ${cov.tasks.length} |`);
  out.push(`| State-varying tasks with at least one state version | ${withRecord.length} |`);
  out.push(`| State-varying tasks with a state version in all ${N} jurisdictions | ${full.length} |`);
  out.push(`| State-varying tasks with no state version | ${cov.tasks.length - withRecord.length} |`);
  out.push(`| State versions in \`state_versions.jsonl\` | ${input.versions.length} |`);
  out.push(`| State office records in \`agencies.jsonl\` | ${input.agencies.filter((a) => a.kind === "state_office").length} |`, "");

  out.push("## Which tasks vary by state", "");
  out.push("The list comes from the data, not from a hand-made list. A task is state-varying when its USA.gov page links to a state-level destination: its `state_routing[]` field in `tasks.jsonl` holds at least one link. The rules that fill `state_routing[]` are in `contract/mapping.json`. Each link leads to one of these:", "");
  out.push("- **A USA.gov state directory page.** The page lists one link per state or territory. Each listed link becomes a state version. The source ID is the directory's path, for example `state-motor-vehicle-services`.");
  out.push(`- **A roster source.** \`${MEDICAID_ID}\` gives one state version per state block on its page. \`${CDC_ID}\` gives one per state page, for the tasks that \`contract/mapping.json\` maps a CDC event to: ${Object.entries(cdcMap).map(([e, t]) => `${e} to \`${t}\``).join(", ")}.`);
  out.push("- **Neither.** The link text names a state, and the link leads to a page that is not on the source roster. The task is state-varying and has no state version from that link.", "");

  out.push("## Coverage by task", "");
  out.push(`Each row shows which of the ${N} jurisdictions have at least one state version for the task, and names every gap.`, "");
  out.push(`| Task | Sources | With a record | Jurisdictions with a record | Gaps |`, "|---|---|---|---|---|");
  for (const t of cov.tasks) {
    const have = all.filter((c) => cov.covered.get(t.task_id)?.has(c));
    const gaps = all.filter((c) => !have.includes(c));
    out.push(`| \`${t.task_id}\` | ${t.sources.length ? t.sources.map((s) => `\`${s}\``).join(", ") : "none on the roster"} | ${have.length} of ${N} | ${codes(have, N)} | ${codes(gaps, N)} |`);
  }
  out.push("");

  out.push("## Coverage by task and source", "");
  out.push("A task can have more than one source. Each source is recorded on its own and never merged (disposition 10).", "");
  out.push("| Task | Source | Records | Gaps for this source |", "|---|---|---|---|");
  for (const t of cov.tasks) {
    for (const s of t.sources) {
      const have = cov.bySource.get(`${t.task_id} ${s}`) ?? new Set<string>();
      out.push(`| \`${t.task_id}\` | \`${s}\` | ${have.size} | ${codes(all.filter((c) => !have.has(c)), N)} |`);
    }
  }
  out.push("");

  out.push("## Source pages and blocks that gave no record", "");
  const noRecord: string[] = [];
  for (const r of input.ledger) {
    if (r.reason && /state-layer/.test(r.reason)) noRecord.push(`| \`usa-gov\` | ${cell(r.url)} | ${cell(r.reason)} |`);
  }
  for (const r of input.stateLedger) {
    if (r.bucket !== "parsed") noRecord.push(`| \`${r.source_id}\` | ${cell(r.url)}${r.unit ? ` (${cell(r.unit)})` : ""} | ${cell(r.reason ?? "")} |`);
  }
  if (noRecord.length) out.push("| Source | Page or block | Why it gave no record |", "|---|---|---|", ...noRecord, "");
  else out.push("None.", "");

  out.push("## State offices", "");
  out.push("State offices are `agency` records of kind `state_office` in `agencies.jsonl`, read from the USA.gov `/states/` pages. Each row counts the office records for one jurisdiction.", "");
  out.push("| Jurisdiction | Code | Office records |", "|---|---|---|");
  const noOffice: string[] = [];
  for (const j of jurisdictions) {
    const n = input.agencies.filter((a) => a.kind === "state_office" && a.jurisdiction === j.code).length;
    if (!n) noOffice.push(j.code);
    out.push(`| ${j.name} | ${j.code} | ${n} |`);
  }
  out.push("", `Jurisdictions with no state office record: ${codes(noOffice, N)}.`, "");

  out.push("## Evidence for each state-varying task", "");
  out.push("Each row is one link on the task's USA.gov page, as stored in the task's `state_routing[]`.", "");
  out.push("| Task | Link text | Link | What the link gives the state layer |", "|---|---|---|---|");
  for (const t of cov.tasks) {
    for (const u of t.uses) out.push(`| \`${t.task_id}\` | ${cell(u.route.text)} | ${cell(u.route.url)} | ${u.source_id ? `source \`${u.source_id}\`` : "no source"}: ${u.why} |`);
  }
  out.push("");

  const textOnly = input.tasks.filter((t) => !t.state_routing.length && t.varies_by_state_basis.includes("state_text"));
  out.push("## Tasks that mention states and link to no state page", "");
  out.push(`${textOnly.length} tasks have text that matches a state pattern in \`contract/mapping.json\` and no state-level link. They are not on the state-varying list, because the page routes nowhere by state. They have no state version. That is a gap, not a statement that the task is the same in every state.`, "");
  if (textOnly.length) out.push(textOnly.map((t) => `\`${t.id}\``).join(", "), "");

  out.push("## Limits", "");
  out.push(`- A \`${CDC_ID}\` record holds the first event of the page's section for the task, for example the state-level office for marriage records. When a section lists a second event, such as county records, that event is not stored. Follow the record's \`source_url\` for it.`);
  out.push("- A fee is stored only as the source's own short cost line. A source page that states no cost line gives a `null` fee. `null` means the dataset holds no value. It never means free.");
  out.push("- A USA.gov directory record holds one link and no office name, because the directory page prints a link and a state name only.");
  out.push("- `CRAWL_REPORT.md` describes the federal layer as it was built before the state layer was added. `manifest.json` describes both layers.");
  return out.join("\n") + "\n";
}
