# Data sources

MyGov Helper is an unofficial guide to US government services. It is not affiliated with or endorsed by any government agency. Confirm every detail with the official source linked in each answer.

This page lists every source the dataset reads, what the job takes from each, and the rules the job follows when it fetches pages.

The list of sources is fixed in `ingest/src/config.ts`. The job can't request a host that isn't in that list. For the number of pages and records from each source in the current dataset, read `dataset/manifest.json`.

## Sources

| Source | Host | Name in the dataset | What the job takes |
|---|---|---|---|
| USA.gov | `www.usa.gov` | `USA.gov` | Tasks, life events, federal agencies, state offices, and state directory links |
| Where to Write for Vital Records | `www.cdc.gov` | `CDC` | State contacts and fees for birth, death, marriage, and divorce records |
| Where can people get help with Medicaid & CHIP | `www.medicaid.gov` | `Medicaid.gov` | State contacts for Medicaid and CHIP |

All three hosts are federal `.gov` websites. Each record's `source_name` field holds the name in the third column.

### USA.gov

USA.gov is the primary source. The job reads the site's sitemap and fetches each English page in it once.

| Page on USA.gov | Becomes | What is kept |
|---|---|---|
| A page that explains a task | A task record | The page's title, intro, headings, paragraphs, lists, tables, and links, in the page's own order. The page's "last updated" date |
| A life-event page | A life-event record | The title, the intro, and every card on the page, in the page's order |
| A page in the agency directory (`/agencies/`) | A federal agency record | Name, acronym, description, website, contact link, phone numbers, office locator links, mailing address, and popular services, as the page lists them |
| A state page (`/states/`) | State office records | The name and website of each office the page lists. For the governor: the contact link, phone numbers, and mailing address |
| A state directory page, for example the list of state motor vehicle agencies | State versions | One link for each state or territory in the page's list, for each task that links to the directory |

The job doesn't read the Spanish pages (`/es/`). Pages that only list other pages give no record.

Federal government works are in the public domain in the United States, so the job keeps the text of USA.gov pages as written. It adds no text and rewrites none.

### CDC: Where to Write for Vital Records

The job fetches the index page and each state page the index links to. From each state page it keeps, for birth, death, marriage, and divorce records: the fee line labeled "Cost of copy", the address block, the phone numbers, and the links.

The job never stores the "Remarks" paragraphs. When a section lists more than one event, for example state records and county records, the job stores the first. Each state page carries its own last-updated date, and the record keeps it in `source_last_updated`. Some of these pages were last updated several years ago.

### Medicaid.gov: state contacts

The job fetches one page. From each state's block it keeps the program name and link, the other links, and the phone numbers.

## Facts and links only for state content

Federal government works are in the public domain. State and local government works can be copyrighted. So a state-level record holds facts and links only:

- Names of offices and programs
- Web addresses
- Phone numbers
- Mailing addresses
- Fees and dates, as the source states them
- The link to the page the facts came from

A state-level record never holds a copied paragraph. The job enforces this rule in code:

- A state office record has no description and no free text.
- A note in a state version is one sentence at most, and every string has a length limit.
- The build stops, and writes nothing, when a record breaks either rule.

Every state version comes from one of the three federal sources in the table. The job doesn't fetch pages from state government websites. A state version's links point to them.

## Politeness rules

The job follows these rules on every host. `npm run check:politeness` reads the request log and fails when one is broken.

| Rule | What the job does |
|---|---|
| Identify itself | Every request sends the user agent `MyGovHelperBot/1.0 (+https://mygovhelper.com/support; info@spkholdingsllc.com)` |
| Read `robots.txt` first | Every run fetches the host's `robots.txt` before any other page. If the file can't be read, the job doesn't crawl that host in that run |
| Obey every disallow | The job never requests a path that `robots.txt` disallows |
| Wait between requests | The delay is the larger of 10 seconds and the host's own crawl-delay, plus a 1-second margin |
| One connection | The job makes one request at a time to a host |
| Fetch each page once | A run requests each page once. Parsing reads the saved copy |
| Ask only for what changed | When a host supports it, the job sends a conditional request, so an unchanged page costs the host no page body |
| Stop when refused | A `401`, `403`, `407`, or `429` response, a CAPTCHA, or a block page ends the crawl of that host at once. The job doesn't retry. It never answers or works around a CAPTCHA. No later run contacts any host until a person reviews the refusal |
| Retry only real faults | A network error or a `5xx` response is retried up to three times, after 30, 60, and 120 seconds. After that the page is recorded as failed and left alone |
| Don't follow redirects | A redirect is recorded with its target and not followed |
| Stay under a ceiling | A run makes at most 1,500 requests to a host |

The job runs once a week. It needs no sign-in and uses no paid API.

## What the job records about each fetch

The dataset keeps the evidence for its own completeness:

| File | What it holds |
|---|---|
| `dataset/sitemap.xml` | The USA.gov sitemap as fetched. It is the list the job measures itself against |
| `dataset/crawl_ledger.jsonl` | One row for each sitemap entry: parsed, fetched with no record, skipped, or failed, with the reason |
| `dataset/crawl_log.jsonl` and `dataset/crawl_log.*.jsonl` | One row for each request to each host, with times and status |
| `dataset/state_ledger.jsonl` | One row for each state page, state block, or directory entry, with the reason when it gave no record |
| `dataset/CRAWL_REPORT.md` | The reconciliation of the USA.gov crawl against the sitemap |
| `dataset/COVERAGE.md` | Which tasks vary by state, which states have a record for each, and every gap |

## Ask for a correction

If a record doesn't match its source page, or you publish a source and want to ask about the crawler, write to info@spkholdingsllc.com or open an issue in this repository. Include the record's `source_url`.
