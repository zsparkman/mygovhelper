// The crawl loop: robots.txt first, then the sitemap, then every in-scope sitemap URL once.
import { SITEMAP_URL } from "./config.ts";
import { type CacheMeta, type Fetcher, readMeta } from "./fetcher.ts";
import { mixedOrder, parseSitemap, scopeOf, type UrlClass } from "./sitemap.ts";

export interface CrawlPlan {
  sitemap_urls: number;
  in_scope: number;
  already_done: number;
}

export interface CrawlResult extends CrawlPlan {
  state: "done" | "limit_reached";
  pages_this_invocation: number;
}

export async function crawlAll(
  fetcher: Fetcher,
  opts: { limit: number | null; onPlan?: (plan: CrawlPlan) => void; onPage?: (url: string, meta: CacheMeta, done: number, total: number) => void },
): Promise<CrawlResult> {
  await fetcher.loadRobots();
  const sm = await fetcher.get(SITEMAP_URL, "sitemap");
  if (!sm.body) throw new Error(`sitemap was not fetched (status ${sm.meta.status}, outcome ${sm.meta.outcome})`);
  const locs = parseSitemap(sm.body.toString("utf8"));
  if (!locs.length) throw new Error("sitemap holds no URLs");

  const targets: { url: string; url_class: UrlClass }[] = [];
  const seen = new Set<string>();
  for (const url of locs) {
    if (seen.has(url)) continue;
    seen.add(url);
    const scope = scopeOf(url);
    if (scope.fetch && fetcher.allowed(url)) targets.push({ url, url_class: scope.url_class });
  }
  const order = mixedOrder(targets);
  const isDone = (u: string) => readMeta(u)?.run_id === fetcher.runId;
  let done = order.filter(isDone).length;
  const plan: CrawlPlan = { sitemap_urls: locs.length, in_scope: order.length, already_done: done };
  opts.onPlan?.(plan);

  let now = 0;
  for (const url of order) {
    if (isDone(url)) continue;
    if (opts.limit !== null && now >= opts.limit) return { ...plan, state: "limit_reached", pages_this_invocation: now };
    const { meta } = await fetcher.get(url, "page");
    now += 1;
    done += 1;
    opts.onPage?.(url, meta, done, order.length);
  }
  return { ...plan, state: "done", pages_this_invocation: now };
}
