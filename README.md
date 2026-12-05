# MyGov Helper

MyGov Helper is an unofficial guide to US government services. It is not affiliated with or endorsed by any government agency. Confirm every detail with the official source linked in each answer.

MyGov Helper is a connector for Claude. It answers questions about US government services from a dataset of public pages: what a task involves, which tasks belong to a life event, and how to reach an agency or office. Every answer links to the official page it came from and says when that page was last checked.

This repository holds the dataset, the contract that defines it, the job that refreshes it each week, and this documentation. The connector's server is a separate program that bundles the dataset.

## Connect

The connector URL is:

```text
https://mygovhelper.com/mcp
```

To add it to Claude:

1. Open the connector settings in Claude.
2. Add a custom connector.
3. Enter the connector URL.

You don't sign in. The connector reads public data and changes nothing. Every tool is read-only.

## Tools

The connector has three tools. [docs/TOOLS.md](docs/TOOLS.md) describes the inputs, outputs, and errors of each.

| Tool | What it does | Example prompt |
|---|---|---|
| `find_guidance` | Takes a situation and an optional state. Returns the matching life event and its tasks in the source's order | "I'm having a child. Which government tasks should I know about?" |
| `get_task` | Takes a task ID and an optional state. Returns the full task, with the state's records when the dataset has them | "Show me how to get a certified copy of a birth certificate in Texas." |
| `find_office` | Takes a topic and an optional state. Returns agency or office contacts | "How do I contact the Social Security Administration?" |

## What the dataset holds

The dataset has four record types:

| Record | File | What it is |
|---|---|---|
| Task | `dataset/tasks.jsonl` | One USA.gov page that explains a government task, section by section, in the page's own order |
| Life event | `dataset/life_events.jsonl` | One USA.gov life-event page and the tasks it links to, in the page's order |
| Agency or office | `dataset/agencies.jsonl` | A federal agency from the USA.gov agency directory, or a state office from a USA.gov state page |
| State version | `dataset/state_versions.jsonl` | Facts and links for one task in one state or territory, from one source |

Every record has a `source_url` and a `last_checked` time. A record without both doesn't ship.

For the current counts, read `dataset/manifest.json`. For the list of sources, read [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md). For which tasks have state records, and every gap, read `dataset/COVERAGE.md`.

### What the dataset does not do

- **It adds nothing.** No step, fee, deadline, rule, or phone number appears unless the source page states it. No model writes or rewrites any record.
- **It makes no decisions.** For benefits, immigration, tax, and legal topics, a tool returns what the official source says and links to it. No tool tells you whether you qualify.
- **A missing value is not a fact.** `null` means the dataset holds no value. It never means free, none, or not required.
- **A gap is not a rule.** When the dataset has no state record for a task, the tool says so and points you to the federal guidance and the state's official site. A gap doesn't mean the state has no requirement.
- **English only.** The dataset reads the English pages of its sources.

## How fresh the data is

A job refreshes the dataset once a week, on Mondays at 10:17 UTC. GitHub Actions can start a scheduled job late.

Each refresh fetches every source page again, rebuilds the dataset, and checks it. Three dates tell you how fresh an answer is:

| Field | What it tells you |
|---|---|
| `last_checked` | When the job last fetched the record's source page |
| `source_last_updated` | The date the source page gives for its own last update. `null` when the page gives none. Some source pages are several years old |
| `dataset_version` | The UTC date of the refresh that built the dataset. A second dataset on one date ends in `.1` |

A refresh publishes only when the new dataset passes validation and no record type shrinks by more than 10 percent. Otherwise the last good dataset stays in place, the run fails, and the job opens an issue titled "Weekly refresh failed". After a refresh fails, answers are older than a week until the next good refresh. `dataset/changes.json` lists the record IDs that the latest refresh added, removed, or changed.

A source page can change between two refreshes. Confirm every detail with the official source.

## Repository layout

| Path | What it is |
|---|---|
| `dataset/` | The published dataset, its manifest, and its reports |
| `contract/` | Record schemas, the tool contract, and fixtures |
| `ingest/` | The crawler, parsers, validator, and refresh job. See [ingest/README.md](ingest/README.md) |
| `tests/` | Offline tests |
| `.github/workflows/refresh.yml` | The weekly refresh |
| `docs/` | [Data sources](docs/DATA_SOURCES.md), [tools](docs/TOOLS.md), and [troubleshooting](docs/TROUBLESHOOTING.md) |

To check the dataset yourself, you need Node.js 22.18 or later:

```sh
npm ci
npm test
npm run validate:dataset
```

## Support

- Email: info@spkholdingsllc.com
- Issues: the Issues page of this repository

MyGov Helper can't help with your case at an agency. For that, contact the agency through the official link in the answer.

## Report a security problem

Send vulnerability reports to info@spkholdingsllc.com. Don't open a public issue for a vulnerability. Say what you found and how to reproduce it.

## Licenses

- **Code:** MIT.
- **Compiled dataset:** CC0 1.0. State-level facts link to their sources, and those sources keep any rights they hold in their own pages.

[LICENSE](LICENSE) has the terms.

MyGov Helper is published by SPK Holdings LLC. Naming a government source says where a record came from. It doesn't mean that source endorses MyGov Helper.
