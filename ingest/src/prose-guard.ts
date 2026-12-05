// The prose guard (node A2 step 7, disposition 22). A state-layer record holds facts and links only. This
// module fails any state-layer string that is longer than the contract's limit, and any notes[] entry that
// holds more than one sentence: the contract defines notes[] as "short factual statements only".
// The build applies it before a record is written; validate:dataset applies it to the written files.

/** contract/CONTRACT.md: "Every string is capped at 200 characters or fewer." */
export const STATE_VERSION_STRING_CAP = 200;
/** contract/CONTRACT.md: "notes[] holds at most five statements of 160 characters." */
export const NOTE_CAP = 160;
/** contract/schemas/agency.schema.json: the largest cap on a field a state office may fill (name, website.text). */
export const STATE_OFFICE_STRING_CAP = 300;

const URL_KEYS = new Set(["url", "office_url", "source_url", "contact_url"]);

/** A sentence end followed by the start of another sentence. */
const SENTENCE_BREAK = /[.!?]["'”’)\]]*\s+["'“‘(\[]*[A-Z]/;
export const moreThanOneSentence = (text: string): boolean => SENTENCE_BREAK.test(text.trim());

function strings(value: unknown, path: string, out: { path: string; key: string; text: string }[], key = ""): void {
  if (typeof value === "string") out.push({ path, key, text: value });
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out, key));
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) strings(v, path ? `${path}.${k}` : k, out, k);
}

function capProblems(record: unknown, cap: number): string[] {
  const found: { path: string; key: string; text: string }[] = [];
  strings(record, "", found);
  const problems: string[] = [];
  for (const s of found) {
    if (/[\r\n]/.test(s.text)) problems.push(`${s.path} holds a line break`);
    if (URL_KEYS.has(s.key)) continue;
    if (s.text.length > cap) problems.push(`${s.path} is ${s.text.length} characters; the limit is ${cap}`);
  }
  return problems;
}

export function stateVersionProseProblems(input: object): string[] {
  const record = input as { notes?: unknown };
  const problems = capProblems(record, STATE_VERSION_STRING_CAP);
  const notes = Array.isArray(record.notes) ? record.notes : [];
  notes.forEach((n, i) => {
    if (typeof n !== "string") return;
    if (n.length > NOTE_CAP) problems.push(`notes[${i}] is ${n.length} characters; the limit is ${NOTE_CAP}`);
    if (moreThanOneSentence(n)) problems.push(`notes[${i}] holds more than one sentence; a note is one short factual statement`);
  });
  return problems;
}

export function stateOfficeProseProblems(input: object): string[] {
  const record = input as { description?: unknown; other_fields?: unknown };
  const problems = capProblems(record, STATE_OFFICE_STRING_CAP);
  if (record.description !== null) problems.push("description is not null; a state office holds no free text");
  if (!Array.isArray(record.other_fields) || record.other_fields.length) problems.push("other_fields is not empty; a state office holds no free text");
  return problems;
}
