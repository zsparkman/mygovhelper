// The dataset manifest. Scripts compute every count (disposition 16).
import { createHash } from "node:crypto";
import { SOURCE_HOME, SOURCE_ID, SOURCE_NAME } from "./config.ts";
import type { Build, LedgerRow } from "./dataset.ts";

export interface FileEntry {
  path: string;
  record_type: "task" | "life_event" | "agency" | "state_version";
  records: number;
  bytes: number;
  sha256: string;
}

export interface Manifest {
  manifest_version: 1;
  contract_version: "1.0.0";
  dataset_kind: "production";
  dataset_version: string;
  generated_at: string;
  counts: { task: number; life_event: number; agency: number; state_version: number };
  agency_by_kind: { federal_agency: number; state_office: number };
  sources: {
    id: string;
    source_name: string;
    home_url: string;
    denominator: { basis: "sitemap_urls" | "directory_index_links" | "page_state_blocks"; count: number; evidence: string };
    pages: { parsed: number; skipped: { reason: string; count: number }[]; failed: number };
    reconciled: boolean;
    records: { task: number; life_event: number; agency: number; state_version: number };
    last_checked: string;
  }[];
  files: FileEntry[];
}

export const toJsonl = (records: unknown[]): Buffer => Buffer.from(records.map((r) => JSON.stringify(r) + "\n").join(""), "utf8");

export function fileEntry(path: string, record_type: FileEntry["record_type"], records: number, data: Buffer): FileEntry {
  return { path, record_type, records, bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") };
}

/** The manifest's skipped[] groups: URLs that were not fetched, and URLs that were fetched and hold no record of this layer. */
export function skippedGroups(ledger: LedgerRow[]): { reason: string; count: number }[] {
  const groups = new Map<string, number>();
  for (const r of ledger) {
    if (r.bucket !== "skipped" && r.bucket !== "fetched") continue;
    const reason = r.bucket === "fetched" ? `fetched, ${r.reason}` : r.reason!;
    groups.set(reason, (groups.get(reason) ?? 0) + 1);
  }
  return [...groups.entries()]
    .map(([reason, count]) => ({ reason: reason.slice(0, 120), count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

export function buildManifest(build: Build, files: FileEntry[], generatedAt: string): Manifest {
  const count = (b: LedgerRow["bucket"]) => build.ledger.filter((r) => r.bucket === b).length;
  const skipped = skippedGroups(build.ledger);
  const parsed = count("parsed");
  const failed = count("failed");
  const denominator = build.sitemap.loc_count;
  const sum = parsed + failed + skipped.reduce((a, s) => a + s.count, 0);
  const fetchedTimes = build.ledger.map((r) => r.fetched_at).filter((t): t is string => t !== null).sort();
  const records = { task: build.tasks.length, life_event: build.life_events.length, agency: build.agencies.length, state_version: 0 };
  return {
    manifest_version: 1,
    contract_version: "1.0.0",
    dataset_kind: "production",
    // The UTC date of the build. The refresh job passes a same-day sequence number (2026-12-05.1) when the
    // published dataset already carries today's date.
    dataset_version: process.env.MGH_DATASET_VERSION || generatedAt.slice(0, 10),
    generated_at: generatedAt,
    counts: records,
    agency_by_kind: { federal_agency: build.agencies.filter((a) => a.kind === "federal_agency").length, state_office: build.agencies.filter((a) => a.kind === "state_office").length },
    sources: [
      {
        id: SOURCE_ID,
        source_name: SOURCE_NAME,
        home_url: SOURCE_HOME,
        denominator: {
          basis: "sitemap_urls",
          count: denominator,
          evidence: `${build.sitemap.url} fetched ${build.sitemap.fetched_at}: ${denominator} <loc> entries, ${build.sitemap.bytes} bytes, sha256 ${build.sitemap.sha256}. Saved as dataset/sitemap.xml.`,
        },
        pages: { parsed, skipped, failed },
        reconciled: sum === denominator,
        records,
        last_checked: fetchedTimes.length ? fetchedTimes[fetchedTimes.length - 1]! : build.sitemap.fetched_at,
      },
    ],
    files,
  };
}
