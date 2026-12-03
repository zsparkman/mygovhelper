// robots.txt: parse, pick the group for this crawler, and answer "may I fetch this path?" (disposition 21).
import { DELAY_FLOOR_S, ROBOTS_TOKEN } from "./config.ts";

export interface RobotsRule {
  allow: boolean;
  pattern: string;
}

export interface RobotsRules {
  /** The user-agent line of the group that applies, or null when no group applies. */
  group: string | null;
  /** The host's own Crawl-delay in seconds, or null when it states none. */
  crawl_delay_s: number | null;
  rules: RobotsRule[];
  sitemaps: string[];
}

interface Group {
  agents: string[];
  rules: RobotsRule[];
  crawl_delay_s: number | null;
}

export function parseRobots(text: string, token: string = ROBOTS_TOKEN): RobotsRules {
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === "sitemap") {
      sitemaps.push(value);
      continue;
    }
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [], crawl_delay_s: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "allow" || key === "disallow") {
      // An empty Disallow allows everything; it is no rule.
      if (value) current.rules.push({ allow: key === "allow", pattern: value });
    } else if (key === "crawl-delay") {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) current.crawl_delay_s = n;
    }
  }
  const specific = groups.filter((g) => g.agents.some((a) => a !== "*" && token.includes(a)));
  const star = groups.filter((g) => g.agents.includes("*"));
  const chosen = specific.length ? specific : star;
  if (!chosen.length) return { group: null, crawl_delay_s: null, rules: [], sitemaps };
  const delays = chosen.map((g) => g.crawl_delay_s).filter((d): d is number => d !== null);
  return {
    group: specific.length ? chosen[0]!.agents.find((a) => a !== "*")! : "*",
    crawl_delay_s: delays.length ? Math.max(...delays) : null,
    rules: chosen.flatMap((g) => g.rules),
    sitemaps,
  };
}

function patternToRegExp(pattern: string): RegExp {
  const anchored = pattern.endsWith("$");
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

/** Longest matching pattern wins; Allow wins a tie. No matching rule means allowed. */
export function isAllowed(rules: RobotsRules, pathAndQuery: string): boolean {
  let best: RobotsRule | null = null;
  for (const rule of rules.rules) {
    if (!patternToRegExp(rule.pattern).test(pathAndQuery)) continue;
    if (!best || rule.pattern.length > best.pattern.length || (rule.pattern.length === best.pattern.length && rule.allow)) {
      best = rule;
    }
  }
  return best ? best.allow : true;
}

/** CONFIG D8: the larger of the floor and the host's own crawl-delay. */
export function effectiveDelayS(rules: RobotsRules): number {
  return Math.max(DELAY_FLOOR_S, rules.crawl_delay_s ?? 0);
}

export function pathOf(url: string): string {
  const u = new URL(url);
  return u.pathname + u.search;
}
