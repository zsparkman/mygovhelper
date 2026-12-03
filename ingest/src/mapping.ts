// Read-only view of the frozen contract files (commitment C-1). Nothing here writes under contract/.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONTRACT_DIR } from "./config.ts";

export interface Mapping {
  task_field_heading_patterns: Record<string, string[]>;
  state_routing: {
    usa_gov_directory_path_pattern: string;
    link_text_patterns: string[];
    rostered_source_urls: { id: string; url: string }[];
    item_text_patterns: string[];
  };
  sources: { id: string; source_name: string; home_url: string }[];
}

export interface ContractLock {
  commitment: string;
  contract_version: string;
  file_count: number;
  files: Record<string, string>;
}

export function loadMapping(): Mapping {
  return JSON.parse(readFileSync(join(CONTRACT_DIR, "mapping.json"), "utf8")) as Mapping;
}

export function loadLock(): ContractLock {
  return JSON.parse(readFileSync(join(CONTRACT_DIR, "CONTRACT.lock.json"), "utf8")) as ContractLock;
}

export function loadSchema(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(CONTRACT_DIR, "schemas", name), "utf8")) as Record<string, unknown>;
}

/** Every locked contract file still has its locked SHA-256. Returns the problems found. */
export function checkContractLock(): string[] {
  const lock = loadLock();
  const problems: string[] = [];
  for (const [rel, want] of Object.entries(lock.files)) {
    let got: string;
    try {
      got = createHash("sha256").update(readFileSync(join(CONTRACT_DIR, rel))).digest("hex");
    } catch {
      problems.push(`contract/${rel} is absent`);
      continue;
    }
    if (got !== want) problems.push(`contract/${rel} differs from CONTRACT.lock.json`);
  }
  return problems;
}

/** The SHA-256 of CONTRACT.lock.json itself: the hash commitment C-1 is cited by. */
export function lockFileSha256(): string {
  return createHash("sha256").update(readFileSync(join(CONTRACT_DIR, "CONTRACT.lock.json"))).digest("hex");
}
