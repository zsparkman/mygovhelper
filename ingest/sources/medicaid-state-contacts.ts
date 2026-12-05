// Medicaid.gov "Where can people get help with Medicaid & CHIP" (roster source medicaid-state-contacts,
// admitted at P0 under PREAUTH P1). One page holds one block per state or territory: the program name and
// link, a short list of links, and phone lines. This parser reads those and nothing else.
import { type Doc, linkUrl, norm } from "../src/html.ts";
import { phonesIn } from "./cdc-w2w.ts";

export const MEDICAID_URL = "https://www.medicaid.gov/about-us/where-can-people-get-help-medicaid-chip";

export interface MedicaidPhone {
  label: string | null;
  number: string;
  as_stated: string | null;
}

export interface MedicaidBlock {
  /** The block heading's own id attribute, for example "CA". The page uses it as an anchor; it is not always a postal code. */
  code: string;
  /** The block heading as printed, for example "California". */
  name: string;
  office_name: string | null;
  office_url: string | null;
  links: { label: string; url: string }[];
  phones: MedicaidPhone[];
  /** A list line with no link and no phone number, for example a relay line. */
  notes: string[];
}

const MARKS = /^[\s★☎]+/;
const clean = (text: string): string => norm(norm(text).replace(MARKS, ""));

/** Every state block of the page, in page order. The count of blocks is the page's own denominator. */
export function parseMedicaid($: Doc, url: string): MedicaidBlock[] {
  const out: MedicaidBlock[] = [];
  for (const h3 of $("main table td h3").toArray()) {
    const cell = $(h3).closest("td");
    const head = cell.find("h4").first();
    const headLink = head.find("a").first();
    const block: MedicaidBlock = {
      code: (h3.attribs.id ?? "").trim(),
      name: norm($(h3).text()),
      office_name: clean(headLink.length ? headLink.text() : head.text()) || null,
      office_url: headLink.length ? linkUrl(headLink.attr("href"), url) : null,
      links: [],
      phones: [],
      notes: [],
    };
    for (const li of cell.find("li").toArray()) {
      const text = clean($(li).text());
      if (!text) continue;
      const anchors = $(li).find("a").toArray();
      const tel = anchors.filter((a) => /^tel:/i.test((a.attribs.href ?? "").trim()));
      for (const a of anchors) {
        if (tel.includes(a)) continue;
        const href = linkUrl(a.attribs.href, url);
        const label = clean($(a).text());
        if (href && label) block.links.push({ label, url: href });
      }
      // A phone link's text is the number as stated. When the link holds more than a number ("844-275-3447
      // (844-ASK-DHHS), select option #3"), the number is the phone pattern inside it; as_stated keeps the whole line.
      const linked = tel.map((a) => norm($(a).text())).map((t) => (t.length <= 40 ? t : (phonesIn(t)[0] ?? ""))).filter(Boolean);
      const numbers = tel.length ? linked : phonesIn(text);
      if (numbers.length) {
        const at = text.indexOf(numbers[0]!);
        const colon = text.indexOf(":");
        const label = colon > 0 && (at < 0 || colon < at) ? norm(text.slice(0, colon)) || null : null;
        for (const number of numbers) block.phones.push({ label, number, as_stated: text });
      } else if (anchors.length === tel.length) block.notes.push(text);
    }
    out.push(block);
  }
  return out;
}
