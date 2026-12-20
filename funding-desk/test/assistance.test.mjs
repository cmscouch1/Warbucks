import assert from "node:assert/strict";
import test from "node:test";
import { assist } from "../assistant.mjs";
import { contextFor, defaultSelection } from "../src/assistance.js";

test("a missing-work request does not preselect drafts", () => {
  const fields = [{ label: "Career goals", prompt: "Describe your career goals", kind: "document", format: "docx" }];
  const proposals = [
    {
      index: 0,
      label: "Career goals",
      prompt: "Describe your career goals",
      kind: "document",
      format: "docx",
      text: "I plan to teach chemistry.",
      evidence: ["goals"],
      missing: "",
    },
  ];
  assert.deepEqual(defaultSelection(fields, proposals, "What is still missing?"), []);
  assert.deepEqual(defaultSelection(fields, proposals, "Fill what you can"), [0]);
});

test("manual listings keep the award and summary the search needs", async () => {
  const listing = {
    id: "manual:1",
    source: "manual",
    title: "Campus award",
    sponsor: "College",
    type: "Scholarship",
    deadline: "2027-05-01",
    amount: 1000,
    award: "$1,000",
    summary: "Robotics scholarships for undergraduates",
  };
  const shared = contextFor({
    profile: { kind: "Individual", topics: "", location: "", school: "", major: "", project: "", organization: "" },
    scope: "Discover",
    listings: [listing],
  });
  assert.equal(shared.listings[0].summary, listing.summary);
  assert.equal(shared.listings[0].amount, 1000);
  const result = await assist(
    {
      request: "robotics scholarships under $2,000",
      profile: { kind: "Individual" },
      scope: "Discover",
      listings: [listing],
    },
    { snapshot: () => ({ items: [], sources: [], today: "2026-12-20" }), detail: async () => null },
    async (_system, data) =>
      data.listings
        ? { message: "One award.", matches: [{ id: listing.id, reason: "Campus award for robotics." }] }
        : {},
  );
  assert.deepEqual(
    result.matches.map((row) => row.id),
    [listing.id],
  );
});
