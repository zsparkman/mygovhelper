// A stand-in for the GitHub CLI, for the crawl-hold tests. It is not a test file. It keeps a small set of
// issues in the JSON file FAKE_GH_STATE names, answers the few `gh` calls the workflow and crawl-hold make,
// and writes every call it gets to that file. It contacts nothing.
// FAKE_GH_FAIL="<n> <words>" makes the first n calls whose arguments start with <words> exit 1.
import { readFileSync, writeFileSync } from "node:fs";

export interface FakeIssue {
  number: number;
  title: string;
  state: "open" | "closed";
  labels: string[];
  body: string;
  comments: string[];
}
export interface FakeState {
  issues: FakeIssue[];
  labels: string[];
  calls: string[][];
  failed: number;
}

const file = process.env.FAKE_GH_STATE;
if (!file) {
  console.error("fake gh: FAKE_GH_STATE is not set");
  process.exit(2);
}
const args = process.argv.slice(2);
const state = JSON.parse(readFileSync(file, "utf8")) as FakeState;
state.calls.push(args);
const done = (code: number, out = ""): never => {
  writeFileSync(file, JSON.stringify(state, null, 1));
  if (out) process.stdout.write(out);
  process.exit(code);
};
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

const [failN, ...failWords] = (process.env.FAKE_GH_FAIL ?? "").split(" ").filter(Boolean);
if (failN && state.failed < Number(failN) && failWords.every((w, i) => args[i] === w)) {
  state.failed += 1;
  console.error("fake gh: HTTP 502 (scripted failure)");
  done(1);
}

const cmd = `${args[0]} ${args[1]}`;
if (cmd === "label create") {
  if (state.labels.includes(args[2]!) && !args.includes("--force")) done(1);
  if (!state.labels.includes(args[2]!)) state.labels.push(args[2]!);
  done(0);
}
if (cmd === "issue list") {
  const label = flag("--label");
  const rows = state.issues
    .filter((i) => i.state === (flag("--state") ?? "open") && (!label || i.labels.includes(label)))
    .sort((a, b) => b.number - a.number)
    .slice(0, Number(flag("--limit") ?? 30));
  const fields = (flag("--json") ?? "number").split(",");
  const json = rows.map((i) => Object.fromEntries(fields.map((f) => [f, (i as unknown as Record<string, unknown>)[f]])));
  const jq = flag("--jq");
  if (!jq) done(0, JSON.stringify(json) + "\n");
  if (jq === "length") done(0, `${json.length}\n`);
  // The report job's query: the number of the first open issue with the title, or nothing.
  const title = /^\[\.\[\] \| select\(\.title == "([^"]+)"\)\]\[0\]\.number \/\/ empty$/.exec(jq!);
  if (title) {
    const hit = rows.find((i) => i.title === title[1]);
    done(0, hit ? `${hit.number}\n` : "");
  }
  console.error(`fake gh: no rule for --jq ${jq}`);
  done(2);
}
const text = (): string => {
  const f = flag("--body-file");
  return f ? readFileSync(f, "utf8") : (flag("--body") ?? "");
};
if (cmd === "issue create") {
  const label = flag("--label");
  if (label && !state.labels.includes(label)) {
    console.error(`fake gh: could not add label: '${label}' not found`);
    done(1);
  }
  const number = Math.max(0, ...state.issues.map((i) => i.number)) + 1;
  state.issues.push({ number, title: flag("--title") ?? "", state: "open", labels: label ? [label] : [], body: text(), comments: [] });
  done(0, `https://github.com/example/repo/issues/${number}\n`);
}
const issue = state.issues.find((i) => i.number === Number(args[2]));
if (cmd === "issue edit" && issue) {
  const label = flag("--add-label");
  if (label && !state.labels.includes(label)) {
    console.error(`fake gh: '${label}' not found`);
    done(1);
  }
  if (label && !issue.labels.includes(label)) issue.labels.push(label);
  done(0);
}
if (cmd === "issue comment" && issue) {
  issue.comments.push(text());
  done(0);
}
console.error(`fake gh: no rule for ${args.join(" ")}`);
done(2);
