// Parse every recon sample the way the build does, without a cache. Shared by the tests and update-expected.ts.
import { load, readShell, type Shell } from "../ingest/src/html.ts";
import { loadMapping } from "../ingest/src/mapping.ts";
import { type AgencyRecord, isAgencyPage, parseAgency } from "../ingest/src/parse-agency.ts";
import { type Card, type LifeEventRecord, type Target, buildLifeEvent, lifeEventCards, navigationCards } from "../ingest/src/parse-life-event.ts";
import { type TaskRecord, parseTask, responsibleAgencies } from "../ingest/src/parse-task.ts";
import { fixtureText, index } from "./helpers.ts";

export interface Parsed {
  tasks: TaskRecord[];
  agencies: AgencyRecord[];
  life_events: LifeEventRecord[];
  uncaptured: Record<string, string[]>;
  page_types: Record<string, string | null>;
}

/** taskFilter limits which Standard pages count as fetched; the contract fixtures hold 10 of the 18 samples. */
export function parseSamples(taskFilter: (id: string) => boolean = () => true, agencyFilter: (id: string) => boolean = () => true): Parsed {
  const mapping = loadMapping();
  const pages: { url: string; time: string; shell: Shell; $: ReturnType<typeof load> }[] = [];
  for (const [url, s] of Object.entries(index)) {
    if (!s.file.endsWith(".html")) continue;
    const $ = load(fixtureText(s.file));
    pages.push({ url, time: s.time, shell: readShell($), $ });
  }
  const agencies = pages.filter((p) => isAgencyPage(p.$, p.url)).map((p) => parseAgency(p.$, p.shell, p.url, p.time, "USA.gov")).filter((a) => agencyFilter(a.id));
  const tasks: TaskRecord[] = [];
  const uncaptured: Record<string, string[]> = {};
  const targets = new Map<string, Target>();
  const cards = new Map<string, Card[]>();
  const page_types: Record<string, string | null> = {};
  for (const p of pages) {
    page_types[p.url] = p.shell.page_type;
    let task: TaskRecord | null = null;
    if (p.shell.page_type === "Standard Page") {
      const id = new URL(p.url).pathname.slice(1);
      if (!taskFilter(id)) continue;
      const parsed = parseTask(p.$, p.shell, p.url, p.time, mapping, "USA.gov");
      parsed.record.responsible_agency = responsibleAgencies(parsed.record.sections, agencies);
      task = parsed.record;
      tasks.push(task);
      if (parsed.uncaptured.length) uncaptured[id] = parsed.uncaptured;
    }
    if (p.shell.page_type === "Navigation Page") cards.set(p.url, navigationCards(p.$, p.url));
    targets.set(p.url, { page_type: p.shell.page_type, task_id: task ? task.id : null, nav_cards: cards.get(p.url) ?? null });
  }
  const life_events = pages
    .filter((p) => p.shell.page_type === "Life Events")
    .map((p) => buildLifeEvent(p.shell, lifeEventCards(p.$, p.url), p.url, p.time, (u) => targets.get(u) ?? null, "USA.gov"));
  return { tasks, agencies, life_events, uncaptured, page_types };
}
