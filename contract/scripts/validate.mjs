// Validates the contract: schemas, fixtures, tools.json, tool examples, and CONTRACT.lock.json.
// Usage: npm run validate:contract
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { CONTRACT_DIR, checkLock } from "./lock.mjs";

const problems = [];
const passed = [];
const fail = (msg) => problems.push(msg);
const ok = (msg) => passed.push(msg);
const readJson = (rel) => JSON.parse(readFileSync(join(CONTRACT_DIR, rel), "utf8"));
const readLines = (rel) =>
  readFileSync(join(CONTRACT_DIR, rel), "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l, i) => {
      try {
        return JSON.parse(l);
      } catch (e) {
        fail(`${rel} line ${i + 1}: not JSON`);
        return null;
      }
    })
    .filter(Boolean);

function newAjv() {
  const ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false, strictRequired: false });
  addFormats(ajv);
  return ajv;
}

function compile(schema, label) {
  try {
    const { $id, ...rest } = schema; // each compile is standalone; $id would collide across embeds
    return newAjv().compile(rest);
  } catch (e) {
    fail(`${label}: schema does not compile: ${e.message}`);
    return null;
  }
}

function check(validate, value, label) {
  if (!validate) return false;
  if (validate(value)) return true;
  for (const e of validate.errors.slice(0, 5)) fail(`${label}: ${e.instancePath || "/"} ${e.message}`);
  return false;
}

// ---------------------------------------------------------------- 1. lock
const lockProblems = checkLock();
if (lockProblems.length) lockProblems.forEach((p) => fail(`lock: ${p}`));
else ok("CONTRACT.lock.json matches every file under contract/");

// ---------------------------------------------------------------- 2. record schemas and fixtures
const TYPES = [
  { type: "task", schema: "schemas/task.schema.json", file: "tasks.jsonl" },
  { type: "life_event", schema: "schemas/life_event.schema.json", file: "life_events.jsonl" },
  { type: "agency", schema: "schemas/agency.schema.json", file: "agencies.jsonl" },
  { type: "state_version", schema: "schemas/state_version.schema.json", file: "state_versions.jsonl" },
];
const records = {};
const schemas = {};
for (const t of TYPES) {
  schemas[t.type] = readJson(t.schema);
  const validate = compile(schemas[t.type], t.schema);
  records[t.type] = readLines(`fixtures/${t.file}`);
  let good = 0;
  const seen = new Set();
  for (const r of records[t.type]) {
    if (check(validate, r, `fixtures/${t.file} ${r.id}`)) good += 1;
    if (seen.has(r.id)) fail(`fixtures/${t.file}: duplicate id ${r.id}`);
    seen.add(r.id);
    if (!r.source_url || !r.last_checked) fail(`fixtures/${t.file} ${r.id}: missing source_url or last_checked`);
  }
  if (good === records[t.type].length) ok(`fixtures/${t.file}: ${good} records validate against ${t.schema}`);
}

// ---------------------------------------------------------------- 3. cross-record integrity
const taskIds = new Set(records.task.map((r) => r.id));
const agencyIds = new Set(records.agency.map((r) => r.id));
const jurisdictions = readJson("jurisdictions.json").jurisdictions;
const codeSet = new Set(jurisdictions.map((j) => j.code));
const nameByCode = Object.fromEntries(jurisdictions.map((j) => [j.code, j.name]));
const mapping = readJson("mapping.json");
const FIELDS = Object.keys(mapping.task_field_heading_patterns);

for (const t of records.task) {
  for (const f of FIELDS) {
    if (!(f in t)) fail(`task ${t.id}: field ${f} is absent`);
    const expected = t.sections
      .map((s, i) => [s, i])
      .filter(([s]) => s.heading && mapping.task_field_heading_patterns[f].some((p) => new RegExp(p, "i").test(s.heading)))
      .map(([, i]) => i);
    const actual = t[f] ? t[f].section_indexes : [];
    if (JSON.stringify(expected) !== JSON.stringify(actual)) {
      fail(`task ${t.id}: ${f} is ${JSON.stringify(actual)}, mapping.json gives ${JSON.stringify(expected)}`);
    }
  }
  for (const a of t.responsible_agency ?? []) {
    if (!agencyIds.has(a.agency_id)) fail(`task ${t.id}: responsible_agency ${a.agency_id} is not an agency record`);
  }
  for (const r of t.state_routing) {
    if (r.section_index >= t.sections.length) fail(`task ${t.id}: state_routing section_index out of range`);
  }
  if (t.source_url !== `https://www.usa.gov/${t.id}`) fail(`task ${t.id}: id is not the source URL path`);
}
for (const le of records.life_event) {
  const expected = [];
  le.members.forEach((m, i) => {
    if (m.position !== i + 1) fail(`life_event ${le.id}: member positions are not 1..n in order`);
    const ids = m.kind === "task" ? [m.task_id] : m.children.filter((c) => c.kind === "task").map((c) => c.task_id);
    for (const id of ids) if (!expected.includes(id)) expected.push(id);
  });
  if (JSON.stringify(expected) !== JSON.stringify(le.task_ids)) fail(`life_event ${le.id}: task_ids does not follow members order`);
  for (const id of le.task_ids) if (!taskIds.has(id)) fail(`life_event ${le.id}: task ${id} is not a task record`);
  if (le.source_url !== `https://www.usa.gov/${le.id}`) fail(`life_event ${le.id}: id is not the source URL path`);
}
for (const v of records.state_version) {
  if (!taskIds.has(v.task_id)) fail(`state_version ${v.id}: task ${v.task_id} is not a task record`);
  if (v.id !== `${v.task_id}.${v.jurisdiction}.${v.source_id}`) fail(`state_version ${v.id}: id is not task.jurisdiction.source`);
  if (nameByCode[v.jurisdiction] !== v.jurisdiction_name) fail(`state_version ${v.id}: jurisdiction_name differs from jurisdictions.json`);
}
for (const a of records.agency) {
  const want = a.kind === "federal_agency" ? `https://www.usa.gov/agencies/${a.id}` : `https://www.usa.gov/${a.id.split("/").slice(0, 2).join("/")}`;
  if (a.source_url !== want) fail(`agency ${a.id}: id is not derived from the source URL path`);
}
const enumCodes = schemas.state_version.properties.jurisdiction.enum;
if (JSON.stringify([...enumCodes].sort()) !== JSON.stringify([...codeSet].sort())) fail("state_version jurisdiction enum differs from jurisdictions.json");
ok("cross-record references, ID derivation, and field mapping agree with mapping.json and jurisdictions.json");

// ---------------------------------------------------------------- 4. fixture coverage
const perTask = {};
for (const v of records.state_version) (perTask[v.task_id] ??= new Set()).add(v.jurisdiction);
const tasksWith3 = Object.entries(perTask).filter(([, s]) => s.size >= 3).map(([id]) => id);
const federal = records.agency.filter((a) => a.kind === "federal_agency").length;
const coverage = { tasks: records.task.length, life_events: records.life_event.length, federal_agencies: federal, state_varying_tasks_with_3_jurisdictions: tasksWith3.length };
if (coverage.tasks < 10) fail(`coverage: ${coverage.tasks} tasks, need 10`);
if (coverage.life_events < 2) fail(`coverage: ${coverage.life_events} life events, need 2`);
if (coverage.federal_agencies < 5) fail(`coverage: ${coverage.federal_agencies} agencies, need 5`);
if (tasksWith3.length < 2) fail(`coverage: ${tasksWith3.length} tasks have 3 jurisdictions, need 2`);
for (const id of tasksWith3) {
  if (!records.task.find((t) => t.id === id).varies_by_state) fail(`coverage: ${id} has state versions but varies_by_state is false`);
}
ok(`fixture coverage: ${JSON.stringify(coverage)} (${tasksWith3.join(", ")})`);

// ---------------------------------------------------------------- 5. provenance
const prov = readJson("fixtures/provenance.json").records;
for (const t of TYPES) {
  for (const r of records[t.type]) {
    const p = prov.find((x) => x.record_type === t.type && x.id === r.id);
    if (!p) fail(`provenance: no entry for ${t.type} ${r.id}`);
    else {
      if (!p.sample_path.startsWith("recon/samples/")) fail(`provenance: ${r.id} sample_path is not a recon sample`);
      if (p.fetched_url !== r.source_url) fail(`provenance: ${r.id} fetched_url differs from source_url`);
      if (p.fetched_at !== r.last_checked) fail(`provenance: ${r.id} fetched_at differs from last_checked`);
    }
  }
}
ok(`fixtures/provenance.json names a recon sample for all ${prov.length} fixture records`);

// ---------------------------------------------------------------- 6. manifest
const manifestSchema = readJson("schemas/manifest.schema.json");
const manifest = readJson("fixtures/manifest.json");
if (check(compile(manifestSchema, "schemas/manifest.schema.json"), manifest, "fixtures/manifest.json")) {
  for (const t of TYPES) {
    const n = records[t.type].length;
    if (manifest.counts[t.type] !== n) fail(`manifest: counts.${t.type} is ${manifest.counts[t.type]}, files hold ${n}`);
    const f = manifest.files.find((x) => x.record_type === t.type);
    const raw = readFileSync(join(CONTRACT_DIR, "fixtures", t.file));
    if (!f || f.path !== t.file) fail(`manifest: no file entry for ${t.type}`);
    else {
      if (f.records !== n) fail(`manifest: ${t.file} records is ${f.records}, file holds ${n}`);
      if (f.bytes !== raw.length) fail(`manifest: ${t.file} bytes differ`);
      if (f.sha256 !== createHash("sha256").update(raw).digest("hex")) fail(`manifest: ${t.file} sha256 differs`);
    }
    const bySource = manifest.sources.reduce((s, x) => s + x.records[t.type], 0);
    if (bySource !== n) fail(`manifest: per-source ${t.type} records sum to ${bySource}, files hold ${n}`);
  }
  const kinds = { federal_agency: federal, state_office: records.agency.length - federal };
  if (JSON.stringify(kinds) !== JSON.stringify(manifest.agency_by_kind)) fail("manifest: agency_by_kind differs from the file");
  for (const s of manifest.sources) {
    const sum = s.pages.parsed + s.pages.failed + s.pages.skipped.reduce((a, x) => a + x.count, 0);
    if (s.reconciled !== (sum === s.denominator.count)) fail(`manifest: source ${s.id} reconciled flag disagrees with its arithmetic`);
    if (s.denominator.basis === "fixture_selection" && manifest.dataset_kind !== "fixture") fail(`manifest: source ${s.id} uses fixture_selection outside a fixture`);
    if (!mapping.sources.find((m) => m.id === s.id && m.source_name === s.source_name && m.home_url === s.home_url)) fail(`manifest: source ${s.id} is not in mapping.json sources`);
  }
  ok("fixtures/manifest.json validates; counts, hashes, and reconciliation are recomputed and agree");
}

// ---------------------------------------------------------------- 7. tools.json
const tools = readJson("tools.json");
check(compile(readJson("schemas/tools.schema.json"), "schemas/tools.schema.json"), tools, "tools.json");
const EXPECTED = ["find_guidance", "get_task", "find_office"];
if (JSON.stringify(tools.tools.map((t) => t.name)) !== JSON.stringify(EXPECTED)) fail("tools.json: tool names differ from the three CONFIG tools");
const readme = readFileSync(join(CONTRACT_DIR, "..", "README.md"), "utf8");
if (!readme.includes(tools.disclaimer)) fail("tools.json: disclaimer is not the string in README.md");
const compiled = {};
const errorValidate = compile(tools.error_schema, "tools.json error_schema");
for (const t of tools.tools) {
  compiled[t.name] = { input: compile(t.inputSchema, `${t.name} inputSchema`), output: compile(t.outputSchema, `${t.name} outputSchema`), tool: t };
  for (const k of ["source_url", "last_checked", "disclaimer"]) {
    if (!t.outputSchema.required.includes(k)) fail(`${t.name}: outputSchema does not require ${k}`);
  }
  if (t.outputSchema.properties.disclaimer.const !== tools.disclaimer) fail(`${t.name}: disclaimer const differs`);
  if (t.inputSchema.additionalProperties !== false) fail(`${t.name}: inputSchema accepts unknown properties`);
  if (!t.inputSchema.properties.state || t.inputSchema.required.includes("state")) fail(`${t.name}: state must be an optional input`);
  // disposition 28: a description describes. It names no other tool, gives no orders, and links nowhere.
  const others = EXPECTED.filter((n) => n !== t.name);
  if (others.some((n) => t.description.includes(n))) fail(`${t.name}: description names another tool`);
  if (/https?:\/\/|\byou (must|should)\b|\balways\b|\bnever\b|\bdo not\b|\bbefore (calling|using)\b/i.test(t.description)) fail(`${t.name}: description instructs or links`);
}
// The embedded record schemas in tool outputs are the record schemas, not copies that drifted.
const strip = ({ $schema, $id, title, ...rest }) => rest;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const gt = tools.tools[1].outputSchema.properties;
if (!same(gt.task, strip(schemas.task))) fail("get_task: embedded task schema differs from schemas/task.schema.json");
if (!same(gt.state.anyOf[0].properties.versions.items, strip(schemas.state_version))) fail("get_task: embedded state_version schema differs");
if (!same(tools.tools[2].outputSchema.properties.offices.items, strip(schemas.agency))) fail("find_office: embedded agency schema differs");
ok("tools.json validates: three tools, names and titles as CONFIG states, outputs require source_url, last_checked, and disclaimer");

// ---------------------------------------------------------------- 8. tool examples
function normalizeState(value) {
  // Reference implementation of tools.json state_input.normalization.
  const v = String(value).trim().toLowerCase();
  const hit = jurisdictions.find((j) => j.code.toLowerCase() === v || j.name.toLowerCase() === v);
  return hit ? hit.code : null;
}
const examples = readJson("fixtures/tool_examples.json");
const perTool = {};
for (const ex of examples.examples) {
  const c = compiled[ex.tool];
  const label = `example ${ex.tool} (${ex.case})`;
  if (!c) {
    fail(`${label}: unknown tool`);
    continue;
  }
  perTool[ex.tool] = (perTool[ex.tool] ?? 0) + 1;
  const inputValid = c.input ? c.input(ex.input) : false;
  const bytes = Buffer.byteLength(JSON.stringify(ex.output));
  if (bytes > c.tool.limits.max_response_bytes) fail(`${label}: ${bytes} bytes exceeds the limit`);
  if (ex.is_error) {
    check(errorValidate, ex.output, label);
    const code = ex.output.error.code;
    if (!c.tool.errors.some((e) => e.code === code)) fail(`${label}: tool does not declare error ${code}`);
    if (code === "invalid_input" && inputValid) fail(`${label}: input passes inputSchema but the example is invalid_input`);
    if (code !== "invalid_input" && !inputValid) fail(`${label}: input fails inputSchema`);
    if (code === "invalid_state") {
      if (normalizeState(ex.input.state) !== null) fail(`${label}: state is accepted by the normalization rule`);
      const want = jurisdictions.map((j) => `${j.name} (${j.code})`);
      if (!same(ex.output.error.accepted_values, want)) fail(`${label}: accepted_values is not jurisdictions.json`);
    }
  } else {
    if (!inputValid) fail(`${label}: input fails inputSchema`);
    check(c.output, ex.output, label);
    if ("state" in ex.input) {
      const code = normalizeState(ex.input.state);
      if (code === null) fail(`${label}: state is rejected by the normalization rule`);
      else if (ex.output.state?.code !== code) fail(`${label}: output state is not ${code}`);
    }
    if (ex.output.state?.status === "no_state_record" && ex.output.state.message !== tools.messages.no_state_record) fail(`${label}: wrong no-state message`);
  }
}
for (const n of EXPECTED) if ((perTool[n] ?? 0) < 2) fail(`examples: ${n} needs a success and an error example`);
for (const a of examples.state_input_cases.accepted) {
  if (normalizeState(a.input) !== a.code) fail(`state input '${a.input}' should normalize to ${a.code}`);
}
for (const r of examples.state_input_cases.rejected) {
  if (normalizeState(r) !== null) fail(`state input '${r}' should be rejected`);
}
ok(`fixtures/tool_examples.json: ${examples.examples.length} examples validate against the tool schemas and size limits`);

// ---------------------------------------------------------------- 9. no field can hold state or local prose
function leaves(node, path, out) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    node.forEach((n, i) => leaves(n, `${path}[${i}]`, out));
    return out;
  }
  const isString = node.type === "string" || (Array.isArray(node.type) && node.type.includes("string"));
  if (isString) out.push({ path, node });
  for (const [k, v] of Object.entries(node)) if (typeof v === "object") leaves(v, `${path}/${k}`, out);
  return out;
}
const sv = schemas.state_version;
for (const { path, node } of leaves(sv, "", [])) {
  const bounded = "enum" in node || "const" in node || node.format === "uri" || node.format === "date" || node.format === "date-time" || (typeof node.maxLength === "number" && node.maxLength <= 200);
  if (!bounded) fail(`state_version schema: ${path} is a string with no cap of 200 characters or fewer`);
}
if (sv.additionalProperties !== false) fail("state_version schema: unknown properties are allowed");
const stateRule = schemas.agency.allOf?.[0]?.then?.properties ?? {};
if (stateRule.description?.type !== "null" || stateRule.other_fields?.maxItems !== 0) fail("agency schema: a state office can hold free text");
for (const a of records.agency.filter((x) => x.kind === "state_office")) {
  if (a.description !== null || a.other_fields.length) fail(`agency ${a.id}: state office holds free text`);
}
ok("state_version and state-office fields are facts and links only: every string is capped, an enum, a date, or a URL");

// ---------------------------------------------------------------- report
for (const p of passed) console.log(`ok    ${p}`);
if (problems.length) {
  for (const p of problems) console.error(`FAIL  ${p}`);
  console.error(`\nvalidate:contract FAILED with ${problems.length} problem(s)`);
  process.exit(1);
}
console.log("\nvalidate:contract passed");
