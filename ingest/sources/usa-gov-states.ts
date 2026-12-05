// A USA.gov /states/ page becomes state office records: one per office the page lists, field by named field.
// Commitment C-1: a state office is an agency record of kind state_office, with a null description and no
// other_fields, so it holds names, links, phone numbers, and an address only (disposition 22).
import { type Doc, type Element, type Shell, linkUrl, norm } from "../src/html.ts";
import type { AgencyRecord } from "../src/parse-agency.ts";

const FIELD_CLASS = /(?:^|\s)field--name-field-([a-z0-9-]+)/;
/** Address fields the contract's address object has a place for. */
const ADDRESS_HELD: Record<string, "street_1" | "street_2" | "city" | "state" | "zip"> = {
  "street-1": "street_1",
  "street-2": "street_2",
  city: "city",
  "state-abbr": "state",
  zip: "zip",
};
/** Fields that belong to the governor's record and are not offices of their own. */
const GOVERNOR_PARTS = new Set(["governor-contact", ...Object.keys(ADDRESS_HELD), "street-3"]);

export interface StatePage {
  offices: AgencyRecord[];
  /** Every field class on the page, with how many elements carry it. */
  fields: Record<string, number>;
  /** Text the page states and the contract has no field for. Counted and reported, never dropped silently. */
  unheld: { field: string; text: string }[];
  /** A field the parser has no rule for, or a field outside the block it belongs to. The build fails on these. */
  problems: string[];
}

export const isStatePage = ($: Doc, url: string): boolean => new URL(url).pathname.startsWith("/states/") && $("#State-Directory-Table").length > 0;

export const stateSlug = (url: string): string => new URL(url).pathname.replace(/^\/states\//, "").replace(/\/+$/, "");

export function parseStatePage($: Doc, shell: Shell, url: string, lastChecked: string, sourceName: string, jurisdiction: string): StatePage {
  const slug = stateSlug(url);
  const table = $("#State-Directory-Table").first();
  const out: StatePage = { offices: [], fields: {}, unheld: [], problems: [] };
  const byType = new Map<string, AgencyRecord>();

  const office = (type: string, el: Element): AgencyRecord | null => {
    const a = $(el).is("a") ? $(el) : $(el).find("a").first();
    const name = norm(a.length ? a.text() : $(el).text());
    const href = a.length ? linkUrl(a.attr("href"), url) : null;
    if (!name) {
      out.problems.push(`field ${type}: no text`);
      return null;
    }
    if (byType.has(type)) {
      out.problems.push(`field ${type}: stated more than once; the first is kept`);
      return null;
    }
    const r: AgencyRecord = {
      id: `states/${slug}/${type}`,
      record_type: "agency",
      kind: "state_office",
      name,
      acronym: null,
      description: null,
      jurisdiction,
      office_type: type,
      website: href ? { text: name, url: href } : null,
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
    byType.set(type, r);
    out.offices.push(r);
    return r;
  };

  const els = table
    .find("[class*='field--name-field-']")
    .toArray()
    .map((el) => ({ el, field: FIELD_CLASS.exec(el.attribs.class ?? "")?.[1] }))
    .filter((x): x is { el: Element; field: string } => Boolean(x.field));
  for (const { field } of els) out.fields[field] = (out.fields[field] ?? 0) + 1;

  // Offices first, in page order, so the governor's record exists before its parts are read.
  for (const { el, field } of els) if (!GOVERNOR_PARTS.has(field)) office(field, el);

  const governor = byType.get("governor") ?? null;
  const govEl = els.find((x) => x.field === "governor")?.el;
  const govBlock = govEl ? $(govEl).closest("div").get(0) : undefined;
  const inGovBlock = (el: Element): boolean => Boolean(govBlock && $.contains(govBlock, el));

  const address: NonNullable<AgencyRecord["address"]> = { street_1: null, street_2: null, city: null, state: null, zip: null };
  let hasAddress = false;
  for (const { el, field } of els) {
    if (!GOVERNOR_PARTS.has(field)) continue;
    const text = norm($(el).text());
    if (!governor || !inGovBlock(el)) {
      out.problems.push(`field ${field}: outside the governor block`);
      continue;
    }
    if (field === "governor-contact") {
      const href = linkUrl($(el).find("a").first().attr("href"), url);
      if (!href) out.problems.push("field governor-contact: no link");
      else if (governor.contact_url) out.problems.push("field governor-contact: stated more than once; the first is kept");
      else governor.contact_url = href;
    } else if (field === "street-3") {
      if (text) out.unheld.push({ field, text });
    } else if (text) {
      const key = ADDRESS_HELD[field]!;
      if (address[key] !== null) out.problems.push(`field ${field}: stated more than once; the first is kept`);
      else {
        address[key] = text;
        hasAddress = true;
      }
    }
  }
  if (governor && hasAddress) governor.address = address;

  // Phone numbers sit in a labeled block ("Phone:") that carries no field class.
  for (const p of table.find(".phoneNumberField").toArray()) {
    const number = norm($(p).text());
    if (!number) continue;
    // The label is the text of the block that holds the number: "Phone:". A page with several numbers lists
    // them in a <ul> inside that block, so the block is the nearest labeled ancestor, not always the parent.
    const block = $(p).closest(".usagov-dir-padding");
    const label = norm((block.length ? block : $(p).parent()).clone().children().remove().end().text()).replace(/:$/, "");
    if (!governor || !inGovBlock(p)) out.problems.push("phone number outside the governor block");
    else if (!label) out.problems.push("phone number with no label");
    else governor.phones.push({ label, number });
  }
  return out;
}
