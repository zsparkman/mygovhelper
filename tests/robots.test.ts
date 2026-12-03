import assert from "node:assert/strict";
import { test } from "node:test";
import { effectiveDelayS, isAllowed, parseRobots } from "../ingest/src/robots.ts";
import { fixtureText } from "./helpers.ts";

const rules = parseRobots(fixtureText("robots.txt"));

test("the sample robots.txt applies to every user agent and states a 10 second crawl-delay", () => {
  assert.equal(rules.group, "*");
  assert.equal(rules.crawl_delay_s, 10);
  assert.equal(effectiveDelayS(rules), 10);
  assert.deepEqual(rules.sitemaps, ["https://www.usa.gov/sitemap.xml"]);
});

test("content, agency, and state paths are allowed", () => {
  for (const p of ["/", "/unemployment-benefits", "/agencies/social-security-administration", "/states/california", "/sitemap.xml"]) {
    assert.equal(isAllowed(rules, p), true, p);
  }
});

test("every disallowed path in the sample is refused", () => {
  for (const p of ["/node", "/node/1", "/es/node/5", "/includes/x.php", "/misc/thing", "/modules/a", "/profiles/a", "/scripts/a", "/themes/custom/usagov/x.svg"]) {
    assert.equal(isAllowed(rules, p), false, p);
  }
});

test("a longer Allow beats a shorter Disallow, and $ anchors the end", () => {
  assert.equal(isAllowed(rules, "/misc/drupal.js"), true);
  assert.equal(isAllowed(rules, "/misc/drupal.js?v=1"), true);
  assert.equal(isAllowed(rules, "/misc/drupal.json"), false);
});

test("the delay is the larger of the floor and the host's crawl-delay", () => {
  assert.equal(effectiveDelayS(parseRobots("User-agent: *\nCrawl-delay: 30\n")), 30);
  assert.equal(effectiveDelayS(parseRobots("User-agent: *\nCrawl-delay: 1\n")), 10);
  assert.equal(effectiveDelayS(parseRobots("User-agent: *\nDisallow:\n")), 10);
});

test("a group that names this crawler replaces the * group", () => {
  const r = parseRobots("User-agent: *\nDisallow: /a\n\nUser-agent: MyGovHelperBot\nDisallow: /\nCrawl-delay: 60\n");
  assert.equal(r.group, "mygovhelperbot");
  assert.equal(isAllowed(r, "/anything"), false);
  assert.equal(effectiveDelayS(r), 60);
});

test("an empty Disallow allows everything", () => {
  assert.equal(isAllowed(parseRobots("User-agent: *\nDisallow:\n"), "/x"), true);
});
