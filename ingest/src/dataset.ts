// Build the federal layer from the raw cache. Pure: it reads the cache and the contract, and writes nothing.
// Every sitemap URL lands in exactly one bucket: parsed, fetched, skipped, or failed.
import Ajv2020 from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import { type AgencyCensus, addToCensus, checkAgencyPage, emptyAgencyCensus } from "./agency-check.ts";
import { HOST, ROBOTS_URL, SITEMAP_URL, SOURCE_NAME } from "./config.ts";
import { type CacheMeta, type LogEntry, readBody, readLog, readMeta } from "./fetcher.ts";
import { CONTROL_CHARS, decodeBody, load, pageTypeLabel, readShell, type Shell } from "./html.ts";
import { loadMapping, loadSchema } from "./mapping.ts";
import { type AgencyRecord, isAgencyPage, parseAgency } from "./parse-agency.ts";
import { type Card, type LifeEventRecord, type Target, buildLifeEvent, lifeEventCards, navigationCards } from "./parse-life-event.ts";
import { type TaskRecord, parseTask, responsibleAgencies } from "./parse-task.ts";
import { type RobotsRules, isAllowed, pathOf } from "./robots.ts";
import { parseSitemap, scopeOf, type UrlClass } from "./sitemap.ts";

export type Bucket = "parsed" | "fetched" | "skipped" | "failed";

export interface LedgerRow {
  url: string;
  bucket: Bucket;
  /** Why the URL is in its bucket. Null only for parsed. */
  reason: string | null;
  url_class: UrlClass | null;
  page_type: string | null;
  status: number | null;
  fetched_at: string | null;
  bytes: number | null;
  sha256: string | null;
  /** state_version only on a row the state layer re-bucketed (state-layer.ts patchLedger). */
  record_type: "task" | "life_event" | "agency" | "state_version" | null;
  /** Null on a state-layer row: one page gives many records, counted in `records`. */
  record_id: string | null;
  /** State-layer rows only: how many records name this page as their source_url. */
  records?: number;
}

export interface Build {
  run_id: string;
  tasks: TaskRecord[];
  life_events: LifeEventRecord[];
  agencies: AgencyRecord[];
  ledger: LedgerRow[];
  /** In-scope URLs with no result yet. A complete crawl has none. */
  pending: string[];
  sitemap: { url: string; fetched_at: string; bytes: number; sha256: string; loc_count: number; body: Buffer };
  robots: { fetched_at: string; sha256: string | null; rules: RobotsRules };
  log: LogEntry[];
  /** Parser census for the crawl report: page counts, never a quality claim. */
  census: {
    uncaptured_elements: Record<string, number>;
    /** Page-to-record check of every agency page (agency-check.ts). The build fails when it holds a problem. */
    agency_check: AgencyCensus;
    tasks_with_uncaptured: string[];
    last_updated_unparsed: string[];
    charsets: Record<string, number>;
  };
}

// ajv ships CommonJS; under NodeNext the callable is on .default.
const Ajv = (Ajv2020 as unknown as { default?: typeof Ajv2020 }).default ?? Ajv2020;
const addFormats = (addFormatsModule as unknown as { default?: typeof addFormatsModule }).default ?? addFormatsModule;

export type Validate = ((value: unknown) => boolean) & { errors?: { instancePath: string; message?: string }[] | null };

export function compileSchema(name: string): Validate {
  const { $id: _id, ...rest } = loadSchema(name);
  const ajv = new (Ajv as unknown as new (o: object) => { compile(s: object): Validate })({ allErrors: true, strict: true, strictTypes: false, strictRequired: false });
  (addFormats as unknown as (a: object) => void)(ajv);
  return ajv.compile(rest);
}

export const schemaErrors = (v: Validate): string =>
  (v.errors ?? [])
    .slice(0, 3)
    .map((e) => `${e.instancePath || "/"} ${e.message ?? ""}`)
    .join("; ");

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const bareUrl = (u: string): string => u.replace(/#.*$/, "").replace(/\/+$/, "");

function hasControlChars(value: unknown): boolean {
  if (typeof value === "string") return CONTROL_CHARS.test(value);
  if (Array.isArray(value)) return value.some(hasControlChars);
  if (value && typeof value === "object") return Object.values(value).some(hasControlChars);
  return false;
}

interface Page {
  url: string;
  meta: CacheMeta;
  shell: Shell;
  kind: "agency" | "task" | "life_event" | "navigation" | "other";
  label: string;
  agency?: AgencyRecord;
  task?: TaskRecord;
  cards?: Card[];
}

export function buildFromCache(runId: string): Build {
  const mapping = loadMapping();
  const validate = { task: compileSchema("task.schema.json"), life_event: compileSchema("life_event.schema.json"), agency: compileSchema("agency.schema.json") };
  const log = readLog().filter((e) => e.run_id === runId);
  const robotsEntry = [...log].reverse().find((e) => e.kind === "robots" && e.robots);
  if (!robotsEntry) throw new Error("the crawl log holds no usable robots.txt fetch for this run");
  const rules = robotsEntry.robots!;

  const smMeta = readMeta(SITEMAP_URL);
  const smBody = readBody(SITEMAP_URL);
  if (!smMeta || smMeta.run_id !== runId || !smBody) throw new Error("the cache holds no sitemap for this run");
  const locs = parseSitemap(smBody.toString("utf8"));

  const census: Build["census"] = { uncaptured_elements: {}, agency_check: emptyAgencyCensus(), tasks_with_uncaptured: [], last_updated_unparsed: [], charsets: {} };
  const ledger = new Map<string, LedgerRow>();
  const order: string[] = [];
  const pages: Page[] = [];
  const pending: string[] = [];
  const seen = new Set<string>();

  const row = (url: string, bucket: Bucket, reason: string | null, extra: Partial<LedgerRow> = {}): LedgerRow => {
    const r: LedgerRow = { url, bucket, reason, url_class: null, page_type: null, status: null, fetched_at: null, bytes: null, sha256: null, record_type: null, record_id: null, ...extra };
    ledger.set(url, r);
    return r;
  };

  for (const url of locs) {
    order.push(url);
    if (seen.has(url)) {
      // A repeated <loc> is its own sitemap entry; it is accounted for and never fetched twice.
      ledger.set(`${url}#dup${order.length}`, { url, bucket: "skipped", reason: "not fetched: repeated sitemap entry", url_class: null, page_type: null, status: null, fetched_at: null, bytes: null, sha256: null, record_type: null, record_id: null });
      continue;
    }
    seen.add(url);
    const scope = scopeOf(url);
    if (!scope.fetch) {
      row(url, "skipped", scope.reason);
      continue;
    }
    const url_class = scope.url_class;
    if (!isAllowed(rules, pathOf(url))) {
      row(url, "skipped", "not fetched: disallowed by robots.txt", { url_class });
      continue;
    }
    const meta = readMeta(url);
    if (!meta || meta.run_id !== runId) {
      pending.push(url);
      row(url, "failed", "pending: not fetched yet (the crawl is incomplete)", { url_class });
      continue;
    }
    const base = { url_class, status: meta.status, fetched_at: meta.fetched_at, bytes: meta.bytes, sha256: meta.sha256 };
    if (meta.outcome === "redirect") {
      row(url, "failed", `redirect (HTTP ${meta.status}) to ${meta.location ?? "an unstated location"}; not followed (disposition 4)`, base);
      continue;
    }
    if (meta.outcome === "transient") {
      row(url, "failed", `deferred after ${meta.attempts} attempts: infrastructure fault (${meta.status ? `HTTP ${meta.status}` : meta.error}) (disposition 2)`, base);
      continue;
    }
    // A 304 on a conditional request is a page whose cached body the host confirmed: it is parsed like a 200.
    if (meta.outcome !== "ok" && meta.outcome !== "not_modified") {
      row(url, "failed", `HTTP ${meta.status}`, base);
      continue;
    }
    const body = readBody(url);
    if (!body || !body.length) {
      row(url, "failed", "empty body on HTTP 200 (disposition 4)", base);
      continue;
    }
    if (meta.content_type && !/html/i.test(meta.content_type)) {
      row(url, "fetched", `no federal-layer record: not an HTML page (${meta.content_type.split(";")[0]})`, base);
      continue;
    }
    let text: string;
    try {
      const d = decodeBody(body, meta.content_type);
      text = d.text;
      census.charsets[`${d.charset} (from ${d.charset_from})`] = (census.charsets[`${d.charset} (from ${d.charset_from})`] ?? 0) + 1;
    } catch (e) {
      row(url, "failed", `decode: ${(e as Error).message} (disposition 8)`, base);
      continue;
    }
    const $ = load(text);
    const shell = readShell($);
    const label = pageTypeLabel(shell, url);
    const withType = { ...base, page_type: label };
    if (!shell.has_main) {
      row(url, "failed", "wrong shape on HTTP 200: no main#main-content (disposition 4)", base);
      continue;
    }
    if (shell.canonical && bareUrl(shell.canonical) !== bareUrl(url)) {
      row(url, "failed", `wrong content on HTTP 200: the page's canonical URL is ${shell.canonical} (disposition 4)`, withType);
      continue;
    }
    if (shell.lang && !/^en\b/i.test(shell.lang)) {
      row(url, "fetched", `no federal-layer record: page language is ${shell.lang} (CONFIG D7, English only)`, withType);
      continue;
    }
    if (shell.last_updated_unparsed) census.last_updated_unparsed.push(url);

    const page: Page = { url, meta, shell, kind: "other", label };
    try {
      if (isAgencyPage($, url)) {
        const id = new URL(url).pathname.replace(/^\/agencies\//, "");
        if (!ID.test(id)) {
          row(url, "failed", `agency path does not fit the contract ID rule: ${id}`, withType);
          continue;
        }
        page.kind = "agency";
        page.agency = parseAgency($, shell, url, meta.fetched_at, SOURCE_NAME);
        addToCensus(census.agency_check, id, checkAgencyPage($, page.agency));
      } else if (shell.page_type === "Standard Page") {
        const id = new URL(url).pathname.replace(/^\//, "");
        if (!ID.test(id)) {
          row(url, "fetched", "no federal-layer record: Standard Page whose path the contract task ID rule does not cover", withType);
          continue;
        }
        page.kind = "task";
        const parsed = parseTask($, shell, url, meta.fetched_at, mapping, SOURCE_NAME);
        page.task = parsed.record;
        if (parsed.uncaptured.length) {
          census.tasks_with_uncaptured.push(parsed.record.id);
          for (const tag of new Set(parsed.uncaptured)) census.uncaptured_elements[tag] = (census.uncaptured_elements[tag] ?? 0) + 1;
        }
      } else if (shell.page_type === "Life Events") {
        const id = new URL(url).pathname.replace(/^\//, "");
        if (!ID.test(id)) {
          row(url, "fetched", "no federal-layer record: Life Events page whose path the contract ID rule does not cover", withType);
          continue;
        }
        page.kind = "life_event";
        page.cards = lifeEventCards($, url);
      } else if (shell.page_type === "Navigation Page") {
        page.kind = "navigation";
        page.cards = navigationCards($, url);
      }
    } catch (e) {
      row(url, "failed", `parse: ${(e as Error).message}`, withType);
      continue;
    }
    pages.push(page);
    row(url, "fetched", `no federal-layer record for page type: ${label}`, withType);
  }

  // Agencies first: tasks point at them.
  const agencies: AgencyRecord[] = [];
  const accept = (p: Page, type: "task" | "life_event" | "agency", record: { id: string }): boolean => {
    const r = ledger.get(p.url)!;
    if (hasControlChars(record)) {
      Object.assign(r, { bucket: "failed", reason: "control characters in the page text (disposition 8)" });
      return false;
    }
    const v = validate[type];
    if (!v(record)) {
      Object.assign(r, { bucket: "failed", reason: `record does not fit the contract schema: ${schemaErrors(v)}`.slice(0, 400) });
      return false;
    }
    Object.assign(r, { bucket: "parsed", reason: null, record_type: type, record_id: record.id });
    return true;
  };
  for (const p of pages) if (p.kind === "agency" && accept(p, "agency", p.agency!)) agencies.push(p.agency!);

  const tasks: TaskRecord[] = [];
  for (const p of pages) {
    if (p.kind !== "task") continue;
    p.task!.responsible_agency = responsibleAgencies(p.task!.sections, agencies);
    if (accept(p, "task", p.task!)) tasks.push(p.task!);
    else p.task = undefined;
  }

  const targets = new Map<string, Target>();
  for (const p of pages) {
    targets.set(bareUrl(p.url), { page_type: p.shell.page_type, task_id: p.task ? p.task.id : null, nav_cards: p.kind === "navigation" ? (p.cards ?? []) : null });
  }
  const resolve = (url: string): Target | null => {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return null;
    }
    if (u.host !== HOST && u.host !== "usa.gov") return null;
    return targets.get(bareUrl(`https://${HOST}${u.pathname}`)) ?? null;
  };
  const life_events: LifeEventRecord[] = [];
  for (const p of pages) {
    if (p.kind !== "life_event") continue;
    try {
      const le = buildLifeEvent(p.shell, p.cards ?? [], p.url, p.meta.fetched_at, resolve, SOURCE_NAME);
      if (accept(p, "life_event", le)) life_events.push(le);
    } catch (e) {
      Object.assign(ledger.get(p.url)!, { bucket: "failed", reason: `parse: ${(e as Error).message}` });
    }
  }

  return {
    run_id: runId,
    tasks,
    life_events,
    agencies,
    ledger: [...ledger.values()],
    pending,
    sitemap: { url: SITEMAP_URL, fetched_at: smMeta.fetched_at, bytes: smBody.length, sha256: smMeta.sha256!, loc_count: locs.length, body: smBody },
    robots: { fetched_at: robotsEntry.ended_at, sha256: robotsEntry.sha256, rules },
    log,
    census,
  };
}

export { ROBOTS_URL };
