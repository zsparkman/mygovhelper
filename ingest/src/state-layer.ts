// Build the state layer from cached pages. Pure apart from the reader it is given: it reads pages and the
// contract, and writes nothing. Sources: the USA.gov /states/ pages and state directory pages (already in the
// USA.gov cache), and the two roster sources admitted at P0 under PREAUTH P1 (cdc-w2w, medicaid-state-contacts).
// A place with no source record gets no record (disposition 9); it shows as a gap in COVERAGE.md.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CDC_INDEX_URL, type CdcEvent, parseCdcIndex, parseCdcState } from "../sources/cdc-w2w.ts";
import { MEDICAID_URL, parseMedicaid } from "../sources/medicaid-state-contacts.ts";
import { type DirectoryEntry, directorySlug, isDirectoryPage, parseDirectory } from "../sources/usa-gov-directory.ts";
import { isStatePage, parseStatePage } from "../sources/usa-gov-states.ts";
import { SOURCE_NAME, type SourceKey, cacheDirFor } from "./config.ts";
import { CDC_ID, MEDICAID_ID, bare, loadCdcEventMap, loadJurisdictions, stateVaryingTasks } from "./coverage.ts";
import { type LedgerRow, compileSchema, schemaErrors } from "./dataset.ts";
import { type CacheMeta, type LogEntry, cacheKey } from "./fetcher.ts";
import { CONTROL_CHARS, type Doc, type Shell, decodeBody, load, norm, readShell } from "./html.ts";
import { loadMapping } from "./mapping.ts";
import type { AgencyRecord } from "./parse-agency.ts";
import type { TaskRecord } from "./parse-task.ts";
import { moreThanOneSentence, NOTE_CAP, stateOfficeProseProblems, stateVersionProseProblems } from "./prose-guard.ts";

export interface StateVersion {
  id: string;
  record_type: "state_version";
  task_id: string;
  jurisdiction: string;
  jurisdiction_name: string;
  source_id: string;
  office_name: string | null;
  office_url: string | null;
  links: { label: string; url: string }[];
  phones: { label: string | null; number: string; as_stated: string | null }[];
  address_lines: string[] | null;
  fee: { label: string; text: string } | null;
  hours: string | null;
  notes: string[];
  source_url: string;
  source_name: string;
  source_last_updated: string | null;
  last_checked: string;
}

/** One cached response. */
export interface PageRead {
  url: string;
  status: number | null;
  outcome: string;
  fetched_at: string;
  bytes: number | null;
  sha256: string | null;
  content_type: string | null;
  body: Buffer | null;
}
/** Returns the cached response for a URL of a source, or null when this run has none. */
export type Reader = (source: SourceKey, url: string) => PageRead | null;

/**
 * One row per unit a state-layer source offers: a state page of the CDC index, a state block of the Medicaid
 * page, an entry of a USA.gov directory page, or a field of a /states/ page that the contract cannot hold.
 */
export interface StateLedgerRow {
  source_id: string;
  url: string;
  /** The entry, block, or field inside the page. Null when the row is a whole page. */
  unit: string | null;
  bucket: "parsed" | "skipped" | "failed";
  /** Why the unit gave no record. Null only for parsed. */
  reason: string | null;
  status: number | null;
  fetched_at: string | null;
  bytes: number | null;
  sha256: string | null;
  jurisdiction: string | null;
  /** State-layer records this unit produced. */
  records: number;
}

/** How the state layer changes a USA.gov crawl-ledger row. */
export interface UsaRowPatch {
  url: string;
  bucket: "parsed" | "fetched" | "failed";
  reason: string | null;
  record_type: "agency" | "state_version" | null;
  records: number;
}

export interface SourceSummary {
  id: string;
  source_name: string;
  home_url: string;
  denominator: { basis: "directory_index_links" | "page_state_blocks"; count: number; evidence: string };
  last_checked: string;
}

export interface StateBuild {
  offices: AgencyRecord[];
  versions: StateVersion[];
  usaRows: UsaRowPatch[];
  ledger: StateLedgerRow[];
  sources: SourceSummary[];
  /** Counts for the build output. Never a quality claim. */
  census: Record<string, number>;
  /** Anything here stops the build: a page shape the parsers have no rule for, or a missing page. */
  problems: string[];
}

const hasControl = (v: unknown): boolean =>
  typeof v === "string" ? CONTROL_CHARS.test(v) : Array.isArray(v) ? v.some(hasControl) : v !== null && typeof v === "object" ? Object.values(v).some(hasControl) : false;

/** A state version that states no fact is not a record: a gap is never written as an empty shell. */
export const holdsAFact = (v: StateVersion): boolean =>
  Boolean(v.office_name || v.office_url || v.links.length || v.phones.length || v.address_lines || v.fee || v.hours || v.notes.length);

/** A note is kept only when it passes the prose guard. */
const goodNote = (n: string): boolean => n.length > 0 && n.length <= NOTE_CAP && !moreThanOneSentence(n) && !/[\r\n]/.test(n);

export function buildStateLayer(tasks: TaskRecord[], federalLedger: LedgerRow[], read: Reader): StateBuild {
  const jurisdictions = loadJurisdictions();
  const nameOf = new Map(jurisdictions.map((j) => [j.code, j.name]));
  const codeOf = new Map(jurisdictions.map((j) => [j.name, j.code]));
  const order = new Map(jurisdictions.map((j, i) => [j.code, i]));
  const cdcMap = loadCdcEventMap();
  const mapping = loadMapping();
  const sourceName = (id: string): string => {
    const s = mapping.sources.find((m) => m.id === id);
    if (!s) throw new Error(`source ${id} is not in contract/mapping.json sources`);
    return s.source_name;
  };
  const validVersion = compileSchema("state_version.schema.json");
  const validAgency = compileSchema("agency.schema.json");
  const taskIds = new Set(tasks.map((t) => t.id));

  const out: StateBuild = { offices: [], versions: [], usaRows: [], ledger: [], sources: [], census: {}, problems: [] };
  const count = (key: string, n = 1) => (out.census[key] = (out.census[key] ?? 0) + n);

  const open = (source: SourceKey, url: string, wantSha: string | null): { $: Doc; page: PageRead } | string => {
    const page = read(source, url);
    if (!page) return "not in the cache for this run";
    if (page.status !== 200 || page.outcome === "redirect" || !page.body || !page.body.length) return `HTTP ${page.status ?? "no response"} (${page.outcome})`;
    if (wantSha && page.sha256 !== wantSha) return "the cached body is not the body the crawl ledger recorded";
    try {
      return { $: load(decodeBody(page.body, page.content_type).text), page };
    } catch (e) {
      return `decode: ${(e as Error).message} (disposition 8)`;
    }
  };
  const base = (p: PageRead) => ({ status: p.status, fetched_at: p.fetched_at, bytes: p.bytes, sha256: p.sha256 });

  /** Validate, guard, and keep one state version. Returns whether it was kept. */
  const keep = (v: StateVersion): boolean => {
    if (!holdsAFact(v)) {
      count("state versions not written: the source states no fact for the task and place");
      return false;
    }
    const prose = stateVersionProseProblems(v);
    if (hasControl(v) || prose.length || !validVersion(v)) {
      count("state versions not written: the record does not fit the contract");
      out.problems.push(`state_version ${v.id}: ${hasControl(v) ? "control characters" : prose.length ? prose.join("; ") : schemaErrors(validVersion)}`);
      return false;
    }
    out.versions.push(v);
    return true;
  };

  // ------------------------------------------------------------ USA.gov state directory pages
  interface Directory {
    url: string;
    slug: string;
    page: PageRead;
    shell: Shell;
    entries: (DirectoryEntry & { jurisdiction: string | null; reason: string | null })[];
  }
  const directories = new Map<string, Directory>();
  for (const row of federalLedger) {
    if (row.page_type !== "State Office Page" || row.status !== 200 || (row.bucket !== "fetched" && row.bucket !== "parsed")) continue;
    const got = open("usa-gov", row.url, row.sha256);
    if (typeof got === "string") {
      out.problems.push(`${row.url}: ${got}`);
      continue;
    }
    if (!isDirectoryPage(got.$)) {
      out.usaRows.push({ url: row.url, bucket: "failed", reason: "wrong shape on HTTP 200: a State Office Page with no state list (disposition 4)", record_type: null, records: 0 });
      continue;
    }
    const seen = new Set<string>();
    const entries = parseDirectory(got.$, row.url).map((e) => {
      const name = nameOf.get(e.code);
      let reason: string | null = null;
      if (!name) reason = "no state-layer record: the entry's code is not in contract/jurisdictions.json";
      else if (e.text !== `${name} (${e.code})`) reason = `no state-layer record: the entry prints "${e.text}", and the contract names ${e.code} "${name}" (disposition 6)`;
      else if (!e.url) reason = "no state-layer record: the entry has no usable link";
      else if (seen.has(e.code)) reason = "no state-layer record: the page lists this code twice; the first entry is kept";
      if (!reason) seen.add(e.code);
      return { ...e, jurisdiction: reason ? null : e.code, reason };
    });
    directories.set(bare(row.url), { url: row.url, slug: directorySlug(row.url), page: got.page, shell: readShell(got.$), entries });
  }

  // ------------------------------------------------------------ USA.gov /states/ pages: state offices
  const stateIndex = directories.get("https://www.usa.gov/state-governments");
  const pageJurisdiction = new Map<string, string>();
  if (!stateIndex) out.problems.push("https://www.usa.gov/state-governments is not a parsed directory page; the /states/ pages cannot be assigned a jurisdiction (disposition 6)");
  else for (const e of stateIndex.entries) if (e.jurisdiction && e.url) pageJurisdiction.set(bare(e.url), e.jurisdiction);

  for (const row of federalLedger) {
    if (row.url_class !== "state" || row.status !== 200 || (row.bucket !== "fetched" && row.bucket !== "parsed")) continue;
    const got = open("usa-gov", row.url, row.sha256);
    if (typeof got === "string") {
      out.problems.push(`${row.url}: ${got}`);
      continue;
    }
    const shell = readShell(got.$);
    const code = pageJurisdiction.get(bare(row.url));
    if (!code) {
      out.usaRows.push({ url: row.url, bucket: "fetched", reason: `no state-layer record: the state-governments directory gives this page no jurisdiction from contract/jurisdictions.json (page title "${shell.title ?? ""}")`, record_type: null, records: 0 });
      continue;
    }
    if (!isStatePage(got.$, row.url)) {
      out.usaRows.push({ url: row.url, bucket: "failed", reason: "wrong shape on HTTP 200: a /states/ page with no state directory table (disposition 4)", record_type: null, records: 0 });
      continue;
    }
    if (shell.title !== nameOf.get(code)) {
      out.usaRows.push({ url: row.url, bucket: "failed", reason: `the page title "${shell.title ?? ""}" is not the contract's name for ${code} (disposition 6)`, record_type: null, records: 0 });
      continue;
    }
    const parsed = parseStatePage(got.$, shell, row.url, got.page.fetched_at, SOURCE_NAME, code);
    for (const p of parsed.problems) out.problems.push(`${row.url}: ${p}`);
    for (const [field, n] of Object.entries(parsed.fields)) count(`/states/ field elements: ${field}`, n);
    let kept = 0;
    for (const o of parsed.offices) {
      const prose = stateOfficeProseProblems(o);
      if (hasControl(o) || prose.length || !validAgency(o)) {
        out.problems.push(`agency ${o.id}: ${hasControl(o) ? "control characters" : prose.length ? prose.join("; ") : schemaErrors(validAgency)}`);
        continue;
      }
      out.offices.push(o);
      kept += 1;
    }
    for (const u of parsed.unheld) {
      count(`/states/ text the contract cannot hold: ${u.field}`);
      out.ledger.push({
        source_id: "usa-gov",
        url: row.url,
        unit: `governor address, field ${u.field}`,
        bucket: "skipped",
        reason: "state-layer: the contract's address has no field for a third street line; the governor record holds the other lines, and this line is not stored",
        ...base(got.page),
        jurisdiction: code,
        records: 0,
      });
    }
    out.usaRows.push(kept ? { url: row.url, bucket: "parsed", reason: null, record_type: "agency", records: kept } : { url: row.url, bucket: "fetched", reason: "no state-layer record: the page lists no office", record_type: null, records: 0 });
  }

  // ------------------------------------------------------------ roster source: Medicaid.gov state contacts
  interface Unit {
    jurisdiction: string;
    make: (taskId: string) => StateVersion;
    row: StateLedgerRow;
  }
  const medicaidUnits: Unit[] = [];
  {
    const got = open("medicaid-state-contacts", MEDICAID_URL, null);
    if (typeof got === "string") out.problems.push(`${MEDICAID_URL}: ${got}. Run \`npm run crawl:medicaid\`.`);
    else {
      const canonical = got.$('link[rel="canonical"]').first().attr("href")?.trim();
      const blocks = parseMedicaid(got.$, MEDICAID_URL);
      if (canonical && bare(canonical) !== bare(MEDICAID_URL)) out.problems.push(`${MEDICAID_URL}: wrong content on HTTP 200: the page's canonical URL is ${canonical} (disposition 4)`);
      else if (!blocks.length) out.problems.push(`${MEDICAID_URL}: wrong shape on HTTP 200: no state block (disposition 4)`);
      else {
        const seen = new Set<string>();
        for (const b of blocks) {
          const code = codeOf.get(b.name);
          let reason: string | null = null;
          if (!code) reason = "no state-layer record: the block's heading is not a name in contract/jurisdictions.json";
          else if (nameOf.has(b.code) && b.code !== code) reason = `the block's id is ${b.code} and its heading is the contract's name for ${code} (disposition 6)`;
          else if (seen.has(code)) reason = "the page holds a second block for this jurisdiction; the first is kept";
          const row: StateLedgerRow = { source_id: MEDICAID_ID, url: MEDICAID_URL, unit: b.name || b.code, bucket: reason ? (code ? "failed" : "skipped") : "parsed", reason, ...base(got.page), jurisdiction: reason ? null : code!, records: 0 };
          out.ledger.push(row);
          if (reason || !code) continue;
          seen.add(code);
          const notes = b.notes.filter(goodNote).slice(0, 5);
          count("medicaid list lines not stored: not one short factual statement, or past the five-note limit", b.notes.length - notes.length);
          medicaidUnits.push({
            jurisdiction: code,
            row,
            make: (taskId) => ({
              id: `${taskId}.${code}.${MEDICAID_ID}`,
              record_type: "state_version",
              task_id: taskId,
              jurisdiction: code,
              jurisdiction_name: nameOf.get(code)!,
              source_id: MEDICAID_ID,
              office_name: b.office_name,
              office_url: b.office_url,
              links: b.links,
              phones: b.phones.map((p) => ({ label: p.label && p.label.length <= 120 ? p.label : null, number: p.number, as_stated: p.as_stated && p.as_stated.length <= 200 ? p.as_stated : null })),
              address_lines: null,
              fee: null,
              hours: null,
              notes,
              source_url: MEDICAID_URL,
              source_name: sourceName(MEDICAID_ID),
              source_last_updated: null,
              last_checked: got.page.fetched_at,
            }),
          });
        }
        out.sources.push({
          id: MEDICAID_ID,
          source_name: sourceName(MEDICAID_ID),
          home_url: mapping.sources.find((m) => m.id === MEDICAID_ID)!.home_url,
          denominator: {
            basis: "page_state_blocks",
            count: blocks.length,
            evidence: `${MEDICAID_URL} fetched ${got.page.fetched_at}: ${blocks.length} state blocks (h3 headings in the page's table), ${got.page.bytes} bytes, sha256 ${got.page.sha256}.`,
          },
          last_checked: got.page.fetched_at,
        });
      }
    }
  }

  // ------------------------------------------------------------ roster source: CDC Where to Write for Vital Records
  interface CdcUnit {
    jurisdiction: string;
    row: StateLedgerRow;
    /** Task ID to the record for that task's event section. */
    byTask: Map<string, StateVersion>;
  }
  const cdcUnits: CdcUnit[] = [];
  {
    /** "New York (except New York City)" names New York; "Virgin Islands" names "U.S. Virgin Islands". Anything else must match exactly. */
    const resolve = (text: string): string | null => {
      const plain = norm(text.replace(/\s*\([^)]*\)\s*$/, ""));
      return codeOf.get(plain) ?? codeOf.get(`U.S. ${plain}`) ?? null;
    };
    const got = open("cdc-w2w", CDC_INDEX_URL, null);
    if (typeof got === "string") out.problems.push(`${CDC_INDEX_URL}: ${got}. Run \`npm run crawl:cdc\`.`);
    else {
      const links = parseCdcIndex(got.$, CDC_INDEX_URL);
      if (!links.length) out.problems.push(`${CDC_INDEX_URL}: wrong shape on HTTP 200: no state link under a letter heading (disposition 4)`);
      let last = got.page.fetched_at;
      const seen = new Set<string>();
      for (const link of links) {
        const code = resolve(link.text);
        const page = read("cdc-w2w", link.url);
        if (!page) {
          out.problems.push(`${link.url}: not in the cache for this run. Finish the crawl with \`npm run crawl:cdc -- --resume\`.`);
          continue;
        }
        if (page.fetched_at > last) last = page.fetched_at;
        const row: StateLedgerRow = { source_id: CDC_ID, url: link.url, unit: null, bucket: "parsed", reason: null, ...base(page), jurisdiction: code, records: 0 };
        out.ledger.push(row);
        const set = (bucket: "skipped" | "failed", reason: string) => Object.assign(row, { bucket, reason, jurisdiction: bucket === "failed" ? null : row.jurisdiction });
        if (!code) {
          set("skipped", `no state-layer record: the index names this page "${link.text}", which is not a name in contract/jurisdictions.json`);
          continue;
        }
        if (seen.has(code)) {
          set("failed", "the index holds a second page for this jurisdiction; the first is kept");
          continue;
        }
        const opened = open("cdc-w2w", link.url, null);
        if (typeof opened === "string") {
          set("failed", opened);
          continue;
        }
        const canonical = opened.$('link[rel="canonical"]').first().attr("href")?.trim();
        if (canonical && bare(canonical) !== bare(link.url)) {
          set("failed", `wrong content on HTTP 200: the page's canonical URL is ${canonical} (disposition 4)`);
          continue;
        }
        const parsed = parseCdcState(opened.$, link.url);
        if (!parsed.title || resolve(parsed.title) !== code) {
          set("failed", `the page title "${parsed.title ?? ""}" does not name the jurisdiction of its index link "${link.text}" (disposition 6)`);
          continue;
        }
        seen.add(code);
        const byTask = new Map<string, StateVersion>();
        for (const section of parsed.sections) {
          const taskId = cdcMap[section.heading];
          if (!taskId) {
            count(`cdc sections with a heading contract/mapping.json does not map: ${section.heading}`);
            continue;
          }
          if (!taskIds.has(taskId) || byTask.has(taskId)) continue;
          const ev: CdcEvent | undefined = section.events[0];
          if (!ev) continue;
          if (section.events.length > 1) count("cdc sections with more than one event (the first is stored)");
          // An address is a block of two or more lines. A single line such as "See remarks" is not an address.
          let address = ev.address && ev.address.length >= 2 ? ev.address : null;
          if (ev.address && !address) count("cdc address lines not stored: a single line, not an address block");
          if (address && (address.length > 6 || address.some((l) => l.length > 120))) {
            count("cdc address blocks not stored: past the contract's six lines of 120 characters");
            address = null;
          }
          let fee = ev.cost;
          if (fee && (fee.text.length > 80 || fee.label.length > 80)) {
            count("cdc cost lines not stored: longer than the contract's 80 characters");
            fee = null;
          }
          const links12 = ev.links.filter((l) => l.label.length <= 120).slice(0, 12);
          count("cdc links not stored: label past 120 characters, or past the twelve-link limit", ev.links.length - links12.length);
          const title = /\(/.test(link.text) && goodNote(link.text) ? [link.text] : [];
          byTask.set(taskId, {
            id: `${taskId}.${code}.${CDC_ID}`,
            record_type: "state_version",
            task_id: taskId,
            jurisdiction: code,
            jurisdiction_name: nameOf.get(code)!,
            source_id: CDC_ID,
            // The first address line names the office, unless it is a street or box line.
            office_name: address && !/\d/.test(address[0]!) ? address[0]! : null,
            office_url: null,
            links: links12,
            phones: ev.phones.slice(0, 12).map((number) => ({ label: null, number, as_stated: null })),
            address_lines: address,
            fee,
            hours: null,
            // The index's own name for the page, when it limits the page's scope: "New York (except New York City)".
            notes: title,
            source_url: link.url,
            source_name: sourceName(CDC_ID),
            source_last_updated: parsed.last_updated,
            last_checked: opened.page.fetched_at,
          });
        }
        cdcUnits.push({ jurisdiction: code, row, byTask });
      }
      out.sources.push({
        id: CDC_ID,
        source_name: sourceName(CDC_ID),
        home_url: mapping.sources.find((m) => m.id === CDC_ID)!.home_url,
        denominator: {
          basis: "directory_index_links",
          count: links.length,
          evidence: `${CDC_INDEX_URL} fetched ${got.page.fetched_at}: ${links.length} state and territory links under the page's letter headings, ${got.page.bytes} bytes, sha256 ${got.page.sha256}.`,
        },
        last_checked: last,
      });
    }
  }

  // ------------------------------------------------------------ state versions, task by task
  const byOrder = <T extends { jurisdiction: string }>(list: T[]): T[] => [...list].sort((a, b) => order.get(a.jurisdiction)! - order.get(b.jurisdiction)!);
  const dirBySlug = new Map([...directories.values()].map((d) => [d.slug, d]));
  const dirRecords = new Map<string, number>();
  const entryRecords = new Map<string, number>();
  const stateTasks = stateVaryingTasks(tasks, new Set(directories.keys()), new Set(Object.values(cdcMap)));
  for (const t of stateTasks) {
    for (const source of t.sources) {
      if (source === MEDICAID_ID) {
        for (const u of byOrder(medicaidUnits)) if (keep(u.make(t.task_id))) u.row.records += 1;
      } else if (source === CDC_ID) {
        for (const u of byOrder(cdcUnits)) {
          const v = u.byTask.get(t.task_id);
          if (v && keep(v)) u.row.records += 1;
        }
      } else {
        const d = dirBySlug.get(source)!;
        const usable = d.entries.filter((e): e is typeof e & { jurisdiction: string; url: string } => Boolean(e.jurisdiction && e.url));
        for (const e of byOrder(usable)) {
          const v: StateVersion = {
            id: `${t.task_id}.${e.jurisdiction}.${d.slug}`,
            record_type: "state_version",
            task_id: t.task_id,
            jurisdiction: e.jurisdiction,
            jurisdiction_name: nameOf.get(e.jurisdiction)!,
            source_id: d.slug,
            office_name: null,
            office_url: e.url,
            links: [],
            phones: [],
            address_lines: null,
            fee: null,
            hours: null,
            notes: [],
            source_url: d.url,
            source_name: SOURCE_NAME,
            source_last_updated: d.shell.last_updated,
            last_checked: d.page.fetched_at,
          };
          if (keep(v)) {
            dirRecords.set(d.url, (dirRecords.get(d.url) ?? 0) + 1);
            entryRecords.set(`${d.url} ${e.code}`, (entryRecords.get(`${d.url} ${e.code}`) ?? 0) + 1);
          }
        }
      }
    }
  }
  // A roster page or block that was read and gave no record is not "parsed".
  for (const row of out.ledger) {
    if (row.bucket === "parsed" && row.records === 0 && row.source_id !== "usa-gov") Object.assign(row, { bucket: "skipped", reason: "no state-layer record: the page states no fact that a record can hold for a task on the list" });
  }
  for (const d of directories.values()) {
    const n = dirRecords.get(d.url) ?? 0;
    out.usaRows.push(n ? { url: d.url, bucket: "parsed", reason: null, record_type: "state_version", records: n } : { url: d.url, bucket: "fetched", reason: "no state-layer record: no task page links to this directory", record_type: null, records: 0 });
    if (!n) continue;
    for (const e of d.entries) {
      const made = entryRecords.get(`${d.url} ${e.code}`) ?? 0;
      out.ledger.push({
        source_id: d.slug,
        url: d.url,
        unit: e.text || e.code,
        bucket: e.reason ? "skipped" : "parsed",
        reason: e.reason,
        ...base(d.page),
        jurisdiction: e.jurisdiction,
        records: e.reason ? 0 : made,
      });
    }
  }
  // Tasks first, then source, then the contract's jurisdiction order: the order keep() saw them in.
  count("state office records", out.offices.length);
  count("state versions", out.versions.length);
  return out;
}

/** The reader for a real build: each source's own cache, limited to that source's current run. */
export function cacheReader(): { read: Reader; runIds: Partial<Record<SourceKey, string>> } {
  const runIds: Partial<Record<SourceKey, string>> = {};
  const runOf = (source: SourceKey): string | null => {
    if (runIds[source]) return runIds[source]!;
    const file = join(cacheDirFor(source), "run.json");
    if (!existsSync(file)) return null;
    return (runIds[source] = (JSON.parse(readFileSync(file, "utf8")) as { run_id: string }).run_id);
  };
  const read: Reader = (source, url) => {
    const run = runOf(source);
    const stem = join(cacheDirFor(source), "raw", cacheKey(url));
    if (!run || !existsSync(`${stem}.json`)) return null;
    const meta = JSON.parse(readFileSync(`${stem}.json`, "utf8")) as CacheMeta;
    if (meta.run_id !== run) return null;
    const body = (meta.outcome === "ok" || meta.outcome === "not_modified") && existsSync(`${stem}.bin`) ? readFileSync(`${stem}.bin`) : null;
    return { url, status: meta.status, outcome: meta.outcome, fetched_at: meta.fetched_at, bytes: meta.bytes, sha256: meta.sha256, content_type: meta.content_type, body };
  };
  return { read, runIds };
}

/** The crawl log of one source's current run. */
export function sourceLog(source: SourceKey, runId: string): LogEntry[] {
  const file = join(cacheDirFor(source), "crawl_log.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as LogEntry)
    .filter((e) => e.run_id === runId);
}

/** Apply the state layer's patches to the federal crawl ledger. Rows the state layer does not touch are unchanged. */
export function patchLedger(ledger: LedgerRow[], patches: UsaRowPatch[]): (LedgerRow & { records?: number })[] {
  const by = new Map(patches.map((p) => [p.url, p]));
  return ledger.map((r) => {
    const p = by.get(r.url);
    if (!p) return r;
    return { ...r, bucket: p.bucket, reason: p.reason, record_type: p.record_type as LedgerRow["record_type"], record_id: null, records: p.records };
  });
}

/** The manifest's pages block for a roster source, from its state-ledger rows. */
export function rosterPages(rows: Pick<StateLedgerRow, "source_id" | "bucket" | "reason">[], id: string): { parsed: number; skipped: { reason: string; count: number }[]; failed: number } {
  const mine = rows.filter((r) => r.source_id === id);
  const groups = new Map<string, number>();
  for (const r of mine) if (r.bucket === "skipped") groups.set(r.reason ?? "", (groups.get(r.reason ?? "") ?? 0) + 1);
  const skipped = [...groups.entries()].map(([reason, count]) => ({ reason: reason.slice(0, 120), count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
  return { parsed: mine.filter((r) => r.bucket === "parsed").length, skipped, failed: mine.filter((r) => r.bucket === "failed").length };
}
