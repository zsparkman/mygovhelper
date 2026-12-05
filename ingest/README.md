# Ingestion job

MyGov Helper is an unofficial guide to US government services. It is not affiliated with or endorsed by any government agency. Confirm every detail with the official source linked in each answer.

This directory holds the job that writes the dataset. The federal layer comes from USA.gov: tasks, life events, and federal agencies. The state layer comes from USA.gov and two roster sources: state offices and state versions. Every record carries the link to its source page and the time the page was fetched.

The job is deterministic. It calls no model and no metered API. It contacts three hosts: `www.usa.gov`, `www.cdc.gov`, and `www.medicaid.gov`.

## Before you begin

- Node.js 22.18 or later. The job runs TypeScript files directly with Node's built-in type stripping.
- From `data/`, run `npm ci`.

## Run a crawl

1. Start a run:

   ```sh
   npm run crawl
   ```

   The job fetches `robots.txt`, then `sitemap.xml`, then every in-scope sitemap URL once. A full pass makes about 920 requests and takes about three hours at the required delay.

2. To try a small sample first, limit the number of pages:

   ```sh
   npm run crawl -- --limit 25
   ```

   A limited crawl takes pages from each URL class in turn (content, `/agencies/`, `/states/`, `/features/`, `/challenges/`), so a small sample covers mixed page types.

3. To run a long crawl that outlives your terminal, use the launcher:

   ```sh
   npm run crawl:detached
   ```

   The launcher starts the crawl as the leader of its own process group, prints the process group ID, and writes the same details to `ingest/.cache/crawl.pid`. On macOS it keeps the machine awake while the crawl runs. Output goes to `ingest/.cache/crawl.out`.

4. To watch progress, read `ingest/.cache/progress.json`. The crawl rewrites it after every page. `state` is one of `running`, `done`, `limit_reached`, `stopped_refusal`, `stopped_cap`, `robots_unavailable`, or `error`.

5. To stop a detached crawl, send a signal to the process group that `crawl.pid` names:

   ```sh
   kill -TERM -<pgid>
   ```

## Resume a crawl

To continue a run that stopped or reached its limit:

```sh
npm run crawl -- --resume
```

or, detached:

```sh
npm run crawl:detached -- --resume
```

A resumed crawl reads `robots.txt` again, reuses the run's cached sitemap, and requests only URLs that have no result yet. A URL that already has a result in the run is never requested again, including a URL that failed.

`npm run crawl` without `--resume` starts a new run. A new run requests every URL again and sends conditional requests (`If-None-Match`, `If-Modified-Since`) for pages an earlier run cached, so an unchanged page costs the host a `304` and no body.

## Build the dataset

When the crawl state is `done`, build `dataset/` from the cache:

```sh
npm run build:dataset
```

The build parses cached pages only. It makes no request. It writes:

| File | What it holds |
|---|---|
| `dataset/tasks.jsonl` | One task per USA.gov Standard page |
| `dataset/life_events.jsonl` | One record per USA.gov Life Events page |
| `dataset/agencies.jsonl` | One federal agency per `/agencies/` page |
| `dataset/state_versions.jsonl` | Empty until you build the state layer |
| `dataset/manifest.json` | Version, counts, file hashes, and the sitemap reconciliation |
| `dataset/crawl_ledger.jsonl` | One row per sitemap entry: its bucket and the reason |
| `dataset/crawl_log.jsonl` | One row per request the crawl made |
| `dataset/sitemap.xml` | The sitemap as fetched: the denominator |
| `dataset/CRAWL_REPORT.md` | The reconciliation and coverage report, generated from the files above |

The build stops if the crawl is unfinished or if the host refused a request during the run.

## Build the state layer

The state layer adds two kinds of record. A state office is an agency record of kind `state_office`. A state version is one record for one task, in one state or territory, from one source. Both hold facts and links only: names, links, phone numbers, addresses, fees, and dates as the source states them. Neither holds a copied paragraph.

The state layer reads three sources:

| Source | Host | What it gives |
|---|---|---|
| `usa-gov` | `www.usa.gov` | State offices from the `/states/` pages, and state versions from the state directory pages. The USA.gov crawl already cached these pages |
| `cdc-w2w` | `www.cdc.gov` | State versions for birth, death, marriage, and divorce records, one state page each |
| `medicaid-state-contacts` | `www.medicaid.gov` | State versions for Medicaid and CHIP, one block of one page per state |

1. Probe a roster source the first time you contact its host. A probe requests five pages or fewer:

   ```sh
   npm run crawl:cdc -- --limit 5
   npm run check:politeness -- --log ingest/.cache/sources/cdc-w2w/crawl_log.jsonl
   ```

2. Read the probe's result. Continue only when every request returned `200` and the politeness check passes:

   ```sh
   npm run crawl:cdc -- --resume
   ```

   The CDC crawl requests the index page and then every state page the index links to, about 60 requests at one request each 11 seconds.

3. Fetch the Medicaid page. It is one page, so the crawl is its own probe:

   ```sh
   npm run crawl:medicaid
   ```

4. Build the state layer on top of the federal build:

   ```sh
   npm run build:dataset
   npm run build:state
   ```

   `build:state` parses cached pages only. It makes no request. It rewrites `agencies.jsonl`, `state_versions.jsonl`, `crawl_ledger.jsonl`, and `manifest.json`, and it writes:

   | File | What it holds |
   |---|---|
   | `dataset/state_ledger.jsonl` | One row per unit of a state-layer source: a CDC state page, a Medicaid state block, or a directory entry. Each row has a bucket and, when it gave no record, the reason |
   | `dataset/crawl_log.cdc-w2w.jsonl` | One row per request to `www.cdc.gov` |
   | `dataset/crawl_log.medicaid-state-contacts.jsonl` | One row per request to `www.medicaid.gov` |
   | `dataset/COVERAGE.md` | The state-varying task list, coverage for each task, and every gap, computed from the files above |

Each roster source keeps its own cache under `.cache/sources/{source}/`. The crawl commands use the same `robots` and `fetcher` modules as the USA.gov crawl; the `MGH_SOURCE` variable, which the npm scripts set, picks the host from the fixed table in `src/config.ts`.

`build:state` writes nothing when a record does not fit its contract schema, when a string fails the prose guard, or when a roster source is not in the cache.

### Which tasks vary by state

A task is state-varying when its `state_routing[]` field holds at least one link. No list is kept by hand. `dataset/COVERAGE.md` shows the list and the link that puts each task on it.

### Gaps

A gap is a task and place with no state version. The build writes no record for a gap, and `COVERAGE.md` names every gap. A gap does not mean that the state has no rule, no fee, or no office.

### Field mapping: state offices

Source: a `/states/{slug}` page. The page's place comes from the `state-governments` directory entry that links to it, and its `<h1>` must equal the contract's name for that place.

| Field | Rule |
|---|---|
| `id` | `states/{slug}/{office type}` |
| `office_type` | The field's class name after `field--name-field-` |
| `name`, `website` | The field's link text and link URL |
| `contact_url`, `phones`, `address` | Governor record only: the contact link, the numbers in the block labeled "Phone", and the main address |
| `description`, `other_fields` | Always `null` and empty. A state office holds no free text |

A third street line (`street-3`) has no place in the contract's address shape. The build stores the address without it and records the line in `state_ledger.jsonl` and `COVERAGE.md`.

### Field mapping: state versions

| Source | Rule |
|---|---|
| A USA.gov state directory | One record per entry of the page's list, for each task that links to the directory. `office_url` is the entry's link. An entry is used only when its code is in `contract/jurisdictions.json` and its text is the contract's name followed by the code |
| `medicaid-state-contacts` | One record per state block, for each task that links to the page. `office_name` and `office_url` come from the block's program link. List items become `links[]`, `phones[]`, or short `notes[]` |
| `cdc-w2w` | One record per state page and mapped event. `fee` is the line labeled "Cost of copy". `address_lines` is the address block. `phones[]` holds each phone number in the event's text that the text does not call a fax. The "Remarks" paragraphs are never stored |

Rules that keep prose out:

- A CDC cost line longer than 80 characters is not stored.
- A CDC address block of one line, such as "See remarks.", is not stored.
- When a CDC section lists more than one event, the first is stored.
- A link's text-fragment directive (`#:~:text=`) is dropped. The address before it is stored as stated.
- A record that would state no fact is not written.

### The prose guard

`validate:dataset` fails when a state-layer string is longer than the contract's limit, when a `notes[]` entry holds more than one sentence, or when a state office holds a description. The build applies the same guard before it writes a record. The guard is in `src/prose-guard.ts`.

## Refresh the published dataset

`npm run refresh` is the weekly job. The workflow `.github/workflows/refresh.yml` runs it on Mondays at 10:17 UTC. The steps:

1. Crawl each source: USA.gov, then the CDC pages, then the Medicaid page.
2. Build the dataset in a scratch directory, `ingest/.cache/refresh/candidate/`, with `build:dataset` and `build:state`.
3. Validate the scratch dataset with `validate:dataset --verify-cache` and `check:coverage`.
4. Apply the regression guard. The guard compares the scratch manifest with `dataset/manifest.json`.
5. If the guard passes, write `changes.json`, move the scratch dataset into `dataset/`, and validate it there. If that last check fails, the previous dataset is put back.

The guard blocks the refresh when a check in step 3 failed, or when the count of any record type, or of either agency kind, is more than 10 percent below the published count. A blocked refresh exits with a nonzero code and changes nothing in `dataset/`.

| Option | What it does |
|---|---|
| `--limit N` | A smoke run. It requests at most N USA.gov pages, at most 5 CDC pages, and the Medicaid page, builds what it fetched, checks the politeness rules, and publishes nothing |
| `--skip-crawl` | Makes no request. Builds from the raw cache that is already on the machine |
| `--candidate DIR` | Makes no request and builds nothing. Validates the dataset in DIR and publishes it if the guard passes |
| `--published DIR` | The published dataset to compare with and replace. The default is `dataset/` |
| `--scratch DIR` | Where the scratch dataset is built. It must be on the same file system as the published dataset |

| Exit code | Meaning |
|---|---|
| 0 | The dataset was published, or a smoke run worked |
| 1 | A failure. Nothing was published |
| 3 | A host refused. Nothing was published, and a new request to that host is the owner's decision |

The dataset version is the UTC date of the build. A second dataset on one date takes a sequence number: `2026-12-05`, then `2026-12-05.1`.

`dataset/changes.json` lists the record IDs that the refresh added, removed, or changed, by record type. It leaves `last_checked` out of the comparison, because that field changes on every refresh.

`npm run test:guard` runs the tests that prove the guard publishes nothing for a dataset that fails validation and for a dataset with an 11 percent drop in each record type.

`npm run check:actions-smoke` reads the latest smoke run of the workflow with the GitHub CLI and passes only when that run concluded `success`. A smoke run is a run started by hand with a `limit`.

`docs/TROUBLESHOOTING.md` explains what to do when a refresh fails.

## Validate

1. Validate the dataset:

   ```sh
   npm run validate:dataset
   ```

   The command checks the whole dataset: the federal layer and the state layer. To check a dataset that `build:state` has not touched, pass `--layer federal`.

   The command reads only files in the repository, so it runs on a fresh clone. It exits 0 only when all of the following hold:

   - Every file under `contract/` matches `CONTRACT.lock.json`.
   - Every record fits its contract schema, has a unique ID, and has `source_url` and `last_checked`.
   - Named fields, state routing, and responsible agencies equal what the rules in `contract/mapping.json` give.
   - The manifest's counts, byte lengths, and hashes equal the files.
   - Every entry in `dataset/sitemap.xml` is in exactly one bucket in the ledger, and the ledger holds no other URL.
   - Every in-scope URL was requested, and no out-of-scope URL was.
   - Every record maps to one parsed sitemap URL, and its `last_checked` is that URL's fetch time.
   - The crawl log passes the politeness rules.
   - Every state version's ID, task, place, and source agree with the contract and with the task's own state routing.
   - Every state version maps to one parsed row of `state_ledger.jsonl`, and every row's record count agrees.
   - No state-layer string fails the prose guard, and no state version is an empty record.
   - `COVERAGE.md` equals the table recomputed from the dataset.
   - Each roster source's crawl log passes the politeness rules, names one host, and holds no refusal.

2. On the machine that ran the crawl, also compare every record with a fresh parse of its cached page:

   ```sh
   npm run validate:dataset -- --verify-cache
   ```

3. Check the crawl log on its own:

   ```sh
   npm run check:politeness
   ```

   By default the command reads every crawl log in `dataset/`, one for each host. To check a crawl that is still in the cache, pass `--log ingest/.cache/crawl_log.jsonl`.

4. Check the coverage report:

   ```sh
   npm run check:coverage
   ```

   The command recomputes the coverage table and fails when `dataset/COVERAGE.md` differs from it, or when a state-layer record names a place that is not in `contract/jurisdictions.json`. To rewrite the report, pass `--write`.

5. Run the unit tests:

   ```sh
   npm test
   ```

   The tests run offline. They parse the saved sample pages in `tests/fixtures/` and compare the output with `tests/expected/` and with the contract fixtures. To regenerate `tests/expected/` after a deliberate parser change, run `node tests/update-expected.ts`, then read the diff before you commit it.

## Politeness rules

The crawl follows these rules, and `check:politeness` fails a log that breaks any of them.

| Rule | How the job applies it |
|---|---|
| Identify the crawler | Every request sends `MyGovHelperBot/1.0 (+https://mygovhelper.com/support; info@spkholdingsllc.com)` |
| Read `robots.txt` first | Every invocation fetches `robots.txt` before any other URL. If it does not return a usable file, the host is not crawled |
| Obey every disallow | A disallowed path is never requested. The sitemap entry is recorded as skipped |
| Wait between requests | The delay is the larger of 10 seconds and the host's own `Crawl-delay`. The job adds a 1-second margin and measures from the end of one request to the start of the next |
| One connection | Requests run one at a time |
| Fetch each URL once | Raw responses are cached under `ingest/.cache/`, keyed by URL. Parsing reads the cache |
| Stop on a refusal | A `401`, `403`, `407`, or `429`, or a CAPTCHA or block page, ends the crawl at once. The job does not retry, and it makes no further request to the host in that run. Starting again after a refusal is the owner's decision |
| Retry only infrastructure faults | A network error or a `5xx` is retried up to three times, after 30, 60, and 120 seconds. After that the URL is recorded as failed and left |
| Do not follow redirects | A redirect is recorded as failed with its target |
| Stay under the ceiling | A run makes at most 1,500 requests |

The same rules apply to each roster host, `www.cdc.gov` and `www.medicaid.gov`. Each host has its own `robots.txt`, its own crawl log, and its own cache.

The scope is English pages only. A sitemap URL under `/es/` is recorded as skipped and is not requested.

## How a page becomes a record

The job decides what a page is from the page itself:

| The page | Becomes |
|---|---|
| Is under `/agencies/` and has the agency directory table | A federal agency record |
| States `data-pagetype="Standard Page"` | A task record |
| States `data-pagetype="Life Events"` | A life-event record |
| `/states/` pages and State Office pages | No record in the federal layer. `build:state` reads them for the state layer |
| Anything else (Navigation pages and others) | No record. The ledger records the page type |

A page fails, with the reason in the ledger, when the response is not `200`, the body is empty, the bytes do not decode in the page's charset, the page lacks the site's `main` element, or the page's canonical URL names a different page.

### Known gaps

Some pages have a path that the contract ID rules cannot hold, for example `/features/...`, `/challenges/...`, and one agency page whose slug has a slash. These pages get no record. `ingest/known-gaps.json` records a page-by-page review of them: whether each is a citizen task and whether it is a launch gap. `build:dataset` prints the review in `CRAWL_REPORT.md` and marks any such page that the file does not list as not reviewed.

When a refresh reports a page as not reviewed:

1. Read the cached page.
2. Add an entry for its URL to `ingest/known-gaps.json`.
3. Run `npm run build:dataset` again.

### Field mapping: tasks

A task keeps the whole page in `sections[]`, in document order. The parser adds no text and rewrites none.

| Field | Source on the page |
|---|---|
| `id` | The URL path without the leading slash |
| `title` | The `h1` |
| `summary` | The intro paragraph (`p.usa-intro`). `null` when the page has none |
| `topics[]` | The breadcrumb trail, without Home and without the page itself |
| `sections[]` | Each `h2` to `h6` starts a section. Content before the first heading is a section with a `null` heading |
| `sections[].container` | `accordion` for a panel inside an accordion. Otherwise `body` |
| `sections[].items[]` | Paragraphs, list items, table rows, and alert boxes, in order. `numbered` only where the page uses an ordered list. Table cells are joined with ` \| `. An alert box is one `notice` item |
| `sections[].links[]` | Every `http` or `https` link in the section, in order. A relative link is resolved against the page URL. An absolute link is kept as written |
| `related[]` | Related-content cards (title, link, and the card's text) |
| `source_last_updated` | The page's `LAST UPDATED` line, as `YYYY-MM-DD`. `null` when the page states none |
| `source_url` | The page URL |
| `last_checked` | The UTC time of the fetch |

The six named fields point at sections. A field is filled only when a section heading matches one of the field's patterns in `contract/mapping.json`. The patterns are regular expressions, matched without regard to case:

| Field | Heading patterns |
|---|---|
| `who_qualifies` | `\beligib\w*` · `\bqualif\w*` · `\bwho (can\|is\|needs\|should\|may)\b` · `\brequirements?\b` |
| `steps` | `\bhow (to\|do\|can)\b` · `\bappl(y\|ying\|ication)\b` · `\bsteps?\b` · `\bprocess\b` |
| `documents_needed` | `\bdocuments?\b` · `\bwhat (do )?you need\b` · `\bproof\b` · `\bpaperwork\b` |
| `cost` | `\bcosts?\b` · `\bfees?\b` · `\bhow much\b` · `\bprices?\b` |
| `time` | `\bhow long\b` · `\bprocessing times?\b` · `\bdeadlines?\b` · `\bhow (fast\|quickly\|soon)\b` · `\bquickly\b` · `\bwhen (to\|do\|can\|will\|should)\b` |
| `where_to_do_it` | `\bwhere\b` · `\bnear you\b` · `\bin person\b` · `\bonline\b` · `\bby mail\b` · `\bfind (a\|an\|your\|the)\b` |

A field with no matching heading is `null`. `null` means no heading matched. It never means none, free, or not required. Text inside a section never fills a field: a paragraph that mentions a fee does not set `cost`.

`contract/mapping.json` is the authority for these patterns. If this table and that file differ, the file is right.

| Field | Rule |
|---|---|
| `state_routing[]` | A section link that is a rostered state source, or a USA.gov state directory path, or whose text matches a state link pattern in `contract/mapping.json`. Checked in that order |
| `varies_by_state` | `true` when `state_routing[]` has an entry (`state_link`) or a section item matches a state text pattern (`state_text`). `false` means neither was found. It never means the task is the same in every state |
| `responsible_agency` | Agency records whose website host a section link points at, ignoring a leading `www.`, in the order the hosts first appear. `null` when there is none. This is a link-based association, not a statement by the source |

### Field mapping: life events

| Field | Source on the page |
|---|---|
| `id` | The URL path without the leading slash |
| `title`, `summary` | The `h1` and the intro paragraph |
| `members[]` | Every card on the page, in the page's order: title, text, and link |
| `members[].kind` | From the page type of the card's target: Standard Page is `task`, Navigation Page is `hub`, any other fetched page is `other`, and a target the crawl did not fetch is `unresolved` |
| `members[].children[]` | For a `hub`: the Navigation page's own links, in its order |
| `task_ids[]` | Task members in page order. A hub's child tasks take the hub's place. A repeated ID keeps its first position |
| `search_terms[]` | The title and each card title, in lowercase. This job adds no other term |

### Field mapping: federal agencies

| Field | Source on the page |
|---|---|
| `id` | The slug after `/agencies/` |
| `name`, `acronym` | The `h1`. The acronym is the text in parentheses after the name |
| `description` | The intro paragraph |
| `website` | The first link in the Website block |
| `contact_url` | The first link in the Contact block |
| `phones[]` | Each number as the page states it, under the block's own label (for example `Toll-free number` or `TTY`) |
| `office_locator_links[]` | The links in the "Find an office near you" block |
| `address` | From the Main address block: the first two street lines, the city, the state, and the ZIP code. The contract has no field for a third street line. When the page states one, `address` is not the full address, and `other_fields[]` holds every line of the block |
| `popular_services[]` | The links in the Popular services block |
| `other_fields[]` | Any labeled block that no field above covers. Links after the first in the Website or Contact block are kept here, under the page's own label. An address block with a third street line is kept here whole, under the label `Main address`, with a line break where the page has one |

Every agency field is optional on the page. An absent field is `null` or an empty list.

Two fields hold less than the page prints, as the contract defines them: `contact_url` holds the first Contact link's URL and not its link text, and `address.city` holds the city without the comma the page prints after it. `CRAWL_REPORT.md` counts both.

### Page-to-record check for agencies

`ingest/src/agency-check.ts` reads every `field--name-field-*` element inside the agency block of a page and looks for its text and its link URLs in the record. An address element must equal the one address field the contract gives it. A field class the parser has no rule for is a failure, and so is text the record does not hold, apart from the two forms above. The check runs in three places:

- `npm run build:dataset` stops and writes no dataset.
- `npm run validate:dataset -- --verify-cache` fails.
- `npm test` fails (`tests/agency-page-to-record.test.ts`). The test that reads the cached pages is skipped on a machine without `ingest/.cache/raw/`.

When you add a rule for a new field class, add the class to `HANDLED_FIELD_CLASSES` in `ingest/src/parse-agency.ts`.

## Layout

| Path | What it is |
|---|---|
| `src/config.ts` | Fixed values: host, user agent, delay floor, margin, request ceiling |
| `src/robots.ts` | `robots.txt` parser and path check |
| `src/fetcher.ts` | The only module that makes requests: delay, cache, conditional requests, retries, hard stop |
| `src/sitemap.ts` | Sitemap parser and scope rules |
| `src/crawler.ts`, `src/crawl.ts`, `src/launch.ts` | The crawl loop, its command, and the detached launcher |
| `src/html.ts` | Charset detection, text normalization, and page shell fields |
| `src/parse-task.ts`, `src/parse-life-event.ts`, `src/parse-agency.ts` | The parsers |
| `src/dataset.ts`, `src/manifest.ts`, `src/report.ts`, `src/build.ts` | The build |
| `sources/` | One parser per state-layer source: `usa-gov-states.ts`, `usa-gov-directory.ts`, `cdc-w2w.ts`, `medicaid-state-contacts.ts` |
| `src/crawl-source.ts` | `crawl:cdc` and `crawl:medicaid` |
| `src/state-layer.ts`, `src/build-state.ts` | `build:state` |
| `src/coverage.ts`, `src/check-coverage.ts` | `check:coverage` and `COVERAGE.md` |
| `src/prose-guard.ts` | The prose guard |
| `src/validate.ts` | `validate:dataset` |
| `src/politeness.ts`, `src/check-politeness.ts` | `check:politeness` |
| `src/guard.ts`, `src/refresh.ts` | The regression guard and `refresh` |
| `src/check-actions-smoke.ts` | `check:actions-smoke` |
| `.cache/` | Raw responses, the crawl log, and progress. Not committed |
