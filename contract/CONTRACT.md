# MyGov Helper contract

MyGov Helper is an unofficial guide to US government services. It is not affiliated with or endorsed by any government agency. Confirm every detail with the official source linked in each answer.

This directory is the contract between the ingestion job (`data/`) and the MCP server (`server/`). It is frozen as commitment **C-1.1**, which supersedes C-1. Contract version: `1.0.0`. The lock carries the 1.0.1 correction in the [change log](#change-log).

## What the contract holds

| File | What it fixes |
|---|---|
| `schemas/task.schema.json` | The task record |
| `schemas/life_event.schema.json` | The life-event record |
| `schemas/agency.schema.json` | The agency record, which also covers state offices |
| `schemas/state_version.schema.json` | The state-version record |
| `schemas/manifest.schema.json` | The dataset manifest |
| `schemas/tools.schema.json` | The shape of `tools.json` |
| `tools.json` | The three tools: name, title, description, annotations, input schema, output schema, errors, size limits |
| `mapping.json` | The frozen mapping rules: heading patterns, state-routing rules, source IDs |
| `jurisdictions.json` | The 58 accepted states and territories |
| `fixtures/` | A fixture dataset, its manifest, tool examples, and provenance |
| `scripts/validate.mjs`, `scripts/lock.mjs` | The validator and the lock script |
| `CONTRACT.lock.json` | The SHA-256 of every other file in this directory |

All schemas use JSON Schema draft 2020-12. Every schema is self-contained: no schema refers to another file.

## Check the contract

1. From `data/`, run `npm ci`.
2. Run `npm run validate:contract`.

The command exits 0 only when all of the following hold:

- `CONTRACT.lock.json` matches every file under `contract/`.
- Every fixture record validates against its schema.
- IDs, cross-record references, and named-field values agree with `mapping.json` and `jurisdictions.json`.
- The fixture manifest's counts, hashes, and reconciliation arithmetic match the files.
- `tools.json` holds exactly the three tools, and every output schema requires `source_url`, `last_checked`, and `disclaimer`.
- Every tool example validates against its tool's schemas and fits the tool's size limit.
- No string in a state version, and no free-text field of a state office, can hold prose.

## Dataset format

The dataset is four JSON Lines files and one manifest (CONFIG D5):

| File | Record type |
|---|---|
| `tasks.jsonl` | `task` |
| `life_events.jsonl` | `life_event` |
| `agencies.jsonl` | `agency` |
| `state_versions.jsonl` | `state_version` |
| `manifest.json` | See `schemas/manifest.schema.json` |

Each line is one UTF-8 JSON object. Every record of every type carries `id`, `record_type`, `source_url`, `source_name`, `source_last_updated`, and `last_checked`. A record without `source_url` and `last_checked` fails validation and does not ship (disposition 23).

### IDs

| Record | ID | Example |
|---|---|---|
| Task | The USA.gov URL path without the leading slash | `birth-certificate` |
| Life event | The USA.gov URL path without the leading slash | `early-childhood` |
| Federal agency | The slug after `/agencies/` | `social-security-administration` |
| State office | `states/{state slug}/{office type}`: the `/states/` page path plus the page's own field name | `states/california/motor-vehicle-office` |
| State version | `{task_id}.{jurisdiction}.{source_id}` | `real-id.CA.state-motor-vehicle-services` |

### Dates

- `last_checked` is the UTC time of the fetch, as `YYYY-MM-DDTHH:MM:SSZ`.
- `source_last_updated` is the source page's own date as `YYYY-MM-DD`, or `null` when the page states none. USA.gov states it only on Standard pages. For CDC pages it is the `cdc:last_updated` meta value.

## CONFIG data model to schema fields

| CONFIG record | CONFIG field | Schema field | How it is filled |
|---|---|---|---|
| Task | who qualifies | `task.who_qualifies` | Indexes of the page's own sections whose heading matches the `who_qualifies` patterns in `mapping.json`. `null` when none matches |
| Task | steps in order | `task.steps` | Same, with the `steps` patterns. Indexes are in page order. An item is `numbered` only where the source uses an ordered list |
| Task | documents needed | `task.documents_needed` | Same, with the `documents_needed` patterns |
| Task | cost | `task.cost` | Same, with the `cost` patterns |
| Task | time | `task.time` | Same, with the `time` patterns |
| Task | where to do it | `task.where_to_do_it` | Same, with the `where_to_do_it` patterns. The page's state-level links are also in `task.state_routing` |
| Task | responsible agency | `task.responsible_agency` | Agency records whose website host the page links to. `null` when there is none |
| Task | source link | `task.source_url` | The page URL |
| Task | last checked | `task.last_checked` | The fetch time |
| Life event | ordered bundle of tasks | `life_event.members[]` and `life_event.task_ids[]` | Every card on the life-event page in page order, and the task IDs in that order |
| Agency or office | what it handles | `agency.description`, `agency.popular_services[]` | The page's intro paragraph and its "Popular services" links. `description` is `null` for a state office |
| Agency or office | phone | `agency.phones[]` | Each number as stated, under the page's own label |
| Agency or office | website | `agency.website`, `agency.contact_url`, `agency.office_locator_links[]` | The page's named link fields |
| State version | one per state for each task that differs by state | `state_version` records | One record per task, per state or territory, per source. See "State version: one record per source" |
| Every record | `source_url` and `last_checked` | `source_url`, `last_checked` | Required on every record type |

Every CONFIG field maps to a schema field. Fields the contract adds: `title`, `summary`, `topics[]`, `sections[]`, `related[]`, `varies_by_state`, `varies_by_state_basis[]`, `state_routing[]`, `page_type`, `source_name`, and `source_last_updated` on tasks; `members[]` and `search_terms[]` on life events; `kind`, `acronym`, `jurisdiction`, `office_type`, `address`, and `other_fields[]` on agencies.

### Why the named task fields are section references

USA.gov task pages state eligibility, steps, and documents as prose and lists under their own headings (recon U6). The pipeline is deterministic (CONFIG D6) and adds no content (disposition 24). So a named field does not hold rewritten text. It points at the sections of the page that carry that content:

```json
"who_qualifies": { "section_indexes": [0] }
```

`sections[]` keeps the whole page in document order. A section that no field points at stays in `sections[]` and is never dropped (disposition 5). A `null` field means no heading matched. It never means "none," "free," or "not required" (disposition 9).

### Section shape

Each section has `heading`, `level`, `container`, `items[]`, and `links[]`.

- `items[].kind` is `paragraph`, `bullet`, `numbered`, `table_header`, `table_row`, or `notice`. A `notice` is the text of an alert box. Table cells are joined with ` | `.
- `container` is `accordion` for a section the source shows inside an accordion panel. Accordion content is parsed, not skipped.
- `links[]` holds every link in the section in page order, with absolute URLs.
- Related-content cards go to `task.related[]`. They are links to other pages, not sections of the task.

### State variation

`varies_by_state` is `true` when a section link matches a state-routing rule (`state_link`) or a section item matches a state text pattern (`state_text`). The rules are in `mapping.json`. `false` means neither was detected. `false` never means the task is the same in every state, and no tool says so.

### State version: one record per source

CONFIG says "one per state for each task that differs by state." The contract stores one record per task, per jurisdiction, per source, because a task can have more than one official state-level source (for example, a USA.gov state directory and a CDC page). Disposition 10 requires that two sources are both recorded with their links and never merged. One record per source gives every state fact exactly one `source_url`. `get_task` returns all records for the task and state in `state.versions[]`.

A state version holds facts and links only (disposition 22): `office_name`, `office_url`, `links[]`, `phones[]`, `address_lines`, `fee`, `hours`, and `notes[]`. Every string is capped at 200 characters or fewer, `notes[]` holds at most five statements of 160 characters, and the schema rejects unknown properties. The validator checks these caps on the schema itself. A source paragraph, such as the "Remarks" text on a CDC page, is never stored. Only the facts in it are: a phone number and a link.

### Agencies and offices

One schema covers both kinds:

- `federal_agency`: one record per `/agencies/` page.
- `state_office`: one record per office listed on a `/states/` page. `description` is always `null` and `other_fields[]` is always empty, so a state office holds names, links, phone numbers, and an address only.

Every field is optional in the source. An absent field is `null` or an empty array. A labeled block on a federal agency page that no named field covers goes to `other_fields[]`.

### Life events

`members[]` holds every card in page order (disposition 25). A member's `kind` comes from the page type of the card's target:

| Target page type | `kind` |
|---|---|
| Standard Page | `task` |
| Navigation Page | `hub`, with the hub page's own links in `children[]` |
| Any other fetched type | `other` |
| Not fetched, or the fetch failed | `unresolved` |

`task_ids[]` lists task members in page order. A hub's child tasks take the hub's place, in the hub's order. A repeated ID keeps its first position.

`search_terms[]` holds lowercase navigation terms: the title and each card title, plus curated synonyms that the ingestion lane can add. Terms route a situation to a record. They add no content (disposition 24).

## Tool contract

`tools.json` freezes the three CONFIG tools. The names, titles, and count match CONFIG exactly.

| Name | Title | Input | Output |
|---|---|---|---|
| `find_guidance` | Find government guidance | `situation`, optional `state` | The matching life event, task summaries with IDs, and the cards that are not tasks |
| `get_task` | Get task steps | `task_id`, optional `state` | One full task, and the state's records when `state` is given |
| `find_office` | Find an agency or office | `topic`, optional `state` | Up to 10 agency or office records |

- **Annotations.** Every tool carries `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `openWorldHint: false`.
- **State input.** `state` accepts a two-letter code or a full name from `jurisdictions.json`, without regard to case. Anything else returns the `invalid_state` error, which lists every accepted value as `Name (CODE)`.
- **Envelope.** Every success output includes `source_url`, `source_name`, `last_checked`, `dataset_version`, `truncated`, and exactly one `disclaimer` field. The disclaimer is the CONFIG string, verbatim. When nothing matches, `source_url` is the home page of the primary source and `last_checked` is the dataset's generation time.
- **No state record.** When `state` is given and no state version exists, `get_task` returns `status: "no_state_record"` with the message in `tools.json` under `messages.no_state_record` (disposition 9).
- **Errors.** An error is a result with `isError: true`. Its first content block is the JSON text of `error_schema`. An error carries no `structuredContent`, because structured content must conform to the output schema.
- **Size limits.** Each tool has `max_response_bytes` and an `over_limit` rule. `find_guidance` returns summaries and IDs, never full tasks. `get_task` returns one task. No tool returns the dataset (disposition 29).
- **Embedded records.** The `task`, `state_version`, and `agency` objects in tool outputs are the record schemas themselves. The validator fails if they drift.
- **No rulings.** No output field holds an eligibility result. The tools return what the source says and the link (disposition 30).

`fixtures/tool_examples.json` holds 12 examples built from the fixture dataset. They fix the shape of responses. They do not fix how the server ranks matches.

## Manifest

`manifest.json` records the dataset version, the generation time, the count per record type, and for each source:

- `denominator`: the source's own count that completeness anchors to, with its basis and evidence (disposition 4). For USA.gov the basis is `sitemap_urls`.
- `pages`: how many pages were parsed, skipped (with a reason for each group), and failed.
- `reconciled`: `true` only when parsed, skipped, and failed sum to the denominator.
- `records`: the records this source produced, per type.

`files[]` gives each file's record count, byte length, and SHA-256. `fixture_selection` is a valid denominator basis only in a fixture.

## Fixtures

The fixture dataset is hand-mapped from the saved recon samples by applying the rules in this contract. Nothing is added.

| Type | Count | Records |
|---|---|---|
| Task | 10 | `food-stamps`, `medicaid-chip-insurance`, `child-support`, `social-security-card`, `register-to-vote`, `apply-adult-passport`, `real-id`, `birth-certificate`, `name-change`, `naturalization` |
| Life event | 2 | `early-childhood`, `adulthood` |
| Agency | 5 federal, 2 state offices | SSA, IRS, USCIS, FEMA, ACF; California governor and motor vehicles |
| State version | 7 | `medicaid-chip-insurance` in AK, AS, and CA (Medicaid.gov); `real-id` in CA, DC, and GU (USA.gov); `birth-certificate` in CA (CDC) |

`fixtures/provenance.json` names, for every record, the saved sample it came from and that sample's SHA-256. Sample paths are relative to the track root, outside this repository.

Limits of the fixtures:

- A life-event card whose target page is not among the saved samples has `kind: "unresolved"`. In a full crawl every target is fetched, so `unresolved` then means the fetch failed.
- No sampled life event links to a sampled Navigation page, so no fixture member has `kind: "hub"`. The schema defines the shape.
- `responsible_agency` reflects only the five fixture agencies.
- No sample states office hours, so `hours` is `null` in every fixture.
- The `birth-certificate` state version is a seventh record that exercises `fee` and `address_lines`. It comes from the one CDC state page that was sampled.

## Recon decisions

| # | Decision | Ruling | Why |
|---|---|---|---|
| 1 | SDK line | `@modelcontextprotocol/server@^2`, `mcp-handler@^2`, `zod@^4` | The set Vercel documents. The v1 package is maintenance only |
| 2 | Framework and route | Next.js App Router, handler at `app/mcp/route.ts` | The endpoint is `/mcp` as CONFIG states, and the three static pages live in the same project |
| 3 | Node version | Node 22 in `.nvmrc` and in CI. `data/package.json` requires Node 22 or later | CONFIG D4. The Inspector command line is not named as the test driver here: this node did not run it. The server lane proves it under Node 22 first |
| 4 | Task denominator | A task is a page whose `data-pagetype` is `Standard Page` (`task.page_type`). Completeness anchors to the sitemap count in the manifest | The sitemap does not mark page type |
| 5 | Life-event members that are not tasks | Every card is kept in order with a `kind`. A hub resolves to its child links | Disposition 25 |
| 6 | Steps | `steps` points at the page's own sections in order. `numbered` only where the source uses an ordered list | 1 of 18 sampled pages uses an ordered list |
| 7 | Accordions, cards, alerts | Accordion content is sections with `container: "accordion"`. Related cards go to `related[]`. An alert is a `notice` item in the section where it appears | A parser that skips collapsed content loses whole sections |
| 8 | Agency records | Parsed from `/agencies/` pages by named field. Every field is optional | The agency API returns 404 |
| 9 | State version shape | Facts and links only, one record per source | Disposition 22 and disposition 10 |
| 10 | Attribution | Every record carries `source_name`. Its schema description states that naming a source implies no endorsement. The README and listing copy carry the same statement beside the disclaimer | CDC asks for attribution and a non-endorsement statement |
| 11 | High-risk classification | No output field holds an eligibility result. The owner answers the portal's questions at S2 | Disposition 30 |
| 12 | Listing categories | Not part of this contract. The proposal stays `Other` and `Productivity` for the owner at S2 | Owner node S2 |
| 13 | Refresh liveness | `dataset_version` and `generated_at` change on every run, so each weekly run has a commit to make | A public repository's schedule stops after 60 days without activity |
| 14 | Refused hosts | No source record for CareerOneStop, vote.gov, or USDA FNS. `mapping.json` lists the three sources of version 1 | Those hosts refused the crawler. Any other approach is an owner decision |

## What you can add later without invalidating C-1

Under disposition 11, these changes are additive and proceed with the change logged:

- A new optional property on a record or on a tool output, where the schema's `required` list does not change. Because the record schemas reject unknown properties, an additive change still edits the schema file, so `CONTRACT.lock.json` and its hash change. Log the change, raise `contract_version` to the next minor version, and re-register the lock hash through the controller.
- A new value in `mapping.json` `sources` for a source admitted under PREAUTH P1, with its `source_id`.
- New curated entries in `search_terms[]`.
- New tool examples.

These changes are not additive. They need an owner decision and an explicit invalidation of C-1:

- Renaming, removing, or retyping a field. Making an optional field required.
- Adding, renaming, or removing a tool, or changing a tool's required inputs.
- A new record type or a new life event that USA.gov does not publish.
- Any field that can hold state or local prose.
- Changing the disclaimer string, an ID rule, or a heading pattern that changes existing field values.

## Change log

### 1.0.1

A correction to values and to one description. No schema, rule, or record shape changes. The `contract_version` string stays `1.0.0` in every file: the schemas pin that value, and this correction edits no schema. "1.0.1" is the label of this entry and of commitment C-1.1. The version string is raised in the next contract revision.

- **Four fixture records now equal the frozen rules.**
  - `fixtures/tasks.jsonl`, `medicaid-chip-insurance`: `state_routing` lists every matching section link. It gains the link in section 2 and holds five entries, for sections 0, 1, 2, 4, and 6.
  - `fixtures/tasks.jsonl`, `child-support`: `state_routing` gains the links in sections 2 and 3 and holds three entries, for sections 1, 2, and 3.
  - `fixtures/agencies.jsonl`, `internal-revenue-service`: the second link in the page's Website block goes to `other_fields[]` under the label `Website`.
  - `fixtures/agencies.jsonl`, `administration-for-children-and-families`: the five further links in the page's Contact block go to `other_fields[]` under the label `Contact`.
- **One tool example follows.** In `fixtures/tool_examples.json`, the `get_task` example for `medicaid-chip-insurance` holds the corrected `state_routing`, and its `state.directory_links`, which the server builds from `state_routing`, gains the same link. No other example is built from the four records' changed fields.
- **The fixture manifest follows.** `fixtures/manifest.json` holds the new byte length and SHA-256 of `tasks.jsonl` and `agencies.jsonl`.
- **The `find_office` description states two facts.** The `address` field holds two street lines, and a `Main address` entry in `other_fields`, when present, is the complete address. The `address` and `other_fields` field descriptions are unchanged.
