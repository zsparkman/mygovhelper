// Parsers are pinned two ways: against tests/expected/ (every recon sample), and against the contract's own
// hand-mapped fixtures (commitment C-1), which were made from the same samples.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { compileSchema, schemaErrors } from "../ingest/src/dataset.ts";
import { load } from "../ingest/src/html.ts";
import { loadMapping } from "../ingest/src/mapping.ts";
import type { AgencyRecord } from "../ingest/src/parse-agency.ts";
import type { LifeEventRecord } from "../ingest/src/parse-life-event.ts";
import { type TaskRecord, mapFields, parseBody, responsibleAgencies } from "../ingest/src/parse-task.ts";
import { CONTRACT_FIXTURES, TESTS, jsonl } from "./helpers.ts";
import { parseSamples } from "./parse-samples.ts";

const all = parseSamples();
const expected = {
  tasks: jsonl<TaskRecord>(join(TESTS, "expected", "tasks.jsonl")),
  agencies: jsonl<AgencyRecord>(join(TESTS, "expected", "agencies.jsonl")),
  life_events: jsonl<LifeEventRecord>(join(TESTS, "expected", "life_events.jsonl")),
};
const contract = {
  tasks: jsonl<TaskRecord>(join(CONTRACT_FIXTURES, "tasks.jsonl")),
  agencies: jsonl<AgencyRecord>(join(CONTRACT_FIXTURES, "agencies.jsonl")).filter((a) => a.kind === "federal_agency"),
  life_events: jsonl<LifeEventRecord>(join(CONTRACT_FIXTURES, "life_events.jsonl")),
};
// The contract fixtures were mapped with only their own 10 tasks and 5 agencies in view.
const fixtureIds = new Set(contract.tasks.map((t) => t.id));
const scoped = parseSamples((id) => fixtureIds.has(id));

test("the samples hold 18 Standard pages, 5 agency pages, and 6 life-event pages", () => {
  assert.equal(all.tasks.length, 18);
  assert.equal(all.agencies.length, 5);
  assert.equal(all.life_events.length, 6);
  const types: Record<string, number> = {};
  for (const t of Object.values(all.page_types)) types[String(t)] = (types[String(t)] ?? 0) + 1;
  assert.deepEqual(types, { "Standard Page": 18, "Navigation Page": 3, "Life Events": 6, null: 6, "State Office Page": 3 });
});

for (const want of expected.tasks) {
  test(`task ${want.id}: parsed output is pinned`, () => {
    assert.deepEqual(all.tasks.find((t) => t.id === want.id), want);
  });
}
for (const want of expected.agencies) {
  test(`agency ${want.id}: parsed output is pinned`, () => {
    assert.deepEqual(all.agencies.find((a) => a.id === want.id), want);
  });
}
for (const want of expected.life_events) {
  test(`life event ${want.id}: parsed output is pinned`, () => {
    assert.deepEqual(all.life_events.find((e) => e.id === want.id), want);
  });
}

test("every pinned record fits its contract schema", () => {
  const v = { task: compileSchema("task.schema.json"), agency: compileSchema("agency.schema.json"), life_event: compileSchema("life_event.schema.json") };
  for (const r of all.tasks) assert.ok(v.task(r), `${r.id}: ${schemaErrors(v.task)}`);
  for (const r of all.agencies) assert.ok(v.agency(r), `${r.id}: ${schemaErrors(v.agency)}`);
  for (const r of all.life_events) assert.ok(v.life_event(r), `${r.id}: ${schemaErrors(v.life_event)}`);
});

// Two contract fixture tasks list fewer state_routing entries than the frozen rule in mapping.json gives:
// the same state link appears again in later sections and the hand mapping stopped early. The parser follows the rule.
const ROUTING_DIFFERS = new Set(["medicaid-chip-insurance", "child-support"]);
for (const want of contract.tasks) {
  test(`task ${want.id}: equals the contract fixture${ROUTING_DIFFERS.has(want.id) ? " except state_routing" : ""}`, () => {
    const got = scoped.tasks.find((t) => t.id === want.id)!;
    if (!ROUTING_DIFFERS.has(want.id)) return assert.deepEqual(got, want);
    assert.deepEqual({ ...got, state_routing: [] }, { ...want, state_routing: [] });
    // Every fixture entry is present, in order; the extra entries are the same link in other sections.
    const key = (r: { text: string; url: string; section_index: number }) => `${r.section_index} ${r.url} ${r.text}`;
    const gotKeys = got.state_routing.map(key);
    for (const r of want.state_routing) assert.ok(gotKeys.includes(key(r)), key(r));
    const urls = new Set(want.state_routing.map((r) => r.url));
    for (const r of got.state_routing) assert.ok(urls.has(r.url), r.url);
    for (const r of got.state_routing) assert.ok(got.sections[r.section_index]!.links.some((l) => l.url === r.url && l.text === r.text));
  });
}
test("state_routing for the two differing tasks is every matching section link", () => {
  const sections = (id: string) => scoped.tasks.find((t) => t.id === id)!.state_routing.map((r) => r.section_index);
  assert.deepEqual(sections("medicaid-chip-insurance"), [0, 1, 2, 4, 6]);
  assert.deepEqual(sections("child-support"), [1, 2, 3]);
});

// website and contact_url hold one link each. Where the page lists more, the contract fixture drops the rest;
// the parser keeps them in other_fields[] under the page's own label (disposition 5).
const EXTRA_LINKS = new Set(["internal-revenue-service", "administration-for-children-and-families"]);
for (const want of contract.agencies) {
  test(`agency ${want.id}: equals the contract fixture${EXTRA_LINKS.has(want.id) ? " except other_fields" : ""}`, () => {
    const got = scoped.agencies.find((a) => a.id === want.id)!;
    if (!EXTRA_LINKS.has(want.id)) return assert.deepEqual(got, want);
    assert.deepEqual({ ...got, other_fields: [] }, want);
    assert.equal(got.other_fields.length, 1);
    assert.equal(got.other_fields[0]!.text, null);
  });
}
test("extra links on a one-link field are kept under the page's label", () => {
  const irs = scoped.agencies.find((a) => a.id === "internal-revenue-service")!;
  assert.deepEqual(irs.other_fields, [{ label: "Website", text: null, links: [{ text: "Taxpayer Advocacy Panel", url: "https://www.improveirs.org/" }] }]);
  const acf = scoped.agencies.find((a) => a.id === "administration-for-children-and-families")!;
  assert.equal(acf.other_fields[0]!.label, "Contact");
  assert.equal(acf.other_fields[0]!.links.length, 5);
});

for (const want of contract.life_events) {
  test(`life event ${want.id}: equals the contract fixture`, () => {
    assert.deepEqual(scoped.life_events.find((e) => e.id === want.id), want);
  });
}

test("life-event members keep the page's card order, and task_ids follow it", () => {
  for (const le of all.life_events) {
    assert.deepEqual(le.members.map((m) => m.position), le.members.map((_, i) => i + 1));
    const ids = le.members.filter((m) => m.kind === "task").map((m) => m.task_id);
    assert.deepEqual(le.task_ids, [...new Set(ids)]);
    assert.equal(le.search_terms[0], le.title.toLowerCase());
    assert.equal(le.search_terms.length, new Set(le.search_terms).size);
  }
});

test("a card that points at a Navigation page becomes a hub with the hub's own links as children", async () => {
  const { buildLifeEvent } = await import("../ingest/src/parse-life-event.ts");
  const shell = { has_main: true, page_type: "Life Events", lang: "en", canonical: null, title: "Taxes", summary: null, topics: [], last_updated: null, last_updated_unparsed: null };
  const nav = [
    { title: "File", summary: "s", url: "https://www.usa.gov/file-taxes" },
    { title: "Elsewhere", summary: null, url: "https://www.usa.gov/not-fetched" },
  ];
  const le = buildLifeEvent(
    shell,
    [
      { title: "Hub", summary: null, url: "https://www.usa.gov/file-federal-taxes" },
      { title: "Direct", summary: null, url: "https://www.usa.gov/file-taxes" },
      { title: "State page", summary: null, url: "https://www.usa.gov/states/california" },
    ],
    "https://www.usa.gov/taxes-event",
    "2026-12-03T20:00:00Z",
    (u) =>
      u === "https://www.usa.gov/file-federal-taxes"
        ? { page_type: "Navigation Page", task_id: null, nav_cards: nav }
        : u === "https://www.usa.gov/file-taxes"
          ? { page_type: "Standard Page", task_id: "file-taxes", nav_cards: null }
          : u === "https://www.usa.gov/states/california"
            ? { page_type: null, task_id: null, nav_cards: null }
            : null,
    "USA.gov",
  );
  assert.deepEqual(le.members.map((m) => m.kind), ["hub", "task", "other"]);
  assert.deepEqual(le.members[0]!.children.map((c) => [c.kind, c.task_id]), [["task", "file-taxes"], ["unresolved", null]]);
  assert.deepEqual(le.task_ids, ["file-taxes"]);
  assert.equal(le.members[2]!.target_page_type, null);
  assert.ok(compileSchema("life_event.schema.json")(le));
});

test("named fields are filled only from heading matches; text that mentions a fee fills nothing", () => {
  const mapping = loadMapping();
  const $ = load('<div id="c"><h2>Overview</h2><p>The fee is $45 and you must be eligible.</p><h2>How much does it cost?</h2><p>See the agency.</p><h3>Other things</h3><p>x</p></div>');
  const { sections } = parseBody($, $("#c").get(0)!, "https://www.usa.gov/x");
  const f = mapFields(sections, mapping);
  assert.deepEqual(f.cost, { section_indexes: [1] });
  assert.equal(f.who_qualifies, null);
  assert.equal(f.documents_needed, null);
  assert.equal(sections.length, 3);
});

test("body structure: content before a heading, nested lists, ordered lists, tables, accordions, alerts", () => {
  const $ = load(
    '<div id="c"><p>Lead <a href="/a">link</a></p><h2>Steps</h2><ol><li>One<ul><li>Sub <a href="https://x.gov/y">y</a></li></ul></li><li>Two</li></ol>' +
      "<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>" +
      '<div class="usa-alert"><h2 class="usa-alert__heading">Note</h2><p>Careful.</p></div>' +
      '<div class="usa-accordion"><h3 class="usa-accordion__heading"><button>Panel</button></h3><div class="usa-accordion__content"><p>Inside</p></div></div>' +
      "<p>After</p><iframe src=\"https://x.gov\"></iframe></div>",
  );
  const { sections, uncaptured } = parseBody($, $("#c").get(0)!, "https://www.usa.gov/x");
  assert.deepEqual(sections, [
    { heading: null, level: 2, container: "body", items: [{ kind: "paragraph", text: "Lead link" }], links: [{ text: "link", url: "https://www.usa.gov/a" }] },
    {
      heading: "Steps",
      level: 2,
      container: "body",
      items: [
        { kind: "numbered", text: "One", depth: 1 },
        { kind: "bullet", text: "Sub y", depth: 2 },
        { kind: "numbered", text: "Two", depth: 1 },
        { kind: "table_header", text: "A | B" },
        { kind: "table_row", text: "1 | 2" },
        { kind: "notice", text: "Note Careful." },
      ],
      links: [{ text: "y", url: "https://x.gov/y" }],
    },
    { heading: "Panel", level: 3, container: "accordion", items: [{ kind: "paragraph", text: "Inside" }], links: [] },
    { heading: null, level: 2, container: "body", items: [{ kind: "paragraph", text: "After" }], links: [] },
  ]);
  assert.deepEqual(uncaptured, ["iframe"]);
});

test("responsible_agency lists agencies by the first appearance of their website host, ignoring www", () => {
  const sections = [{ heading: "h", level: 2, container: "body" as const, items: [], links: [{ text: "a", url: "https://uscis.gov/n-400" }, { text: "b", url: "https://www.ssa.gov/x" }, { text: "c", url: "https://www.uscis.gov/again" }] }];
  assert.deepEqual(responsibleAgencies(sections, contract.agencies), [
    { agency_id: "u-s-citizenship-and-immigration-services", name: "U.S. Citizenship and Immigration Services" },
    { agency_id: "social-security-administration", name: "Social Security Administration" },
  ]);
  assert.equal(responsibleAgencies([{ ...sections[0]!, links: [{ text: "x", url: "https://example.org/" }] }], contract.agencies), null);
});
