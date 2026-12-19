import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { catalog } from "../catalog.mjs";
import { californiaGrant } from "../california.mjs";
import { fit, budget, suggest, problem } from "../src/engine.js";
import { field, extract, pdfFields } from "../src/requirements.js";
import { discover, filters } from "../src/discovery.js";
import { packet } from "../src/files.js";

const item = {
  id: "a:1",
  type: "Grant",
  title: "Physics outreach",
  sponsor: "National Science Foundation",
  number: "27-504",
  source: "a",
  deadline: "2027-01-01",
  url: "https://example.org/1",
};

test("coalesces simultaneous refreshes, merges duplicate NSF notices and retains good data on failure", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "funding-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  let calls = 0;
  const a = {
    id: "a",
    list: async () => {
      calls++;
      return [item];
    },
  };
  const b = {
    id: "b",
    list: async () => [
      {
        ...item,
        id: "b:1",
        source: "b",
        number: "NSF 27-504",
        url: "https://example.org/solicitation",
        deadline: null,
      },
    ],
  };
  const store = await catalog([a, b], path);
  await Promise.all([store.refresh(), store.refresh()]);
  assert.equal(calls, 1);
  const [merged] = store.snapshot("2027-01-01").items;
  assert.equal(merged.deadline, item.deadline);
  assert.equal(merged.alternate, item.url);
  assert.equal(store.snapshot("2027-01-01").items.length, 1);
  assert.equal(store.snapshot("2027-01-02").items.length, 0);
  const restored = await catalog([a, b], path);
  a.list = async () => {
    throw Error("test failure");
  };
  b.list = async () => [{ ...item, source: "b", id: "b:2", number: "27-505", deadline: null }];
  const warning = t.mock.method(console, "warn", () => {});
  await restored.refresh(true);
  assert.equal(warning.mock.callCount(), 1);
  assert.equal(restored.snapshot("2027-01-01").items.length, 2);
  assert.equal(restored.snapshot("2027-01-02").items.length, 1);
  assert.match(restored.snapshot().sources[0].error, /failed/);
  assert.equal(restored.detail("https://example.org"), null);
});

test("PDF labels remain distinct and bind to the original field name", () => {
  const labels = ["Full_Name", "Dup_Name", "Dup Name"];
  const fields = pdfFields(labels.map((label) => ({ label })));
  assert.deepEqual(fields.map((f) => f.label), ["Full Name", "Dup_Name", "Dup Name"]);
  assert.deepEqual(fields.map((f) => f.pdfName), labels);
});

test("state funding ceiling is per award, not total program size", () => {
  const row = californiaGrant({
    PortalID: 5,
    Title: "Science",
    EstAmounts: "Between $15,000.00 and $25,000.00",
    EstAvailFunds: "$2,000,000",
    LOI: "Yes",
  });
  assert.equal(row.amount, 25000);
  assert.equal(row.deadline, null);
  assert.equal(extract(row.detail.instructions)[0].label, "Letter of intent");
});

test("filtering combines date, amount, terms and source, without treating missing data as known", () => {
  const pool = [
    { ...item, amount: 5000 },
    { ...item, amount: null },
    { ...item, deadline: null, amount: 9000 },
  ];
  assert.deepEqual(
    discover(
      pool,
      { ...filters, q: "physics foundation", source: "a", minimum: 4000, within: 7 },
      {},
      "2026-12-25",
    ),
    [pool[0]],
  );
  assert.equal(discover(pool, { ...filters, sort: "amount" }, {})[0], pool[2]);
  assert.equal(
    fit(
      {
        ...item,
        eligibility: "Proposals may only be submitted by the following:\n-Institutions of Higher Education",
      },
      { kind: "Individual" },
    ).conflict,
    true,
  );
});

test("separates transcript instructions, proof and statements from FAQ and review questions", () => {
  const result = extract(`Transcripts must display:
Student name
School name
Credit hours for each course
Copy of the most recently filed IRS Form 1040 used for the Financial Information section of the application. Please black out social security numbers.
A statement of educational and career goals and objectives
One online recommendation form must be submitted.
Content of a 300-word essay
Questions you might still be wondering.
How do I apply for your program?
Essay: Explain why you should apply?`);
  assert.deepEqual(
    result.map((x) => x.kind),
    ["proof", "proof", "document", "proof", "document"],
  );
  assert.match(result[0].prompt, /Credit hours/);
  assert.equal(result.at(-1).maxWords, 300);
  assert.deepEqual(
    extract("A. Merit Review Principles and Criteria\nHow should you score the proposal?"),
    [],
  );
  assert.deepEqual(extract("Do not submit a budget.\nNo essay required."), []);
});

test("respects sponsor prefixes and selects only supplied, relevant sentences within limits", () => {
  const profile = {
    project: "Learning lab",
    name: "Sam Lee",
    goals: "I want to study nursing. I plan to study physics.",
    need: "My tuition is unpaid.",
  };
  const title = extract(
    'Proposal Title:\nProposal titles must begin with "DMREF: " followed by the project title.',
  )[0];
  assert.equal(suggest(title, profile, item).text, "DMREF: Learning lab");
  const [name, essay] = extract("ApplicantName\nEssay: Describe your career goals (5 words)", true);
  assert.equal(suggest(name, profile, item).text, "Sam Lee");
  assert.equal(suggest(essay, profile, item).text, "I plan to study physics.");
  assert.equal(suggest(essay, profile, { title: "Nursing" }).text, "I want to study nursing.");
  assert.equal(suggest(field("Parent name"), profile, item).text, "");
  assert.equal(suggest(field("I certify these goals"), profile, item).text, "");
  assert.equal(suggest(field("Transcript", "Goals", "proof"), profile, item).text, "");
  assert.match(problem(essay, "too many words in this response"), /Over/);
  assert.match(problem(field("At least 10 words"), "Too short"), /At least/);
  assert.match(problem(field("Maximum 5 characters"), "123456"), /Over/);
});

test("totals budget cents, refuses invalid input, and requires review before packet export", async () => {
  const { text } = budget("Travel: 50.10\nBooks: 20.20");
  assert.match(text, /Total,70\.30$/);
  assert.equal(budget("Travel: 50\nOther: unknown").text, "");
  const f = { ...field("Budget", "Budget", "budget"), text };
  await assert.rejects(packet({ item, fields: [f] }), /Review/);
  const files = unzipSync(await packet({ item, fields: [{ ...f, reviewed: true }] }));
  assert.equal(strFromU8(files["1-Budget.csv"]), text);
  assert.match(strFromU8(files["Review checklist.txt"]), /Physics outreach/);
});
