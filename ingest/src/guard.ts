// The regression guard (CONFIG D16, disposition 31), the dataset version rule, the change summary, and the
// directory swap that publishes a refreshed dataset. Everything here is a plain function over files and
// numbers, so the tests can feed it a failing dataset and prove that nothing is published.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

/** CONFIG D16: a refresh does not publish when a record type's count falls more than this far below the last published dataset. */
export const MAX_DROP_PERCENT = 10;

export const RECORD_TYPES = ["task", "life_event", "agency", "state_version"] as const;
export type RecordType = (typeof RECORD_TYPES)[number];
export const AGENCY_KINDS = ["federal_agency", "state_office"] as const;

export interface CountsOf {
  dataset_version: string;
  counts: Record<RecordType, number>;
  agency_by_kind: Record<(typeof AGENCY_KINDS)[number], number>;
}

export interface Check {
  name: string;
  ok: boolean;
}

export interface GuardRow {
  /** A record type, or an agency kind written as `agency (kind)`. */
  what: string;
  published: number;
  candidate: number;
  /** The lowest count that still publishes. */
  floor: number;
  ok: boolean;
}

export interface GuardResult {
  publish: boolean;
  reasons: string[];
  rows: GuardRow[];
}

/** The lowest candidate count that is not more than MAX_DROP_PERCENT below `published`. Whole-number arithmetic only. */
export const floorFor = (published: number): number => Math.ceil((published * (100 - MAX_DROP_PERCENT)) / 100);

/**
 * Fail-closed. The answer is "publish" only when every check passed, a published dataset exists to compare
 * with, and no count fell past the limit. Any doubt is a reason not to publish.
 * Agency kinds are compared as well as the four record types: federal agencies and state offices share one
 * file, and a loss in one kind must not hide behind the other.
 */
export function regressionGuard(input: { checks: Check[]; published: CountsOf | null; candidate: CountsOf | null }): GuardResult {
  const reasons: string[] = [];
  const rows: GuardRow[] = [];
  if (!input.checks.length) reasons.push("no validation ran");
  for (const c of input.checks) if (!c.ok) reasons.push(`validation failed: ${c.name}`);
  if (!input.published) reasons.push("there is no published manifest to compare with");
  if (!input.candidate) reasons.push("the refreshed dataset has no readable manifest");
  if (input.published && input.candidate) {
    const pairs: [string, unknown, unknown][] = [
      ...RECORD_TYPES.map((t): [string, unknown, unknown] => [t, input.published!.counts?.[t], input.candidate!.counts?.[t]]),
      ...AGENCY_KINDS.map((k): [string, unknown, unknown] => [`agency (${k})`, input.published!.agency_by_kind?.[k], input.candidate!.agency_by_kind?.[k]]),
    ];
    for (const [what, published, candidate] of pairs) {
      if (!Number.isInteger(published) || !Number.isInteger(candidate) || (published as number) < 0 || (candidate as number) < 0) {
        reasons.push(`${what}: a count is not a whole number (published ${String(published)}, refreshed ${String(candidate)})`);
        continue;
      }
      const floor = floorFor(published as number);
      const ok = (candidate as number) >= floor;
      rows.push({ what, published: published as number, candidate: candidate as number, floor, ok });
      if (!ok) reasons.push(`${what}: ${candidate} records, down from ${published}. That is more than ${MAX_DROP_PERCENT}% below the published dataset (the floor is ${floor}).`);
    }
  }
  return { publish: reasons.length === 0, reasons, rows };
}

/** The UTC date of the run. A second dataset on one date takes the next sequence number: 2026-12-05, 2026-12-05.1, 2026-12-05.2. */
export function nextVersion(published: string | null, today: string): string {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(today)) throw new Error(`not a UTC date: ${today}`);
  const m = published ? /^([0-9]{4}-[0-9]{2}-[0-9]{2})(?:\.([0-9]+))?$/.exec(published) : null;
  if (!m || m[1] !== today) return today;
  return `${today}.${Number(m[2] ?? 0) + 1}`;
}

export function readCounts(dir: string): CountsOf | null {
  try {
    return JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as CountsOf;
  } catch {
    return null;
  }
}

const FILE_OF: Record<RecordType, string> = { task: "tasks.jsonl", life_event: "life_events.jsonl", agency: "agencies.jsonl", state_version: "state_versions.jsonl" };

export interface ChangeSummary {
  from_version: string | null;
  to_version: string | null;
  /** `last_checked` changes on every refresh, so it is left out of the comparison. */
  compared_without: string[];
  counts: Record<RecordType, { published: number; refreshed: number; added: number; removed: number; changed: number }>;
  added: Record<RecordType, string[]>;
  removed: Record<RecordType, string[]>;
  changed: Record<RecordType, string[]>;
}

function recordsById(dir: string, file: string): Map<string, string> {
  const out = new Map<string, string>();
  const path = join(dir, file);
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const r = JSON.parse(line) as { id: string; last_checked?: string };
    const { last_checked: _unused, ...rest } = r;
    out.set(r.id, JSON.stringify(rest));
  }
  return out;
}

/** Added, removed, and changed record IDs, by record type, between the published dataset and the refreshed one. */
export function changeSummary(publishedDir: string, candidateDir: string): ChangeSummary {
  const empty = <T>(v: () => T) => Object.fromEntries(RECORD_TYPES.map((t) => [t, v()])) as Record<RecordType, T>;
  const s: ChangeSummary = {
    from_version: readCounts(publishedDir)?.dataset_version ?? null,
    to_version: readCounts(candidateDir)?.dataset_version ?? null,
    compared_without: ["last_checked"],
    counts: empty(() => ({ published: 0, refreshed: 0, added: 0, removed: 0, changed: 0 })),
    added: empty(() => []),
    removed: empty(() => []),
    changed: empty(() => []),
  };
  for (const t of RECORD_TYPES) {
    const before = recordsById(publishedDir, FILE_OF[t]);
    const after = recordsById(candidateDir, FILE_OF[t]);
    for (const [id, text] of after) {
      if (!before.has(id)) s.added[t].push(id);
      else if (before.get(id) !== text) s.changed[t].push(id);
    }
    for (const id of before.keys()) if (!after.has(id)) s.removed[t].push(id);
    for (const list of [s.added[t], s.removed[t], s.changed[t]]) list.sort();
    s.counts[t] = { published: before.size, refreshed: after.size, added: s.added[t].length, removed: s.removed[t].length, changed: s.changed[t].length };
  }
  return s;
}

/**
 * Put the refreshed dataset in the published dataset's place. Two renames: the published directory moves
 * aside, then the refreshed one takes its name. The function returns an undo that puts the old one back.
 * Both directories must be on one file system.
 */
export function swapIn(candidateDir: string, publishedDir: string, asideDir: string): { undo: () => void; discardOld: () => void } {
  mkdirSync(dirname(asideDir), { recursive: true });
  rmSync(asideDir, { recursive: true, force: true });
  renameSync(publishedDir, asideDir);
  try {
    renameSync(candidateDir, publishedDir);
  } catch (e) {
    renameSync(asideDir, publishedDir);
    throw e;
  }
  return {
    undo: () => {
      renameSync(publishedDir, candidateDir);
      renameSync(asideDir, publishedDir);
    },
    discardOld: () => rmSync(asideDir, { recursive: true, force: true }),
  };
}
