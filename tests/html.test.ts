import assert from "node:assert/strict";
import { test } from "node:test";
import { looksLikeRefusalPage } from "../ingest/src/fetcher.ts";
import { CONTROL_CHARS, decodeBody, linkUrl, load, norm, pageTypeLabel, parseUsDate, readShell } from "../ingest/src/html.ts";
import { fixture, fixtureText } from "./helpers.ts";

test("charset comes from the BOM, then the header, then the meta tag", () => {
  assert.equal(decodeBody(Buffer.from([0xef, 0xbb, 0xbf, 0x61]), "text/html; charset=iso-8859-1").charset_from, "bom");
  const latin = decodeBody(Buffer.from([0x63, 0x61, 0x66, 0xe9]), "text/html; charset=windows-1252");
  assert.equal(latin.text, "café");
  assert.equal(latin.charset_from, "header");
  const meta = decodeBody(Buffer.from('<html><head><meta charset="utf-8"></head>é</html>', "utf8"), "text/html");
  assert.equal(meta.charset_from, "meta");
  assert.ok(meta.text.includes("é"));
  assert.equal(decodeBody(fixture("real-id.html"), "text/html").charset, "utf-8");
});

test("a body that is not valid in its charset, or an unknown charset, is an error", () => {
  assert.throws(() => decodeBody(Buffer.from([0x63, 0xe9, 0x21]), "text/html; charset=utf-8"), /not valid/);
  assert.throws(() => decodeBody(Buffer.from("a"), "text/html; charset=klingon"), /unknown charset/);
});

test("norm collapses whitespace and non-breaking spaces only", () => {
  assert.equal(norm("  a  b\n\tc  "), "a b c");
  assert.equal(norm("state’s"), "state’s");
  assert.equal(CONTROL_CHARS.test("a\u0007b"), true);
  assert.equal(CONTROL_CHARS.test("a\tb\nc"), false);
});

test("US dates parse to ISO dates; anything else is null", () => {
  assert.equal(parseUsDate("LAST UPDATED: April 6, 2026"), "2026-04-06");
  assert.equal(parseUsDate("December 23, 2025"), "2025-12-23");
  assert.equal(parseUsDate("February 30, 2026"), null);
  assert.equal(parseUsDate("soon"), null);
});

test("links keep an absolute URL as written and resolve a relative one", () => {
  assert.equal(linkUrl("http://www.uscis.gov", "https://www.usa.gov/x"), "http://www.uscis.gov");
  assert.equal(linkUrl("/state-health", "https://www.usa.gov/x"), "https://www.usa.gov/state-health");
  assert.equal(linkUrl("mailto:a@b.gov", "https://www.usa.gov/x"), null);
  assert.equal(linkUrl("tel:1-800-000-0000", "https://www.usa.gov/x"), null);
  assert.equal(linkUrl("#top", "https://www.usa.gov/x"), null);
});

test("the page shell: type, title, summary, topics, last updated, canonical", () => {
  const s = readShell(load(fixtureText("real-id.html")));
  assert.deepEqual(
    { ...s },
    {
      has_main: true,
      page_type: "Standard Page",
      lang: "en",
      canonical: "https://www.usa.gov/real-id",
      title: "How to get a REAL ID and use it for travel",
      summary: "The REAL ID Act is a law that sets higher security standards for state-issued driver's licenses and identification cards (IDs).",
      topics: ["Travel"],
      last_updated: "2026-04-06",
      last_updated_unparsed: null,
    },
  );
});

test("an agency page states no page type and no last-updated date", () => {
  const s = readShell(load(fixtureText("agencies_internal-revenue-service.html")));
  assert.equal(s.page_type, null);
  assert.equal(s.last_updated, null);
  assert.equal(pageTypeLabel(s, "https://www.usa.gov/agencies/internal-revenue-service"), "(no data-pagetype) /agencies/ page");
});

test("the site's error page served for a missing URL names a different canonical URL", () => {
  const s = readShell(load(fixtureText("developer.status404.html")));
  assert.equal(s.canonical, "https://www.usa.gov/page-error");
});

test("a CAPTCHA or block page is a refusal; a real page that mentions the word is not", () => {
  assert.equal(looksLikeRefusalPage(Buffer.from("<html><title>Just a moment</title><div class='cf-challenge'>captcha</div></html>")), true);
  assert.equal(looksLikeRefusalPage(Buffer.from("<html><body><h1>Access Denied</h1></body></html>")), true);
  assert.equal(looksLikeRefusalPage(Buffer.from('<html><main id="main-content">How to spot a fake CAPTCHA scam</main></html>')), false);
  assert.equal(looksLikeRefusalPage(fixture("real-id.html")), false);
  assert.equal(looksLikeRefusalPage(fixture("robots.txt")), false);
});
