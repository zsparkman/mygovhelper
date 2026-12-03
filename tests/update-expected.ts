// Regenerate tests/expected/ from the parsers. Run it only after you have read the diff: the files pin parser output.
// Usage: node tests/update-expected.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { TESTS } from "./helpers.ts";
import { parseSamples } from "./parse-samples.ts";

const p = parseSamples();
const write = (name: string, records: unknown[]) => writeFileSync(join(TESTS, "expected", name), records.map((r) => JSON.stringify(r) + "\n").join(""));
write("tasks.jsonl", p.tasks);
write("agencies.jsonl", p.agencies);
write("life_events.jsonl", p.life_events);
console.log(`tasks ${p.tasks.length}, agencies ${p.agencies.length}, life events ${p.life_events.length}`);
