import assert from "node:assert/strict";
import test from "node:test";
import { draftApplication } from "../drafting.mjs";

const profile = {
  name: "Ravi Patel",
  goals: "I plan to teach chemistry.",
  budget: "Materials: 250",
};
const app = {
  item: {
    title: "Science award",
    sponsor: "Fund",
    source: "manual",
    instructions: "Full name\nDescribe your career goals\nOfficial transcript\nBudget",
  },
  fields: [
    { label: "Full name", prompt: "Full name", kind: "entry", format: "txt" },
    {
      label: "Career goals",
      prompt: "Describe your career goals",
      kind: "document",
      format: "docx",
      maxWords: 80,
    },
    { label: "Transcript", prompt: "Official transcript", kind: "proof", format: "txt" },
    { label: "Budget", prompt: "Budget", kind: "budget", format: "csv" },
  ],
};

test("drafts stay tied to profile facts and never invent proof", async () => {
  const result = await draftApplication(
    { request: "Fill what you can", profile, app, focus: null },
    async () => ({
      message: "Drafted the supported fields.",
      proposals: [
        { index: 0, text: "Someone Else", evidence: ["name"], missing: "" },
        { index: 1, text: "I plan to teach chemistry.", evidence: ["goals"], missing: "" },
        { index: 2, text: "Forged transcript", evidence: [], missing: "" },
        { index: 3, text: "Made up,999", evidence: ["budget"], missing: "" },
        { index: 1, text: "Duplicate", evidence: ["goals"] },
        { index: 9, text: "Nope", evidence: [] },
      ],
    }),
  );
  assert.equal(result.proposals[0].text, "Ravi Patel");
  assert.equal(result.proposals[1].text, "I plan to teach chemistry.");
  assert.equal(result.proposals[2].kind, "proof");
  assert.equal(result.proposals[2].text, "");
  assert.match(result.proposals[3].text, /Materials/);
  assert.equal(result.proposals.length, 4);
});

test("unsupported numbers and a focused revision cannot rewrite other fields", async () => {
  const result = await draftApplication(
    {
      request: "Revise this answer",
      profile,
      app: {
        ...app,
        fields: app.fields.map((f, i) => (i === 1 ? { ...f, text: "I plan to teach chemistry." } : f)),
      },
      focus: 1,
    },
    async () => ({
      proposals: [
        { index: 0, text: "Ravi Patel", evidence: ["name"] },
        { index: 1, text: "I won $9000 in 2019.", evidence: ["goals"], missing: "" },
      ],
    }),
  );
  assert.deepEqual(
    result.proposals.map((p) => p.index),
    [1],
  );
  assert.equal(result.proposals[0].text, "I plan to teach chemistry.");
  assert.doesNotMatch(result.proposals[0].text, /9000|2019/);
});

test("a narrative cannot add a claim the profile does not support", async () => {
  const result = await draftApplication(
    { request: "Write the career goals", profile, app, focus: 1 },
    async () => ({
      text: "I plan to teach chemistry and make a positive impact on student lives.",
      evidence: ["goals"],
      missing: "",
    }),
  );
  assert.equal(result.proposals[0].text, "I plan to teach chemistry.");
  assert.deepEqual(result.proposals[0].evidence, ["goals"]);
  assert.equal(result.proposals[0].missing, "");
});

test("an invented narrative stays blank when the profile has no supporting sentence", async () => {
  const result = await draftApplication(
    {
      request: "Write the career goals",
      profile: { name: "Ravi Patel" },
      app,
      focus: 1,
    },
    async () => ({
      text: "I plan to teach chemistry and make a positive impact on student lives.",
      evidence: ["goals"],
      missing: "",
    }),
  );
  assert.equal(result.proposals[0].text, "");
  assert.match(result.proposals[0].missing, /claim|facts/i);
});

test("a reversed career goal and a borrowed amount are rejected", async () => {
  const result = await draftApplication(
    {
      request: "Revise only my career goals. Do not invent facts.",
      profile: { ...profile, phone: "555-0100", goals: "I plan to teach chemistry after college." },
      app: {
        ...app,
        fields: [
          ...app.fields,
          { label: "Phone", prompt: "Phone number", kind: "entry", format: "txt" },
        ],
      },
      focus: 0,
    },
    async (_instruction, data) => {
      assert.equal(data.field.label, "Career goals");
      assert.equal(data.profile.phone, undefined);
      assert.equal(data.profile.budget, undefined);
      return {
        text: "I do not plan to teach chemistry after college. I won $50.",
        evidence: ["goals"],
        missing: "",
      };
    },
  );
  assert.deepEqual(
    result.proposals.map((proposal) => proposal.label),
    ["Career goals"],
  );
  assert.equal(result.proposals[0].text, "I plan to teach chemistry after college.");
  assert.doesNotMatch(result.proposals[0].text, /do not|\$50/i);
});

test("a whole-number check does not treat 50 as present inside 250", async () => {
  const result = await draftApplication(
    {
      request: "Write the career goals",
      profile,
      app,
      focus: 1,
    },
    async () => ({
      text: "I won $50.",
      evidence: ["goals"],
      missing: "",
    }),
  );
  assert.equal(result.proposals[0].text, "I plan to teach chemistry.");
  assert.doesNotMatch(result.proposals[0].text, /50/);
});

test("a request that names part of a field label drafts only that field", async () => {
  const result = await draftApplication(
    {
      request: "Revise only my career goals",
      profile,
      app: {
        ...app,
        fields: app.fields.map((field, index) =>
          index === 1 ? { ...field, label: "Education and career goals" } : field,
        ),
      },
      focus: 0,
    },
    async (_instruction, data) => {
      assert.equal(data.field.label, "Education and career goals");
      return { text: "I plan to teach chemistry.", evidence: ["goals"], missing: "" };
    },
  );
  assert.deepEqual(
    result.proposals.map((proposal) => proposal.label),
    ["Education and career goals"],
  );
});

test("filling what you can still drafts every field when one field is selected", async () => {
  const result = await draftApplication(
    { request: "Fill what you can", profile, app, focus: 0 },
    async () => ({ text: "I plan to teach chemistry.", evidence: ["goals"], missing: "" }),
  );
  assert.equal(result.proposals.length, 4);
});

test("missing notice fields can be proposed without writing the application", async () => {
  const result = await draftApplication(
    { request: "What do I still need?", profile, app: { item: app.item, fields: [] }, focus: null },
    async () => ({ message: "Detected prompts", proposals: [] }),
  );
  assert.ok(result.proposals.some((p) => p.label === "Full name" || p.prompt === "Full name"));
  assert.ok(result.proposals.every((p) => p.index === null));
});
