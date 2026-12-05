// A USA.gov state directory page (a "State Office Page") lists one link per state or territory. Each entry
// is the code the page gives, the name it prints, and the link. Nothing else is on the page to read.
import { type Doc, linkUrl, norm } from "../src/html.ts";

export interface DirectoryEntry {
  /** The entry's own id attribute, for example "CA". */
  code: string;
  /** The link text as printed, for example "California (CA)". */
  text: string;
  /** The link, absolute. Null when the entry has no usable http(s) link. */
  url: string | null;
}

export const isDirectoryPage = ($: Doc): boolean => $("#statelist a.url").length > 0;

/** The directory slug: the page path without the leading slash, for example state-motor-vehicle-services. */
export const directorySlug = (url: string): string => new URL(url).pathname.replace(/^\/+|\/+$/g, "");

/** Every entry of the page's state list, in page order. This list is the page's own denominator. */
export function parseDirectory($: Doc, url: string): DirectoryEntry[] {
  return $("#statelist a.url")
    .toArray()
    .map((a) => ({ code: (a.attribs.id ?? "").trim(), text: norm($(a).text()), url: linkUrl(a.attribs.href, url) }));
}
