// A USA.gov Life Events page becomes a life-event record: every card, in the page's own order (disposition 25).
import { type Doc, type Shell, linkUrl, norm, textOf } from "./html.ts";

export interface Card {
  title: string;
  summary: string | null;
  url: string;
}

export type MemberKind = "task" | "hub" | "other" | "unresolved";

export interface Child {
  title: string;
  summary: string | null;
  url: string;
  kind: MemberKind;
  task_id: string | null;
}
export interface Member {
  position: number;
  kind: MemberKind;
  title: string;
  summary: string | null;
  url: string;
  task_id: string | null;
  target_page_type: string | null;
  children: Child[];
}
export interface LifeEventRecord {
  id: string;
  record_type: "life_event";
  title: string;
  summary: string | null;
  members: Member[];
  task_ids: string[];
  search_terms: string[];
  source_url: string;
  source_name: string;
  source_last_updated: string | null;
  last_checked: string;
}

function cardsIn($: Doc, selector: string, pageUrl: string): Card[] {
  const out: Card[] = [];
  for (const li of $(selector).toArray()) {
    const a = $(li).is("a") ? $(li) : $(li).find("a").first();
    const url = linkUrl(a.attr("href"), pageUrl);
    const heading = $(li).find(".usa-card__heading").first();
    const title = norm((heading.length ? heading : a).text());
    const body = $(li).find(".usa-card__body").first();
    if (!url || !title) continue;
    out.push({ title, summary: body.length ? textOf($, body.get(0)!) || null : null, url });
  }
  return out;
}

/** The cards of a Life Events page, in page order. */
export function lifeEventCards($: Doc, pageUrl: string): Card[] {
  return cardsIn($, "main .usagov-cards li.usa-card", pageUrl);
}

/** The links of a Navigation page, in page order. A life-event card that points at one becomes a hub. */
export function navigationCards($: Doc, pageUrl: string): Card[] {
  return cardsIn($, "main li.usagov-navpage-item", pageUrl);
}

/** What the crawl knows about a card's target. */
export interface Target {
  /** The page's own data-pagetype; null when it states none. */
  page_type: string | null;
  /** The task ID, when the target became a task record. */
  task_id: string | null;
  /** For a Navigation page: its own cards. */
  nav_cards: Card[] | null;
}

export type Resolver = (url: string) => Target | null;

function kindOf(t: Target | null): MemberKind {
  if (!t) return "unresolved";
  if (t.page_type === "Standard Page" && t.task_id) return "task";
  if (t.page_type === "Navigation Page") return "hub";
  return "other";
}

export function buildLifeEvent(shell: Shell, cards: Card[], url: string, lastChecked: string, resolve: Resolver, sourceName: string): LifeEventRecord {
  if (!shell.title) throw new Error("life-event page has no h1");
  if (!cards.length) throw new Error("life-event page has no cards");
  const members: Member[] = cards.map((c, i) => {
    const t = resolve(c.url);
    const kind = kindOf(t);
    const children: Child[] =
      kind === "hub"
        ? (t!.nav_cards ?? []).map((n) => {
            const ct = resolve(n.url);
            const ck = kindOf(ct);
            return { title: n.title, summary: n.summary, url: n.url, kind: ck, task_id: ck === "task" ? ct!.task_id : null };
          })
        : [];
    return {
      position: i + 1,
      kind,
      title: c.title,
      summary: c.summary,
      url: c.url,
      task_id: kind === "task" ? t!.task_id : null,
      target_page_type: t ? t.page_type : null,
      children,
    };
  });
  const task_ids: string[] = [];
  for (const m of members) {
    const ids = m.kind === "task" ? [m.task_id!] : m.children.filter((c) => c.kind === "task").map((c) => c.task_id!);
    for (const id of ids) if (!task_ids.includes(id)) task_ids.push(id);
  }
  const search_terms: string[] = [];
  for (const term of [shell.title, ...cards.map((c) => c.title)]) {
    const t = term.toLowerCase();
    if (t && !search_terms.includes(t)) search_terms.push(t);
  }
  return {
    id: new URL(url).pathname.replace(/^\//, ""),
    record_type: "life_event",
    title: shell.title,
    summary: shell.summary,
    members,
    task_ids,
    search_terms,
    source_url: url,
    source_name: sourceName,
    source_last_updated: shell.last_updated,
    last_checked: lastChecked,
  };
}
