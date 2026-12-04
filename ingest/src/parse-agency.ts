// A USA.gov /agencies/ page becomes a federal agency record, field by named field. Every field is optional
// in the source; a labeled block no named field covers goes to other_fields[] (disposition 5).
import { type AnyNode, type Doc, type Element, type Shell, linkUrl, norm, textOf } from "./html.ts";

/** The address fields the contract's address object has a place for. */
const ADDRESS_HELD = ["street-1", "street-2", "city", "state-abbr", "zip"];
/**
 * Every `field--name-field-*` class this parser has a rule for. agency-check.ts fails the build and the tests
 * on a class that is not listed here, so a new field on the source cannot be dropped without anyone seeing it.
 */
export const HANDLED_FIELD_CLASSES: readonly string[] = ["website", "contact-link", "email", "offices-near-you", "popular-services", ...ADDRESS_HELD, "street-3"];
const FIELD_CLASS = /(?:^|\s)field--name-field-([a-z0-9-]+)/;

/** The `field--name-field-*` classes inside a node, in document order, repeats kept. */
export function fieldClasses($: Doc, scope: AnyNode): string[] {
  return $(scope)
    .find("[class*='field--name-field-']")
    .toArray()
    .map((el) => FIELD_CLASS.exec(el.attribs.class ?? "")?.[1])
    .filter((c): c is string => Boolean(c));
}

/** A block's text without its heading, one line of text per line of the page (the page breaks lines with <br>). */
function linesOf(block: Element): string | null {
  const parts: string[] = [];
  const walk = (n: AnyNode) => {
    if (n.type === "text") parts.push(n.data.replace(/\n/g, " "));
    else if (n.type === "tag" && n.name === "br") parts.push("\n");
    else if (n.type === "tag" && !/^(h[1-6]|script|style)$/.test(n.name)) for (const c of n.children) walk(c);
  };
  walk(block);
  return parts.join("").split("\n").map(norm).filter(Boolean).join("\n") || null;
}

export interface TextLink {
  text: string;
  url: string;
}
export interface AgencyRecord {
  id: string;
  record_type: "agency";
  kind: "federal_agency" | "state_office";
  name: string;
  acronym: string | null;
  description: string | null;
  jurisdiction: string | null;
  office_type: string | null;
  website: TextLink | null;
  contact_url: string | null;
  phones: { label: string; number: string }[];
  office_locator_links: TextLink[];
  address: { street_1: string | null; street_2: string | null; city: string | null; state: string | null; zip: string | null } | null;
  popular_services: TextLink[];
  other_fields: { label: string; text: string | null; links: TextLink[] }[];
  source_url: string;
  source_name: string;
  source_last_updated: string | null;
  last_checked: string;
}

export const isAgencyPage = ($: Doc, url: string): boolean =>
  new URL(url).pathname.startsWith("/agencies/") && $("#Federal-Directory-Table").length > 0;

export function parseAgency($: Doc, shell: Shell, url: string, lastChecked: string, sourceName: string): AgencyRecord {
  const id = new URL(url).pathname.replace(/^\/agencies\//, "");
  const h1 = $("h1").first();
  const span = h1.children("span").first();
  const full = norm(h1.text());
  const name = norm(span.length ? span.text() : full) || full;
  if (!name) throw new Error("agency page has no h1");
  const rest = norm(full.startsWith(name) ? full.slice(name.length) : "");
  const acr = /^\((.+)\)$/.exec(rest);

  const links = (scope: Element): TextLink[] =>
    $(scope)
      .find("a")
      .toArray()
      .map((a) => ({ text: norm($(a).text()), url: linkUrl(a.attribs.href, url) }))
      .filter((l): l is TextLink => Boolean(l.text && l.url));

  const record: AgencyRecord = {
    id,
    record_type: "agency",
    kind: "federal_agency",
    name,
    acronym: acr ? acr[1]! : null,
    description: shell.summary,
    jurisdiction: null,
    office_type: null,
    website: null,
    contact_url: null,
    phones: [],
    office_locator_links: [],
    address: null,
    popular_services: [],
    other_fields: [],
    source_url: url,
    source_name: sourceName,
    source_last_updated: shell.last_updated,
    last_checked: lastChecked,
  };

  const field = (block: Element, name: string) => {
    const el = $(block).find(`.field--name-field-${name}`).first();
    return el.length ? norm(el.text()) || null : null;
  };
  const other = (block: Element, label: string) => {
    const text = textOf($, block, (el) => /^h[1-6]$/.test(el.name)) || null;
    record.other_fields.push({ label, text, links: links(block) });
  };

  // website and contact_url hold one link each. A block with more keeps the rest here, under the page's own label.
  const extra = (block: Element, label: string, blockLinks: TextLink[]) => {
    if (blockLinks.length === 0) other(block, label);
    else if (blockLinks.length > 1) record.other_fields.push({ label, text: null, links: blockLinks.slice(1) });
  };

  for (const block of $("#Federal-Directory-Table").children("div").toArray()) {
    const heading = $(block).children("h1,h2,h3,h4,h5,h6").first();
    const label = norm(heading.text());
    const has = (name: string) => $(block).find(`.field--name-field-${name}`).length > 0;
    const blockLinks = links(block);
    const phones = $(block).find(".phoneNumberField").toArray();
    if (!label) {
      if (norm($(block).text())) other(block, "(no label)");
      continue;
    }
    if (has("website") && !record.website) {
      record.website = blockLinks[0] ?? null;
      extra(block, label, blockLinks);
    } else if (has("contact-link") && !record.contact_url) {
      record.contact_url = blockLinks[0]?.url ?? null;
      extra(block, label, blockLinks);
    } else if (phones.length) {
      for (const p of phones) {
        const number = norm($(p).text());
        if (number) record.phones.push({ label, number });
      }
    } else if (has("offices-near-you")) {
      record.office_locator_links.push(...blockLinks);
    } else if (has("popular-services")) {
      record.popular_services.push(...blockLinks);
    } else if (ADDRESS_HELD.some(has) && !record.address) {
      const city = field(block, "city");
      record.address = {
        street_1: field(block, "street-1"),
        street_2: field(block, "street-2"),
        city: city ? city.replace(/,\s*$/, "") || null : null,
        state: field(block, "state-abbr"),
        zip: field(block, "zip"),
      };
      // The contract's address has two street lines. When the block states a field the address object has no
      // place for (a third street line), every line of the block is also kept here, in the page's order and
      // under the page's own label, so no line of the address is dropped (disposition 5).
      if (fieldClasses($, block).some((c) => !ADDRESS_HELD.includes(c))) record.other_fields.push({ label, text: linesOf(block), links: blockLinks });
    } else {
      other(block, label);
    }
  }
  return record;
}
