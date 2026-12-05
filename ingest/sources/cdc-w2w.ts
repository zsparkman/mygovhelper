// CDC/NCHS "Where to Write for Vital Records" (roster source cdc-w2w, admitted at P0 under PREAUTH P1).
// The index page links one page per state or territory. A state page has one section per event (Birth, Death,
// Marriage, Divorce); a section holds one or more events, separated by a rule. This parser reads the labeled
// facts of each event (cost, address) and the phone numbers and links in it. It never returns the Remarks text:
// a state's paragraphs are not stored (disposition 22).
import { type AnyNode, type Doc, type Element, linkUrl, norm, parseUsDate } from "../src/html.ts";

export const CDC_INDEX_URL = "https://www.cdc.gov/nchs/w2w/index.htm";

export interface IndexLink {
  text: string;
  url: string;
}

/**
 * The state and territory links of the index page: the links under the page's single-letter headings (A, C, D, ...).
 * Links in the intro text sit in a block with no letter heading and are not state pages.
 */
export function parseCdcIndex($: Doc, url: string): IndexLink[] {
  const out: IndexLink[] = [];
  const seen = new Set<string>();
  for (const block of $("main .cdc-textblock").toArray()) {
    const letters = $(block)
      .find("h2")
      .toArray()
      .filter((h) => /^[A-Z]$/.test(norm($(h).text())));
    if (!letters.length) continue;
    for (const a of $(block).find("a").toArray()) {
      const href = linkUrl(a.attribs.href, url);
      const text = norm($(a).text());
      if (!href || !text || seen.has(href)) continue;
      seen.add(href);
      out.push({ text, url: href });
    }
  }
  return out;
}

export interface CdcEvent {
  /** The event line as stated, for example "Marriage (State)". */
  event: string | null;
  /** The label and value of the cost line, as stated. */
  cost: { label: string; text: string } | null;
  /** The address block, one entry per line of the page. Null when the page gives no line. */
  address: string[] | null;
  /** Phone numbers found in the event's text, as stated, in order, without repeats. A number the text calls a fax is left out. */
  phones: string[];
  links: { label: string; url: string }[];
}

export interface CdcSection {
  heading: string;
  events: CdcEvent[];
}

export interface CdcStatePage {
  title: string | null;
  /** The page's cdc:last_updated meta value as YYYY-MM-DD, or null. */
  last_updated: string | null;
  sections: CdcSection[];
}

const PHONE = /(?:\+?1[ .-]?)?\(?\b\d{3}\)?[ .-]\s?\d{3}[.-]\d{4}\b/g;

function linesOf(p: Element, skip: Element | null): string[] {
  const parts: string[] = [];
  const walk = (n: AnyNode) => {
    if (n === skip) return;
    if (n.type === "text") parts.push(n.data.replace(/\n/g, " "));
    else if (n.type === "tag" && n.name === "br") parts.push("\n");
    else if (n.type === "tag" && n.name !== "script" && n.name !== "style") for (const c of n.children) walk(c);
  };
  walk(p);
  return parts.join("").split("\n").map(norm).filter(Boolean);
}

export function phonesIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PHONE)) {
    const before = text.slice(Math.max(0, m.index - 16), m.index);
    if (/fax/i.test(before)) continue;
    const number = m[0].trim();
    if (!out.includes(number)) out.push(number);
  }
  return out;
}

/**
 * A link's address without a text-fragment directive ("#:~:text=..."). The directive tells a browser which words
 * to highlight; it is not part of the page's address, and a link that repeats it is not a valid URI.
 * Everything before the directive is stored exactly as the page states it.
 */
export function documentAddress(href: string | null): string | null {
  if (href === null) return null;
  const at = href.indexOf("#:~:");
  return at === -1 ? href : href.slice(0, at);
}

function parseEvent($: Doc, nodes: Element[], url: string): CdcEvent {
  const ev: CdcEvent = { event: null, cost: null, address: null, phones: [], links: [] };
  const text: string[] = [];
  for (const node of nodes) {
    text.push(norm($(node).text()));
    for (const a of $(node).find("a").toArray()) {
      const href = documentAddress(linkUrl(a.attribs.href, url));
      const label = norm($(a).text());
      if (href && label && !ev.links.some((l) => l.url === href && l.label === label)) ev.links.push({ label, url: href });
    }
    if (node.name !== "p") continue;
    const strong = $(node).children("strong").first().get(0) ?? null;
    // A labeled line starts with its label in bold and a colon: "Cost of copy:", "Address:".
    const first = node.children.find((c) => c.type !== "text" || norm(c.data) !== "");
    if (!strong || first !== strong) continue;
    const label = norm($(strong).text());
    if (!/:$/.test(label)) continue;
    const name = label.replace(/\s*:$/, "");
    const lines = linesOf(node, strong);
    const value = norm(lines.join(" "));
    if (/^event$/i.test(name)) ev.event ??= value || null;
    else if (/^cost of copy$/i.test(name)) ev.cost ??= value ? { label: name, text: value } : null;
    else if (/^address$/i.test(name)) ev.address ??= lines.length ? lines : null;
  }
  ev.phones = phonesIn(text.join(" "));
  return ev;
}

export function parseCdcState($: Doc, url: string): CdcStatePage {
  const lu = $('meta[property="cdc:last_updated"]').first().attr("content");
  const sections: CdcSection[] = [];
  for (const block of $("main .cdc-textblock").toArray()) {
    const h2 = $(block).children("h2").first();
    if (!h2.length) continue;
    const events: Element[][] = [[]];
    for (const node of $(block).children().toArray()) {
      if (node === h2.get(0)) continue;
      if (node.name === "hr") events.push([]);
      else events[events.length - 1]!.push(node);
    }
    sections.push({ heading: norm(h2.text()), events: events.filter((e) => e.length).map((e) => parseEvent($, e, url)) });
  }
  return { title: norm($("h1").first().text()) || null, last_updated: lu ? parseUsDate(lu) : null, sections };
}
