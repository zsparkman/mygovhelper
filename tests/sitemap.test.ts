import assert from "node:assert/strict";
import { test } from "node:test";
import { mixedOrder, parseSitemap, scopeOf, type UrlClass } from "../ingest/src/sitemap.ts";
import { fixtureText } from "./helpers.ts";

const locs = parseSitemap(fixtureText("sitemap.xml"));

test("the sample sitemap holds 1524 unique entries", () => {
  assert.equal(locs.length, 1524);
  assert.equal(new Set(locs).size, 1524);
});

test("scope splits the sample into 917 English and 607 Spanish entries", () => {
  const counts: Record<string, number> = {};
  let spanish = 0;
  for (const u of locs) {
    const s = scopeOf(u);
    if (s.fetch) counts[s.url_class] = (counts[s.url_class] ?? 0) + 1;
    else {
      assert.match(s.reason, /Spanish/);
      spanish += 1;
    }
  }
  assert.deepEqual(counts, { content: 409, agency: 431, state: 59, feature: 5, challenge: 13 });
  assert.equal(spanish, 607);
});

test("scope refuses other hosts, other schemes, and malformed URLs", () => {
  assert.equal(scopeOf("https://example.gov/a").fetch, false);
  assert.equal(scopeOf("http://www.usa.gov/a").fetch, false);
  assert.equal(scopeOf("not a url").fetch, false);
  assert.equal(scopeOf("https://www.usa.gov/es").fetch, false);
  assert.deepEqual(scopeOf("https://www.usa.gov/essential-services"), { fetch: true, url_class: "content" });
});

test("mixed order interleaves URL classes and keeps sitemap order inside each", () => {
  const input: { url: string; url_class: UrlClass }[] = [
    { url: "c1", url_class: "content" },
    { url: "c2", url_class: "content" },
    { url: "a1", url_class: "agency" },
    { url: "s1", url_class: "state" },
    { url: "a2", url_class: "agency" },
    { url: "c3", url_class: "content" },
  ];
  assert.deepEqual(mixedOrder(input), ["c1", "a1", "s1", "c2", "a2", "c3"]);
});

test("a sitemap index or a non-sitemap body is an error, not an empty list", () => {
  assert.throws(() => parseSitemap("<html><body>Access denied</body></html>"));
  assert.throws(() => parseSitemap("<sitemapindex><sitemap><loc>x</loc></sitemap></sitemapindex>"));
});

test("XML entities in a loc are decoded", () => {
  assert.deepEqual(parseSitemap("<urlset><url><loc>https://www.usa.gov/a?b=1&amp;c=2</loc></url></urlset>"), ["https://www.usa.gov/a?b=1&c=2"]);
});
