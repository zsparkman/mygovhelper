# Tools

MyGov Helper is an unofficial guide to US government services. It is not affiliated with or endorsed by any government agency. Confirm every detail with the official source linked in each answer.

MyGov Helper has three tools. Each one is read-only, needs no sign-in, and answers from the bundled dataset. No tool makes a request to a government website when you call it.

The tool contract is the file `contract/tools.json`. If this page and that file differ, the file is right.

## What every tool returns

Every successful response includes these fields:

| Field | What it holds |
|---|---|
| `source_url` | The official page behind the main record in the response |
| `source_name` | The name of the source, for example `USA.gov` |
| `last_checked` | When the refresh job last fetched that page, in UTC |
| `dataset_version` | The version of the dataset that answered |
| `truncated` | `true` when the response was cut to fit the tool's size limit |
| `disclaimer` | The disclaimer at the top of this page, word for word |

When nothing matches, `source_url` is the USA.gov home page and `last_checked` is the time the dataset was built.

No tool returns a decision about a person. For benefits, immigration, tax, and legal topics, a tool returns what the official source says and the link to it.

## The `state` input

All three tools take an optional `state`. It accepts a two-letter code or a full name, and case doesn't matter. `CA`, `ca`, and `California` all work. An abbreviation such as `Calif` doesn't.

The accepted values are the 50 states, the District of Columbia, and seven other places that USA.gov's state directories list:

Alabama (AL), Alaska (AK), American Samoa (AS), Arizona (AZ), Arkansas (AR), California (CA), Colorado (CO), Connecticut (CT), Delaware (DE), District of Columbia (DC), Federated States of Micronesia (FM), Florida (FL), Georgia (GA), Guam (GU), Hawaii (HI), Idaho (ID), Illinois (IL), Indiana (IN), Iowa (IA), Kansas (KS), Kentucky (KY), Louisiana (LA), Maine (ME), Maryland (MD), Massachusetts (MA), Michigan (MI), Minnesota (MN), Mississippi (MS), Missouri (MO), Montana (MT), Nebraska (NE), Nevada (NV), New Hampshire (NH), New Jersey (NJ), New Mexico (NM), New York (NY), North Carolina (NC), North Dakota (ND), Northern Mariana Islands (MP), Ohio (OH), Oklahoma (OK), Oregon (OR), Pennsylvania (PA), Puerto Rico (PR), Republic of Palau (PW), Rhode Island (RI), South Carolina (SC), South Dakota (SD), Tennessee (TN), Texas (TX), U.S. Virgin Islands (VI), Utah (UT), Vermont (VT), Virginia (VA), Washington (WA), West Virginia (WV), Wisconsin (WI), Wyoming (WY).

## Errors

An error is a tool result marked as an error. It holds an `error` object and the disclaimer.

| Field of `error` | What it holds |
|---|---|
| `code` | `invalid_state`, `invalid_input`, `not_found`, or `internal_error` |
| `field` | The input that was rejected, or `null` |
| `message` | What was wrong and the accepted form |
| `received` | The rejected value, cut to 120 characters |
| `accepted_values` | For `invalid_state`: every accepted value, as `Name (CODE)` |
| `suggestions` | For `not_found`: up to 10 of the closest task IDs |

| Code | When you get it | What to do |
|---|---|---|
| `invalid_state` | `state` is not an accepted code or full name | Use a value from `accepted_values` |
| `invalid_input` | A required input is missing, too short, too long, or in the wrong form | Read `message` for the accepted form |
| `not_found` | `get_task` got a task ID that no task has | Use an ID from `suggestions`, or call `find_guidance` |
| `internal_error` | The server can't read its dataset | Try again later. If it continues, see [TROUBLESHOOTING.md](TROUBLESHOOTING.md) |

Finding nothing is not an error. `find_guidance` and `find_office` return `status: "no_match"` with a message.

## `find_guidance`: Find government guidance

Finds the life event or task that matches a situation, and lists the related tasks in the order the source page gives them. Use it when you describe a situation and want to know which government tasks relate to it.

### Inputs

| Input | Required | Form |
|---|---|---|
| `situation` | Yes | The situation in plain words, 2 to 300 characters. For example, `having a child` |
| `state` | No | See [The `state` input](#the-state-input) |

### Output

| Field | What it holds |
|---|---|
| `status` | `matched` or `no_match` |
| `match_kind` | `life_event`, `task`, or `null` |
| `life_event` | The matching life event: ID, title, summary, and source link. `null` when no life event matched |
| `tasks` | Up to 25 task summaries, in the source's order. Each has a position, a task ID, a title, a summary, `varies_by_state`, and its own source link and dates |
| `tasks[].state_version_count` | How many state records the dataset has for that task in the state you gave. `null` when you gave no state |
| `other_items` | Cards on the life-event page that aren't tasks, with their links |
| `state` | The state you gave, as a code and a name. `null` when you gave none |
| `message` | A message when nothing matched. Otherwise `null` |

`find_guidance` returns summaries and IDs. To read a task in full, call `get_task` with its ID.

The dataset has the life events that USA.gov publishes: having a child and early childhood, transitioning to adulthood, facing financial hardship, recovering from a disaster, approaching retirement, and dealing with the death of a loved one.

### Errors

`invalid_input` for `situation`, `invalid_state`, and `internal_error`.

### Example prompts

- "I'm having a child. Which government tasks should I know about?"
- "My teenager is transitioning to adulthood in California. What should we take care of?"
- "We're recovering from a disaster. What government help is there, and in what order?"

## `get_task`: Get task steps

Returns one task in full: the sections of the official USA.gov page in their original order, its links, the page's own last-updated date, and when the page was last checked. Use it when you know the task ID.

### Inputs

| Input | Required | Form |
|---|---|---|
| `task_id` | Yes | A task ID: lowercase letters, digits, and hyphens. For example, `birth-certificate`. `find_guidance` returns task IDs |
| `state` | No | See [The `state` input](#the-state-input) |

### Output

| Field | What it holds |
|---|---|
| `task` | The whole task record |
| `task.sections` | Every section of the page, in order: its heading, its paragraphs and list items, and its links |
| `task.who_qualifies`, `task.steps`, `task.documents_needed`, `task.cost`, `task.time`, `task.where_to_do_it` | Each points at the section whose heading matches the field. `null` means no heading on the page matched. It never means none, free, or not required |
| `task.responsible_agency` | Agencies whose websites the page links to. This is an association by link, not a statement by the source |
| `task.varies_by_state`, `task.state_routing` | Whether the page links to a state-level destination, and those links |
| `state` | `null` when you gave no state. Otherwise the state, a status, and its records |
| `state.status` | `found` or `no_state_record` |
| `state.versions` | Up to 10 state records for this task in this state: office name and link, other links, phone numbers, address lines, fee, hours, and short notes, each with its own source link and dates |
| `state.directory_links` | The task's own links to state-level directories |
| `source_last_updated` | The date the source page gives for its own last update, or `null` |

When you give a state and the dataset has no record for it, `state.status` is `no_state_record` and `state.message` is "No state-specific record. See the federal guidance and the state's official site." That message doesn't mean the state has no requirement. `dataset/COVERAGE.md` lists every such gap.

A fee in a state record is the text the source states. `null` means the dataset holds no fee. It never means free.

### Errors

`invalid_input` for `task_id`, `not_found`, `invalid_state`, and `internal_error`.

### Example prompts

- "Show me the steps to get a certified copy of a birth certificate." (task ID `birth-certificate`)
- "How do I apply for Medicaid and CHIP in California, and who do I contact there?" (task ID `medicaid-chip-insurance`, state `CA`)
- "Give me the full REAL ID task for Texas, with the state's motor vehicle office link." (task ID `real-id`, state `TX`)

## `find_office`: Find an agency or office

Finds contact details for a US federal agency or a state government office by topic or name. Use it when you need to reach an agency or office.

### Inputs

| Input | Required | Form |
|---|---|---|
| `topic` | Yes | A topic or an agency name, 2 to 200 characters. For example, `social security` or `motor vehicles` |
| `state` | No | See [The `state` input](#the-state-input). Limits the results to that state's offices |

### Output

| Field | What it holds |
|---|---|
| `status` | `matched` or `no_match` |
| `offices` | Up to 10 agency or office records |
| `offices[].kind` | `federal_agency` or `state_office` |
| `offices[].name`, `acronym`, `description` | As the source page lists them. A state office has no description |
| `offices[].website`, `contact_url` | The website link and the contact page link |
| `offices[].phones` | Each number as the page states it, under the page's own label, for example `Toll-free number` or `TTY` |
| `offices[].address` | The mailing address: two street lines, city, state, and ZIP code |
| `offices[].other_fields` | Labeled blocks of the page that no field above covers |
| `offices[].office_locator_links`, `popular_services` | Links the page lists under those headings |
| `state` | The state you gave, or `null` |
| `message` | A message when nothing matched. Otherwise `null` |

Some agency addresses have a third street line. The `address` field has no place for it. For those agencies, `other_fields` has an entry labeled `Main address` that holds every line of the address. Read that entry when it is present.

A state office record holds the office's name and website. Only a governor's record also has a contact link, phone numbers, and an address.

### Errors

`invalid_input` for `topic`, `invalid_state`, and `internal_error`.

### Example prompts

- "How do I contact the Social Security Administration?"
- "What's the website for the motor vehicles office in California?"
- "Give me the phone numbers and the contact page for the Internal Revenue Service."

## Size limits

| Tool | Largest response | What is cut first |
|---|---|---|
| `find_guidance` | 24,000 bytes, 25 tasks, 25 other items | Tasks from the end, then other items |
| `get_task` | 64,000 bytes, 1 task, 10 state records | Sections from the end of the task |
| `find_office` | 32,000 bytes, 10 offices | Offices from the end |

When a response is cut, `truncated` is `true`. Open `source_url` for the full page.
