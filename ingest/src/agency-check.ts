// Page-to-record check for agency pages. It reads the page, not the parser's output path: every
// `field--name-field-*` element inside the agency block must have its text in the record, and every such class
// must be one the parser has a rule for. The build, `validate:dataset --verify-cache`, and the tests fail on it.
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
   */
  contract_form: Finding[];
}

const strings = (v: unknown): string[] =>
  typeof v === "string" ? [norm(v)] : Array.isArray(v) ? v.flatMap(strings) : v !== null && typeof v === "object" ? Object.values(v).flatMap(strings) : [];

export function checkAgencyPage($: Doc, record: AgencyRecord): PageCheck {
  const held = strings(record);
  const holds = (text: string) => held.some((h) => h.includes(text));
  const out: PageCheck = { elements: {}, unhandled: [], missing: [], contract_form: [] };
  for (const el of $("#Federal-Directory-Table [class*='field--name-field-']").toArray()) {
    const field = FIELD_CLASS.exec(el.attribs.class ?? "")?.[1];
    if (!field) continue;
    out.elements[field] = (out.elements[field] ?? 0) + 1;
    if (!HANDLED_FIELD_CLASSES.includes(field)) {
      if (!out.unhandled.includes(field)) out.unhandled.push(field);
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
    for (const text of texts) {
      if (holds(text)) continue;
      if (field === "city" && /,$/.test(text) && norm(record.address?.city ?? "") === norm(text.replace(/,$/, ""))) out.contract_form.push({ field, text });
      else if (field === "contact-link" && links[0]?.text === text && links[0].url !== null && links[0].url === record.contact_url) out.contract_form.push({ field, text });
      else out.missing.push({ field, text });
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
