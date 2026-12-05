# Troubleshooting

MyGov Helper is an unofficial guide to US government services. It is not affiliated with or endorsed by any government agency. Confirm every detail with the official source linked in each answer.

This page has two parts. The first is for people who use the connector in Claude. The second is for the maintainer of the weekly refresh.

## Use the connector

### Claude says the state isn't accepted

The `state` input takes a two-letter code or a full name, such as `CA` or `California`. An abbreviation such as `Calif` returns the `invalid_state` error, and the error lists every accepted value. [TOOLS.md](TOOLS.md#the-state-input) has the list.

### The answer says "No state-specific record"

The dataset has no record for that task in that state. That is a gap in the dataset. It doesn't mean the state has no rule, no fee, or no office.

1. Read the federal guidance in the same answer.
2. Follow the answer's links to the state's official site.
3. To see which tasks have state records, read `dataset/COVERAGE.md`.

### A task ID isn't found

`get_task` needs an exact task ID, such as `birth-certificate`. The `not_found` error suggests the closest IDs. To find a task from a description, ask in plain words so that Claude calls `find_guidance` first.

### Nothing matches my situation

`find_guidance` matches the life events and tasks that USA.gov publishes. Try the plain name of the task, for example "register to vote" or "replace a Social Security card". If the dataset has no such task, the tool says so. It doesn't guess.

### A field is empty

`null` means the dataset holds no value for that field. It never means free, none, or not required. For a task, a field such as `cost` is filled only when a heading on the source page matches it. Read the task's sections, or open `source_url`.

### An address looks incomplete

A few federal agencies have a third street line, and the `address` field holds two. For those agencies, the record's `other_fields` has an entry labeled `Main address` with every line.

### The answer looks out of date

1. Check `last_checked` in the answer. It says when the job last fetched the source page.
2. Check `source_last_updated`. It is the source page's own date. Some source pages are several years old.
3. Open `source_url`. The official page is the authority.
4. If the record doesn't match the page, write to info@spkholdingsllc.com or open an issue, and include the `source_url`.

### The connector returns `internal_error` or doesn't respond

Try again in a few minutes. If it continues, write to info@spkholdingsllc.com or open an issue. Say which tool you called and when. Don't include personal details.

### I need help with my own case

MyGov Helper can't look at your case or tell you whether you qualify. Contact the agency through the official link in the answer.

## Maintain the weekly refresh

The refresh is the workflow `.github/workflows/refresh.yml`. It runs on Mondays at 10:17 UTC, and you can start it by hand.

### What a run does

1. Checks its inputs, asks GitHub to keep the schedule enabled, and stops if a crawl hold is in place.
2. Installs dependencies and runs the tests.
3. Runs `npm run refresh`: crawl each source, build the dataset in a scratch directory, validate it, and compare it with the published dataset.
4. If the regression guard passes, replaces `dataset/`, commits it as `github-actions[bot]`, and pushes.
5. Runs the step **Start the server deploy** in two cases: after a push, or in a smoke run that you start by hand with the input `deploy_check` set and that ends in the state `smoke_ok`. The step calls the server's deploy hook when the secret `VERCEL_DEPLOY_HOOK_URL` is set. Without the secret, the step says so and makes no request.
6. If the run fails, is cancelled, or times out, a second job opens the issue "Weekly refresh failed", or adds a comment to it when it is already open.

A run that fails publishes nothing. The last good dataset stays in place.

### Start a run by hand

1. To start a full refresh:

   ```sh
   gh workflow run refresh.yml
   ```

2. To start a smoke run that requests at most 25 USA.gov pages and publishes nothing:

   ```sh
   gh workflow run refresh.yml -f limit=25
   ```

3. To check the deploy hook without a new dataset, start a smoke run with the input `deploy_check` set:

   ```sh
   gh workflow run refresh.yml -f limit=25 -f deploy_check=true
   ```

   This run publishes nothing and, when the secret `VERCEL_DEPLOY_HOOK_URL` is set, starts a production deployment of the server. The input applies only to a run that you start by hand with a `limit` and that ends in the state `smoke_ok`. Its default is `false`. A scheduled run and a full refresh never use it.

4. To check the latest smoke run:

   ```sh
   npm run check:actions-smoke
   ```

A full refresh takes about three hours, because the job waits 11 seconds between requests to a host. Only one run goes at a time. A second run waits for the first.

### Read a failed run

Open the run that the issue links to, then open the **Refresh** step. The last lines name a state:

| State | What happened | What to do |
|---|---|---|
| `guard_blocked` | Validation failed, or a record type has more than 10 percent fewer records than the published dataset | Read the lines that start with `refresh  guard`. See [The regression guard blocked the refresh](#the-regression-guard-blocked-the-refresh) |
| `build_failed` | `build:dataset` or `build:state` stopped | Read the `FAIL` lines above. See [The build stopped](#the-build-stopped) |
| `crawl_failed` | A crawl ended early for a reason other than a refusal, for example `robots.txt` could not be read | Read the crawl output. Start a new run when the host is reachable |
| `stopped_refusal` | A host refused the crawler | See [A host refused the crawler](#a-host-refused-the-crawler) |
| `held` | A crawl hold is in place, so the run made no request | See [A host refused the crawler](#a-host-refused-the-crawler) |
| `publish_failed` | The new dataset could not be moved into place, or failed validation there. The previous dataset was put back | Read the output, fix the cause, and start a new run |
| `bad_input` | The `limit` you gave isn't a whole number of at most four digits | Start the run again with a number, or with no `limit` |
| `wrong_branch` | The run was started on a branch other than `main` | Start the run on `main` |
| not reported | The job ended before the refresh step finished: a timeout, a cancelled run, or a failed earlier step such as the tests | Open the run and read the step that failed |

When the issue says that a dataset was pushed and a later step failed, the deploy hook didn't accept the request. The dataset in the repository is new, and the server still serves the previous one. Start the server deploy again.

When a smoke run with `deploy_check` set fails at the step **Start the server deploy**, the issue shows the refresh state `smoke_ok` and says that the run published nothing. Both are true: the refresh passed, and the deploy hook didn't accept the request.

When the cause is fixed and a run is green, close the issue.

### The regression guard blocked the refresh

The guard is fail-closed. It blocks a refresh when either of these is true:

- `validate:dataset` or `check:coverage` failed on the refreshed dataset.
- The count of tasks, life events, agencies, state versions, federal agencies, or state offices is more than 10 percent below the published dataset.

To investigate:

1. Read the guard lines in the run log. Each shows the published count, the refreshed count, and the floor.
2. If a count fell, find out whether the source changed. A source that moved or redesigned its pages gives fewer records. Compare a source page with the parser's rules in `ingest/README.md`.
3. If the source really removed that many pages, the drop is correct and the guard still blocks it. Publishing the smaller dataset is the owner's decision. Don't edit the published manifest to get past the guard.
4. If a parser needs a new rule, change the parser, add a test, and start a new run.

### The build stopped

- **Page-to-record check.** An agency page has a field that the parser has no rule for, or states text that the record doesn't hold. Add a rule in `ingest/src/parse-agency.ts`, and add the field's class to `HANDLED_FIELD_CLASSES`.
- **Prose guard.** A state-level record holds a string that is too long or a note with more than one sentence. The rule keeps copied paragraphs out. Fix the source parser so that it reads facts and links only.
- **A roster source isn't in the cache.** The crawl of that source didn't finish. Read the crawl output.

### A host refused the crawler

A `401`, `403`, `407`, or `429` response, a CAPTCHA, or a block page is a refusal. The crawl of that host ends at once with no retry. The job adds the label `crawl-hold` to the "Weekly refresh failed" issue. While an open issue has that label, every run stops before it makes any request.

1. Read the run log to see which host refused, which page, and the status.
2. Decide whether the crawl may continue. That is the owner's decision. Don't change the user agent, and don't route requests through another service to get around a refusal.
3. To let the refresh run again, remove the `crawl-hold` label from the issue, or close the issue.

### The scheduled run didn't start

- GitHub can start a scheduled run late, mostly near the start of an hour. Wait an hour before you investigate.
- GitHub disables a scheduled workflow in a public repository after 60 days without repository activity. Two things work against that: each run asks GitHub to keep the workflow enabled, and each good refresh commits a new dataset. Neither creates an empty commit.
- A disabled schedule opens no issue, because no run starts. To check, compare `dataset_version` in `dataset/manifest.json` with today's date, or run:

  ```sh
  gh workflow view refresh.yml
  ```

- To enable the workflow again:

  ```sh
  gh workflow enable refresh.yml
  ```

### The deploy step was skipped

The step **Start the server deploy** runs in two cases only:

- The run pushed a new dataset.
- You started a smoke run by hand with the input `deploy_check` set, and the run ended in the state `smoke_ok`.

In every other run, GitHub shows the step as skipped. That includes a smoke run without `deploy_check`, a smoke run that doesn't end `smoke_ok`, and a full refresh that publishes nothing.

When the step runs, it needs the repository secret `VERCEL_DEPLOY_HOOK_URL`. Without it, the step prints that the secret isn't set and ends without an error. The workflow never prints the secret's value.

### Run the refresh on your own machine

You don't need to. The workflow is the only thing that publishes. To check a dataset that is already built, without any request:

```sh
npm ci
npm test
npm run validate:dataset
npm run check:coverage
npm run check:politeness
```

`npm run refresh` on your machine sends requests to the sources. Run it only when you mean to.
