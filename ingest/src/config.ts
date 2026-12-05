// Fixed values for the ingestion job. The crawl posture is CONFIG D8; nothing here is tunable from the command line.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export const DATA_DIR = join(here, "..", "..");
export const CONTRACT_DIR = join(DATA_DIR, "contract");
export const DATASET_DIR = join(DATA_DIR, "dataset");

/**
 * The sources this job may contact, and the one host each lives on. USA.gov is the primary source (CONFIG).
 * The other two are the state-layer roster, admitted at P0 under PREAUTH P1 (recon/sources.json).
 * A host that is not in this table cannot be requested: the fetcher holds every request to HOST.
 */
export const SOURCE_HOSTS = {
  "usa-gov": "www.usa.gov",
  "cdc-w2w": "www.cdc.gov",
  "medicaid-state-contacts": "www.medicaid.gov",
} as const;
export type SourceKey = keyof typeof SOURCE_HOSTS;
export const SOURCE_KEYS = Object.keys(SOURCE_HOSTS) as SourceKey[];

/** MGH_SOURCE picks which rostered source this process crawls. It picks from the table; it cannot name a host. */
const picked = process.env.MGH_SOURCE ?? "usa-gov";
if (!(picked in SOURCE_HOSTS)) throw new Error(`MGH_SOURCE is ${picked}; accepted values: ${SOURCE_KEYS.join(", ")}`);
export const SOURCE_KEY = picked as SourceKey;

/** The raw cache root. MGH_CACHE_DIR moves it; the tests use that so they never touch a real crawl. */
export const cacheRoot = (): string => process.env.MGH_CACHE_DIR ?? join(DATA_DIR, "ingest", ".cache");
/** Each source has its own cache, crawl log, and run file, so one host's delay and refusal state never mixes with another's. */
export const cacheDirFor = (source: SourceKey): string => (source === "usa-gov" ? cacheRoot() : join(cacheRoot(), "sources", source));
export const cacheDir = (): string => cacheDirFor(SOURCE_KEY);

export const HOST: string = SOURCE_HOSTS[SOURCE_KEY];
export const ORIGIN = `https://${HOST}`;
export const ROBOTS_URL = `${ORIGIN}/robots.txt`;
export const SITEMAP_URL = `${ORIGIN}/sitemap.xml`;

/** CONFIG D8, verbatim. */
export const USER_AGENT = "MyGovHelperBot/1.0 (+https://mygovhelper.com/support; info@spkholdingsllc.com)";
/** The token robots.txt groups are matched against. */
export const ROBOTS_TOKEN = "mygovhelperbot";
/** CONFIG D8: the delay is the larger of this floor and the host's own crawl-delay. */
export const DELAY_FLOOR_S = 10;
/** Engineered margin on top of the delay (disposition 17). */
export const DELAY_MARGIN_S = 1;
/** PREAUTH P3 ceiling for one full pass. */
export const MAX_REQUESTS_PER_RUN = 1500;
/** Disposition 2: retries for infrastructure faults, with these waits in seconds. */
export const RETRY_WAITS_S = [30, 60, 120];
export const REQUEST_TIMEOUT_MS = 60_000;

export const SOURCE_ID = "usa-gov";
export const SOURCE_NAME = "USA.gov";
export const SOURCE_HOME = "https://www.usa.gov/";

export const paths = {
  raw: () => join(cacheDir(), "raw"),
  run: () => join(cacheDir(), "run.json"),
  log: () => join(cacheDir(), "crawl_log.jsonl"),
  progress: () => join(cacheDir(), "progress.json"),
  pid: () => join(cacheDir(), "crawl.pid"),
  out: () => join(cacheDir(), "crawl.out"),
};
