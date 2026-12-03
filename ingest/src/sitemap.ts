// The sitemap is the denominator (disposition 4) and the only source of crawl targets (disposition 6).
import { HOST } from "./config.ts";

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };

/** Every <loc> in document order, exactly as the sitemap states it. */
export function parseSitemap(xml: string): string[] {
  if (!/<urlset[\s>]/.test(xml)) throw new Error("sitemap: no <urlset> element; a sitemap index or another shape is not handled");
  const locs: string[] = [];
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = /<loc>\s*([^<]*?)\s*<\/loc>/.exec(m[1]!);
    if (!loc) throw new Error("sitemap: a <url> entry has no <loc>");
    locs.push(loc[1]!.replace(/&(amp|lt|gt|quot|apos);/g, (e) => ENTITIES[e]!));
  }
  return locs;
}

export type Scope =
  | { fetch: true; url_class: UrlClass }
  | { fetch: false; reason: string };

export type UrlClass = "agency" | "state" | "feature" | "challenge" | "content";

/** Decide from the URL alone whether a sitemap entry is fetched. Robots rules are applied by the caller. */
export function scopeOf(url: string): Scope {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { fetch: false, reason: "not fetched: not a valid URL" };
  }
  if (u.protocol !== "https:" || u.host !== HOST) return { fetch: false, reason: "not fetched: not on https://www.usa.gov" };
  const path = u.pathname;
  if (path === "/es" || path.startsWith("/es/")) return { fetch: false, reason: "not fetched: Spanish page (CONFIG D7, English only)" };
  if (path.startsWith("/agencies/")) return { fetch: true, url_class: "agency" };
  if (path.startsWith("/states/")) return { fetch: true, url_class: "state" };
  if (path.startsWith("/features/")) return { fetch: true, url_class: "feature" };
  if (path.startsWith("/challenges/")) return { fetch: true, url_class: "challenge" };
  return { fetch: true, url_class: "content" };
}

/** Interleave URL classes round-robin, each in sitemap order, so a small --limit covers mixed page types. */
export function mixedOrder(urls: { url: string; url_class: UrlClass }[]): string[] {
  const order: UrlClass[] = ["content", "agency", "state", "feature", "challenge"];
  const queues = new Map<UrlClass, string[]>(order.map((c) => [c, []]));
  for (const u of urls) queues.get(u.url_class)!.push(u.url);
  const out: string[] = [];
  for (let more = true; more; ) {
    more = false;
    for (const c of order) {
      const next = queues.get(c)!.shift();
      if (next !== undefined) {
        out.push(next);
        more = true;
      }
    }
  }
  return out;
}
