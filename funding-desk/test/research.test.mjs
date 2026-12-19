import assert from "node:assert/strict";
import test from "node:test";
import { research } from "../research.mjs";

const items = [
  {
    id: "a",
    title: "Robotics grant",
    sponsor: "NSF",
    type: "Grant",
    summary: "Robotics research",
    source: "nsf",
    amount: 50000,
    award: "$50,000",
    deadline: "2027-03-01",
  },
  {
    id: "b",
    title: "Arts scholarship",
    sponsor: "City",
    type: "Scholarship",
    summary: "Painting awards",
    source: "manual",
    amount: 1000,
    award: "$1,000",
    deadline: "2027-04-01",
  },
  {
    id: "c",
    title: "Climate fellowship",
    sponsor: "Lab",
    type: "Fellowship",
    summary: "Climate science",
    source: "nsf",
    amount: 20000,
    award: "$20,000",
    deadline: "2027-02-01",
  },
];

test("research keeps only real ids and stated constraints", async () => {
  const calls = [];
  const ask = async (system, data) => {
    calls.push({ system, data });
    if (calls.length === 1)
      return {
        query: "robotics",
        terms: ["robotics"],
        type: "Grant",
        source: "nsf",
        minimum: 10000,
        within: null,
        sort: "featured",
      };
    return {
      message: "One robotics grant fits.",
      matches: [
        { id: "a", reason: "NSF robotics research, award $50,000." },
        { id: "missing", reason: "Invented" },
        { id: "b", reason: "Wrong type" },
      ],
    };
  };
  const result = await research(
    {
      request: "Find NSF robotics grants over $10,000",
      profile: { kind: "Individual", topics: "robotics" },
      items,
      sources: [{ id: "nsf", name: "National Science Foundation" }],
      today: "2026-12-19",
    },
    ask,
    async (id) => ({
      summary: "Full notice for " + id,
      eligibility: "Institutions",
      instructions: "Project summary",
    }),
  );
  assert.equal(calls.length, 2);
  assert.deepEqual(result.matches, [{ id: "a", reason: "NSF robotics research, award $50,000." }]);
  assert.match(result.message, /robotics/i);
  assert.equal(calls[1].data.listings[0].id, "a");
  assert.ok(calls[1].data.listings.every((row) => row.id !== "b"));
});

test("a malformed model reply does not invent matches", async () => {
  let n = 0;
  const result = await research(
    { request: "climate fellowships", profile: {}, items, sources: [], today: "2026-12-19" },
    async () =>
      ++n === 1 ? { terms: ["climate"] } : { message: "No", matches: [{ id: "nope", reason: "x" }] },
    async () => null,
  );
  assert.deepEqual(
    result.matches.map((row) => row.id),
    ["c"],
  );
  assert.ok(result.matches.every((row) => row.id !== "nope"));
});

test("the requester's words and notice text decide the shortlist", async () => {
  const calls = [];
  const hidden = [
    {
      id: "chem",
      title: "Campus award",
      sponsor: "College",
      type: "Scholarship",
      summary: "General undergraduate award",
      source: "america",
      amount: 2000,
      award: "$2,000",
      deadline: "2027-05-01",
    },
    {
      id: "art",
      title: "Studio scholarship",
      sponsor: "City",
      type: "Scholarship",
      summary: "Painting awards",
      source: "america",
      amount: 1000,
      award: "$1,000",
      deadline: "2027-04-01",
    },
  ];
  const result = await research(
    {
      request: "Find scholarships for a chemistry student",
      profile: { kind: "Individual", topics: "robotics" },
      items: hidden,
      sources: [{ id: "america", name: "Scholarship America" }],
      today: "2026-12-19",
    },
    async (system, data) => {
      calls.push(data);
      if (calls.length === 1) return { terms: ["painting"], type: "Grant", within: 7, sort: "featured" };
      return { message: "No", matches: [{ id: "art", reason: "Studio scholarship for painting." }] };
    },
    async (id) =>
      id === "chem"
        ? { summary: "Awards for chemistry majors", eligibility: "Undergraduate chemistry students", instructions: "" }
        : {
            summary: "Painting awards",
            eligibility: "Art students. Teacher recommendation required.",
            instructions: "Ask a teacher who knows you well.",
          },
  );
  assert.equal(calls[1].listings.length, 1);
  assert.equal(calls[1].listings[0].id, "chem");
  assert.match(calls[1].listings[0].excerpt, /chemistry/i);
  assert.deepEqual(
    result.matches.map((row) => row.id),
    ["chem"],
  );
  assert.match(result.matches[0].reason, /chemistry/i);
});

test("a generic word cannot admit a listing that misses the requested topic", async () => {
  const result = await research(
    {
      request: "Find chemistry research grants",
      profile: {},
      items: [
        {
          id: "chem",
          title: "MPS Chemistry Research Programs",
          sponsor: "NSF",
          type: "Grant",
          summary: "Chemical sciences",
          source: "nsf",
          amount: 1,
          award: "$1",
          deadline: "2027-05-01",
        },
        {
          id: "other",
          title: "Opioid countermeasures",
          sponsor: "NIH",
          type: "Grant",
          summary: "Chemical threats research",
          source: "grants",
          amount: 1,
          award: "$1",
          deadline: "2027-05-01",
        },
      ],
      sources: [],
      today: "2026-12-19",
    },
    async (_system, data) =>
      data.listings
        ? {
            message: "Both grants fit the chemistry request.",
            matches: [
              { id: "other", reason: "Opioid countermeasures research on chemical threats." },
              { id: "chem", reason: "MPS Chemistry Research Programs supports chemistry and teaching." },
            ],
          }
        : { terms: ["research"], type: "Grant" },
    async () => null,
  );
  assert.deepEqual(
    result.matches.map((row) => row.id),
    ["chem"],
  );
  assert.doesNotMatch(result.matches[0].reason, /teaching/i);
});
