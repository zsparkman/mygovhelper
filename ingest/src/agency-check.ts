// Page-to-record check for agency pages. It reads the page, not the parser's output path: every
// `field--name-field-*` element inside the agency block must have its text in the record, and every such class
// must be one the parser has a rule for. Address elements are checked field by field: each must equal the one
// field of the record the contract gives it. The build, `validate:dataset --verify-cache`, and the tests fail on it.
// A record-to-page check cannot see a dropped field; this one can.
import { type Doc, linkUrl, norm } from "./html.ts";
import { type AgencyRecord, HANDLED_FIELD_CLASSES } from "./parse-agency.ts";

const FIELD_CLASS = /(?:^|\s)field--name-field-([a-z0-9-]+)/;

export interface Finding {
  field: string;
  text: string;
}
export interface PageCheck {
  /** Field elements in the agency block, by class. */
  elements: Record<string, number>;
  /** Classes on the page that the parser has no rule for. */
  unhandled: string[];
  /** Text or link URLs the page states inside a field element and the record does not hold. */
  missing: Finding[];
  /**
   * Text the record does not hold word for word because the contract's field has a narrower form. Each entry
   * is counted in CRAWL_REPORT.md. Two forms exist, both pinned by the C-1 fixtures:
   *   contact-link  `contact_url` is a URL. The first Contact link's URL is held; its link text is not.
   *   city          `address.city` holds the city without the comma the page prints before the state.
   * Both are counted for every record they apply to: a copy of the text elsewhere in the record does not hide one.
   */
  contract_form: Finding[];
}

const strings = (v: unknown): string[] =>
  typeof v === "string" ? [norm(v)] : Array.isArray(v) ? v.flatMap(strings) : v !== null && typeof v === "object" ? Object.values(v).flatMap(strings) : [];

type Address = NonNullable<AgencyRecord["address"]>;
/** The address field classes and the one field of the contract's address object each must equal. */
const ADDRESS_FIELD: Record<string, keyof Address> = { "street-1": "street_1", "street-2": "street_2", city: "city", "state-abbr": "state", zip: "zip" };
const ADDRESS_CLASSES = [...Object.keys(ADDRESS_FIELD), "street-3"];

export function checkAgencyPage($: Doc, record: AgencyRecord): PageCheck {
  const held = strings(record);
  const holds = (text: string) => held.some((h) => h.includes(text));
  const out: PageCheck = { elements: {}, unhandled: [], missing: [], contract_form: [] };
  const blocks = $("#Federal-Directory-Table").children("div").toArray();
  const blockByElement = new Map<unknown, (typeof blocks)[number]>();
  for (const b of blocks) for (const e of $(b).find("[class*='field--name-field-']").addBack().toArray()) blockByElement.set(e, b);
  const labelOf = (block: (typeof blocks)[number]) => norm($(block).children("h1,h2,h3,h4,h5,h6").first().text());
  // The parser fills `address` from the first block that states an address field. A later block is kept in other_fields.
  const addressBlock = blocks.find((b) => Object.keys(ADDRESS_FIELD).some((c) => $(b).find(`.field--name-field-${c}`).length > 0)) ?? null;
  const entriesFor = (label: string) => record.other_fields.filter((f) => f.label === label && f.text !== null);

  for (const el of $("#Federal-Directory-Table [class*='field--name-field-']").toArray()) {
    const field = FIELD_CLASS.exec(el.attribs.class ?? "")?.[1];
    if (!field) continue;
    out.elements[field] = (out.elements[field] ?? 0) + 1;
    if (!HANDLED_FIELD_CLASSES.includes(field)) {
      if (!out.unhandled.includes(field)) out.unhandled.push(field);
      continue;
    }
    if (ADDRESS_CLASSES.includes(field)) {
      // Field-exact: an address element is held only by the one field the contract gives it, never by a
      // string that happens to contain it somewhere else in the record.
      const text = norm($(el).text());
      if (!text) continue;
      const block = blockByElement.get(el) ?? null;
      const label = block ? labelOf(block) : "";
      if (block !== addressBlock) {
        if (!entriesFor(label).some((f) => norm(f.text!).includes(text))) out.missing.push({ field, text });
      } else if (field === "street-3") {
        if (!entriesFor(label).some((f) => f.text!.split("\n").map(norm).includes(text))) out.missing.push({ field, text });
      } else {
        const want = norm(record.address?.[ADDRESS_FIELD[field]!] ?? "");
        if (field === "city" && /,$/.test(text)) {
          if (want && want === norm(text.replace(/,$/, ""))) out.contract_form.push({ field, text });
          else out.missing.push({ field, text });
        } else if (want !== text) out.missing.push({ field, text });
      }
      continue;
    }
    // Every piece of text in the element, one text node at a time, so a field with several links is checked link by link.
    const texts = $(el)
      .find("*")
      .addBack()
      .contents()
      .toArray()
      .filter((n) => n.type === "text")
      .map((n) => norm((n as { data: string }).data))
      .filter(Boolean);
    const links = $(el)
      .find("a")
      .toArray()
      .map((a) => ({ text: norm($(a).text()), url: linkUrl(a.attribs.href, record.source_url) }));
    for (const l of links) if (l.url && !held.includes(l.url)) out.missing.push({ field, text: l.url });
    // The first Contact link's text is never held by contact_url, whatever other string of the record happens to contain it.
    const firstContact = field === "contact-link" && links[0] && links[0].url !== null && links[0].url === record.contact_url ? links[0].text : null;
    let firstContactSeen = false;
    for (const text of texts) {
      if (firstContact !== null && text === firstContact && !firstContactSeen) {
        firstContactSeen = true;
        out.contract_form.push({ field, text });
      } else if (!holds(text)) out.missing.push({ field, text });
    }
  }
  return out;
}

export interface AgencyCensus {
  pages: number;
  elements: Record<string, number>;
  unhandled: { id: string; fields: string[] }[];
  missing: { id: string; field: string; text: string }[];
  /** Field class to the number of records where the contract's form holds less than the element's literal text. */
  contract_form: Record<string, number>;
}

export const emptyAgencyCensus = (): AgencyCensus => ({ pages: 0, elements: {}, unhandled: [], missing: [], contract_form: {} });

export function addToCensus(census: AgencyCensus, id: string, check: PageCheck): void {
  census.pages++;
  for (const [k, n] of Object.entries(check.elements)) census.elements[k] = (census.elements[k] ?? 0) + n;
  if (check.unhandled.length) census.unhandled.push({ id, fields: check.unhandled });
  for (const m of check.missing) census.missing.push({ id, ...m });
  for (const f of new Set(check.contract_form.map((c) => c.field))) census.contract_form[f] = (census.contract_form[f] ?? 0) + 1;
}

/** One line per problem. Empty when every field element has a parser rule and no text is missing. Contract forms are counted, not listed here. */
export function censusProblems(census: AgencyCensus): string[] {
  return [
    ...census.unhandled.map((u) => `agency ${u.id}: the page has field class(es) the parser does not handle: ${u.fields.join(", ")}`),
    ...census.missing.map((m) => `agency ${m.id}: ${m.field} states ${JSON.stringify(m.text)} and the record does not hold it`),
  ];
}
