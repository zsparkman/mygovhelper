// Shared page handling: charset-aware decoding (disposition 8), text normalization, page shell fields.
import { TextDecoder } from "node:util";
import * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";

export type Doc = cheerio.CheerioAPI;
export type { AnyNode, Element };

export interface Decoded {
  text: string;
  charset: string;
  charset_from: "bom" | "header" | "meta" | "default";
}

/** Detect the charset before decoding: BOM, then the Content-Type header, then the document's own meta tag. */
export function decodeBody(body: Buffer, contentType: string | null): Decoded {
  let charset: string | null = null;
  let from: Decoded["charset_from"] = "default";
  if (body.length >= 3 && body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) {
    charset = "utf-8";
    from = "bom";
  } else if (body.length >= 2 && ((body[0] === 0xff && body[1] === 0xfe) || (body[0] === 0xfe && body[1] === 0xff))) {
    charset = body[0] === 0xff ? "utf-16le" : "utf-16be";
    from = "bom";
  }
  if (!charset) {
    const m = /charset\s*=\s*"?([^\s;"]+)/i.exec(contentType ?? "");
    if (m) {
      charset = m[1]!;
      from = "header";
    }
  }
  if (!charset) {
    const head = body.subarray(0, 4096).toString("latin1");
    const m = /<meta[^>]+charset\s*=\s*["']?\s*([^\s"'/>;]+)/i.exec(head);
    if (m) {
      charset = m[1]!;
      from = "meta";
    }
  }
  if (!charset) charset = "utf-8";
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset, { fatal: true });
  } catch {
    throw new Error(`unknown charset "${charset}" (from ${from})`);
  }
  try {
    return { text: decoder.decode(body), charset: decoder.encoding, charset_from: from };
  } catch {
    throw new Error(`body is not valid ${decoder.encoding} (charset from ${from})`);
  }
}

/** Control characters other than tab, line feed, and carriage return. */
export const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

/** Collapse whitespace, including non-breaking spaces. Nothing else is changed. */
export function norm(text: string): string {
  return text.replace(/[\s ]+/g, " ").trim();
}

export function load(html: string): Doc {
  return cheerio.load(html);
}

/** Absolute http(s) URL for an href on a page, or null for anything else (mailto:, tel:, javascript:, fragments). */
export function absUrl(href: string | undefined, pageUrl: string): string | null {
  if (href === undefined) return null;
  const h = href.trim();
  if (!h || h.startsWith("#")) return null;
  try {
    const u = new URL(h, pageUrl);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/** A link's URL as the source wrote it when it is already absolute; otherwise resolved against the page. */
export function linkUrl(href: string | undefined, pageUrl: string): string | null {
  if (href === undefined) return null;
  const h = href.trim();
  if (/^https?:\/\//i.test(h)) {
    try {
      new URL(h);
      return h;
    } catch {
      return null;
    }
  }
  return absUrl(h, pageUrl);
}

export interface Shell {
  has_main: boolean;
  /** The page's own data-pagetype attribute. Null when the attribute is absent or empty. */
  page_type: string | null;
  lang: string | null;
  /** The page's own rel=canonical URL, or null when it states none. */
  canonical: string | null;
  title: string | null;
  summary: string | null;
  /** Breadcrumb trail without Home and without the page itself. */
  topics: string[];
  /** The page's own "LAST UPDATED" date as YYYY-MM-DD, or null when it states none. */
  last_updated: string | null;
  /** The raw text of the last-updated line when it is present and did not parse. */
  last_updated_unparsed: string | null;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export function parseUsDate(text: string): string | null {
  const m = /([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/.exec(text);
  if (!m) return null;
  const month = MONTHS.indexOf(m[1]!.toLowerCase());
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (month < 0 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month, day));
  if (d.getUTCMonth() !== month || d.getUTCDate() !== day) return null;
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function readShell($: Doc): Shell {
  const main = $("main#main-content").first();
  const pageType = norm(main.attr("data-pagetype") ?? "");
  const h1 = $("h1").first();
  const intro = $("#block-usagov-content p.usa-intro").first();
  const crumbs = $(".usa-breadcrumb__list-item")
    .toArray()
    .map((li) => norm($(li).find('[itemprop="name"]').first().text()) || norm($(li).text()));
  const topics = crumbs.length ? crumbs.slice(crumbs[0]!.toLowerCase() === "home" ? 1 : 0, -1).filter(Boolean) : [];
  const lu = $("#last-updated").first();
  const luText = lu.length ? norm(lu.text()) : "";
  const luDate = luText ? parseUsDate(luText) : null;
  return {
    has_main: main.length > 0,
    page_type: pageType || null,
    lang: $("html").attr("lang") ?? null,
    canonical: $('link[rel="canonical"]').first().attr("href")?.trim() || null,
    title: h1.length ? norm(h1.text()) || null : null,
    summary: intro.length ? norm(textOf($, intro.get(0)!)) || null : null,
    topics,
    last_updated: luDate,
    last_updated_unparsed: luText && !luDate ? luText : null,
  };
}

const BLOCK_BREAK = new Set(["br", "p", "div", "li", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6"]);

/** Text of a node with a space at every line break and block boundary, so words never run together. */
export function textOf($: Doc, node: AnyNode, skip?: (el: Element) => boolean): string {
  const parts: string[] = [];
  const walk = (n: AnyNode) => {
    if (n.type === "text") {
      parts.push(n.data);
      return;
    }
    if (n.type !== "tag") return;
    if (n.name === "script" || n.name === "style" || n.name === "svg" || n.name === "noscript") return;
    if (skip && skip(n)) return;
    const brk = BLOCK_BREAK.has(n.name);
    if (brk) parts.push(" ");
    for (const c of n.children) walk(c);
    if (brk) parts.push(" ");
  };
  walk(node);
  return norm(parts.join(""));
}

/** The label this job gives a page for the crawl report. data-pagetype when the page states one. */
export function pageTypeLabel(shell: Shell, url: string): string {
  if (shell.page_type) return shell.page_type;
  const path = new URL(url).pathname;
  if (path.startsWith("/agencies/")) return "(no data-pagetype) /agencies/ page";
  if (path.startsWith("/states/")) return "(no data-pagetype) /states/ page";
  return "(no data-pagetype)";
}
