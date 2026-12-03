// A USA.gov Standard page becomes a task record. The page's own headings and lists become sections[].
// A named field points at a section only when its heading matches the frozen pattern in mapping.json (CONFIG D6).
import { type AnyNode, type Doc, type Element, type Shell, linkUrl, norm, textOf } from "./html.ts";
import type { Mapping } from "./mapping.ts";

export interface Link {
  text: string;
  url: string;
}
export interface Item {
  kind: "paragraph" | "bullet" | "numbered" | "table_header" | "table_row" | "notice";
  text: string;
  depth?: number;
}
export interface Section {
  heading: string | null;
  level: number;
  container: "body" | "accordion";
  items: Item[];
  links: Link[];
}
export interface Related {
  title: string;
  url: string;
  summary: string | null;
}
export interface StateRoute {
  text: string;
  url: string;
  kind: "rostered_source" | "usa_gov_state_directory" | "state_link_text";
  source_id: string | null;
  section_index: number;
}
export interface SectionRef {
  section_indexes: number[];
}
export interface TaskRecord {
  id: string;
  record_type: "task";
  title: string;
  summary: string | null;
  page_type: "Standard Page";
  topics: string[];
  who_qualifies: SectionRef | null;
  steps: SectionRef | null;
  documents_needed: SectionRef | null;
  cost: SectionRef | null;
  time: SectionRef | null;
  where_to_do_it: SectionRef | null;
  responsible_agency: { agency_id: string; name: string }[] | null;
  sections: Section[];
  related: Related[];
  varies_by_state: boolean;
  varies_by_state_basis: ("state_link" | "state_text")[];
  state_routing: StateRoute[];
  source_url: string;
  source_name: string;
  source_last_updated: string | null;
  last_checked: string;
}

export interface ParsedBody {
  sections: Section[];
  related: Related[];
  /** Elements the page holds that carry no text this parser keeps: counted for the crawl report, never guessed at. */
  uncaptured: string[];
}

const HEADING = /^h([2-6])$/;
const SKIP = new Set(["script", "style", "noscript", "svg", "template", "link", "meta"]);
const UNCAPTURED = new Set(["iframe", "form", "select", "input", "textarea", "video", "audio", "object", "embed", "canvas"]);
// Elements that only group other blocks. Anything else that holds text directly is treated as one paragraph.
const CONTAINERS = new Set(["div", "section", "article", "main", "aside", "header", "footer", "figure", "blockquote", "details", "center", "span", "strong", "em", "b", "i", "a", "font", "u"]);
const BLOCKS = "p,ul,ol,table,h1,h2,h3,h4,h5,h6,div,section,article,blockquote,dl,figure,details,pre,hr,iframe,form";

const hasClass = (el: Element, name: string) => (el.attribs.class ?? "").split(/\s+/).includes(name);

export function parseBody($: Doc, root: Element, pageUrl: string): ParsedBody {
  const sections: Section[] = [];
  const related: Related[] = [];
  const uncaptured: string[] = [];
  let current: Section | null = null;

  const open = (heading: string | null, level: number, container: Section["container"]): Section => {
    current = { heading, level, container, items: [], links: [] };
    sections.push(current);
    return current;
  };
  const here = (): Section => current ?? open(null, 2, "body");

  const addLinks = (node: AnyNode, skip?: (el: Element) => boolean) => {
    const walk = (n: AnyNode) => {
      if (n.type !== "tag") return;
      if (skip && skip(n)) return;
      if (n.name === "a") {
        const url = linkUrl(n.attribs.href, pageUrl);
        const text = textOf($, n);
        if (url && text) here().links.push({ text, url });
      }
      for (const c of n.children) walk(c);
    };
    walk(node);
  };

  const addItem = (kind: Item["kind"], node: AnyNode, depth?: number, skip?: (el: Element) => boolean) => {
    const text = textOf($, node, skip);
    if (text) here().items.push(depth === undefined ? { kind, text } : { kind, text, depth });
    addLinks(node, skip);
  };

  const list = (el: Element, depth: number) => {
    const kind = el.name === "ol" ? "numbered" : "bullet";
    for (const li of el.children) {
      if (li.type !== "tag") continue;
      if (li.name !== "li") {
        walk(li);
        continue;
      }
      const nested = (n: Element) => n !== li && (n.name === "ul" || n.name === "ol");
      addItem(kind, li, Math.min(depth, 6), nested);
      const descend = (n: AnyNode) => {
        if (n.type !== "tag") return;
        if (n.name === "ul" || n.name === "ol") list(n, depth + 1);
        else for (const c of n.children) descend(c);
      };
      for (const c of li.children) descend(c);
    }
  };

  const table = (el: Element) => {
    for (const tr of $(el).find("tr").toArray()) {
      if ($(tr).closest("table").get(0) !== el) continue;
      const cells = $(tr).children("th,td").toArray();
      if (!cells.length) continue;
      const text = cells.map((c) => textOf($, c)).join(" | ");
      const header = $(tr).parent("thead").length > 0 || cells.every((c) => c.name === "th");
      if (norm(text.replace(/\|/g, ""))) here().items.push({ kind: header ? "table_header" : "table_row", text });
      for (const c of cells) addLinks(c);
    }
    const caption = $(el).children("caption").first();
    if (caption.length) addItem("paragraph", caption.get(0)!);
  };

  const accordion = (el: Element) => {
    const before: Section | null = current;
    let inside = false;
    for (const child of el.children) {
      if (child.type !== "tag") continue;
      const m = HEADING.exec(child.name);
      if (m && hasClass(child, "usa-accordion__heading")) {
        open(textOf($, child) || null, Number(m[1]), "accordion");
        inside = true;
      } else if (inside) {
        walk(child);
      } else {
        walk(child);
      }
    }
    // Content after an accordion is not part of its last panel: it starts a section with no heading.
    if (inside) current = null;
    else current = before;
  };

  const cards = (el: Element) => {
    for (const card of $(el).find(".usa-card").toArray()) {
      const a = $(card).find(".usa-card__heading a, a.card-link").first();
      const heading = $(card).find(".usa-card__heading").first();
      const title = norm((a.length ? a : heading).text());
      const url = linkUrl((a.length ? a : $(card).find("a").first()).attr("href"), pageUrl);
      const body = $(card).find(".usa-card__body").first();
      if (title && url) related.push({ title, url, summary: body.length ? textOf($, body.get(0)!) || null : null });
    }
  };

  const alert = (el: Element) => {
    addItem("notice", el);
  };

  function walk(n: AnyNode): void {
    if (n.type === "text") {
      const text = norm(n.data);
      if (text) here().items.push({ kind: "paragraph", text });
      return;
    }
    if (n.type !== "tag") return;
    const name = n.name;
    if (SKIP.has(name)) return;
    if (UNCAPTURED.has(name)) {
      uncaptured.push(name);
      return;
    }
    if (hasClass(n, "usa-intro")) return; // the summary; readShell holds it
    if (hasClass(n, "paragraph--type--uswds-card-group-flag") || hasClass(n, "usa-card-group")) return cards(n);
    if (hasClass(n, "usa-alert")) return alert(n);
    if (hasClass(n, "usa-accordion")) return accordion(n);
    const h = HEADING.exec(name);
    if (h) {
      open(textOf($, n) || null, Number(h[1]), "body");
      addLinks(n);
      return;
    }
    if (name === "h1") return;
    if (name === "ul" || name === "ol") return list(n, 1);
    if (name === "table") return table(n);
    if (name === "dl") {
      for (const c of $(n).children("dt,dd").toArray()) addItem("paragraph", c);
      return;
    }
    if (name === "img" || name === "hr" || name === "br" || name === "picture") return;
    if (name === "p" || name === "pre" || name === "address" || name === "figcaption" || name === "summary") {
      if ($(n).find(BLOCKS).length && name !== "p") {
        for (const c of n.children) walk(c);
        return;
      }
      for (const u of $(n).find([...UNCAPTURED].join(",")).toArray()) uncaptured.push(u.name);
      return addItem("paragraph", n);
    }
    if (CONTAINERS.has(name)) {
      // An inline wrapper or a div that holds only inline content is one paragraph.
      if (!$(n).find(BLOCKS).length && !$(n).find(".usa-alert,.usa-accordion,.usa-card-group").length) {
        for (const u of $(n).find([...UNCAPTURED].join(",")).toArray()) uncaptured.push(u.name);
        return addItem("paragraph", n);
      }
      for (const c of n.children) walk(c);
      return;
    }
    // Unknown element: keep its text rather than drop it (disposition 5).
    if ($(n).find(BLOCKS).length) for (const c of n.children) walk(c);
    else addItem("paragraph", n);
  }

  for (const c of root.children) walk(c);
  return { sections, related, uncaptured };
}

export function mapFields(sections: Section[], mapping: Mapping): Record<string, SectionRef | null> {
  const out: Record<string, SectionRef | null> = {};
  for (const [field, patterns] of Object.entries(mapping.task_field_heading_patterns)) {
    const res = patterns.map((p) => new RegExp(p, "i"));
    const idx = sections.map((s, i) => (s.heading && res.some((r) => r.test(s.heading!)) ? i : -1)).filter((i) => i >= 0);
    out[field] = idx.length ? { section_indexes: idx } : null;
  }
  return out;
}

export function stateRouting(sections: Section[], mapping: Mapping): { routes: StateRoute[]; text: boolean } {
  const sr = mapping.state_routing;
  const dir = new RegExp(sr.usa_gov_directory_path_pattern);
  const linkRes = sr.link_text_patterns.map((p) => new RegExp(p, "i"));
  const itemRes = sr.item_text_patterns.map((p) => new RegExp(p, "i"));
  const bare = (u: string) => u.replace(/#.*$/, "").replace(/\/$/, "");
  const routes: StateRoute[] = [];
  let text = false;
  sections.forEach((s, section_index) => {
    for (const l of s.links) {
      const rostered = sr.rostered_source_urls.find((r) => bare(r.url) === bare(l.url));
      let path: string | null = null;
      try {
        const u = new URL(l.url);
        if (u.host === "www.usa.gov" || u.host === "usa.gov") path = u.pathname;
      } catch {
        path = null;
      }
      if (rostered) routes.push({ text: l.text, url: l.url, kind: "rostered_source", source_id: rostered.id, section_index });
      else if (path !== null && dir.test(path)) routes.push({ text: l.text, url: l.url, kind: "usa_gov_state_directory", source_id: null, section_index });
      else if (linkRes.some((r) => r.test(l.text))) routes.push({ text: l.text, url: l.url, kind: "state_link_text", source_id: null, section_index });
    }
    if (s.items.some((it) => itemRes.some((r) => r.test(it.text)))) text = true;
  });
  return { routes, text };
}

export interface TaskParse {
  record: TaskRecord;
  uncaptured: string[];
}

/** Build the task record. responsible_agency is filled later, when every agency record is known. */
export function parseTask($: Doc, shell: Shell, url: string, lastChecked: string, mapping: Mapping, sourceName: string): TaskParse {
  const id = new URL(url).pathname.replace(/^\//, "");
  if (!shell.title) throw new Error("task page has no h1");
  const root = $("#block-usagov-content").get(0);
  if (!root) throw new Error("task page has no #block-usagov-content");
  const { sections, related, uncaptured } = parseBody($, root, url);
  const fields = mapFields(sections, mapping);
  const { routes, text } = stateRouting(sections, mapping);
  const basis: TaskRecord["varies_by_state_basis"] = [];
  if (routes.length) basis.push("state_link");
  if (text) basis.push("state_text");
  const record: TaskRecord = {
    id,
    record_type: "task",
    title: shell.title,
    summary: shell.summary,
    page_type: "Standard Page",
    topics: shell.topics,
    who_qualifies: fields.who_qualifies ?? null,
    steps: fields.steps ?? null,
    documents_needed: fields.documents_needed ?? null,
    cost: fields.cost ?? null,
    time: fields.time ?? null,
    where_to_do_it: fields.where_to_do_it ?? null,
    responsible_agency: null,
    sections,
    related,
    varies_by_state: basis.length > 0,
    varies_by_state_basis: basis,
    state_routing: routes,
    source_url: url,
    source_name: sourceName,
    source_last_updated: shell.last_updated,
    last_checked: lastChecked,
  };
  return { record, uncaptured };
}

/** mapping.json responsible_agency rule: agencies whose website host a section link points at, in first-appearance order. */
export function responsibleAgencies(sections: Section[], agencies: { id: string; name: string; website: { url: string } | null }[]): { agency_id: string; name: string }[] | null {
  const bareHost = (u: string): string | null => {
    try {
      return new URL(u).host.toLowerCase().replace(/^www\./, "");
    } catch {
      return null;
    }
  };
  const byHost = new Map<string, { agency_id: string; name: string }[]>();
  for (const a of agencies) {
    const h = a.website ? bareHost(a.website.url) : null;
    if (!h) continue;
    if (!byHost.has(h)) byHost.set(h, []);
    byHost.get(h)!.push({ agency_id: a.id, name: a.name });
  }
  const out: { agency_id: string; name: string }[] = [];
  const seen = new Set<string>();
  for (const s of sections) {
    for (const l of s.links) {
      const h = bareHost(l.url);
      if (!h || seen.has(h)) continue;
      seen.add(h);
      for (const a of byHost.get(h) ?? []) out.push(a);
    }
  }
  return out.length ? out : null;
}
