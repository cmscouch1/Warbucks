import { test } from "node:test";
import assert from "node:assert/strict";
import { openDesk } from "../src/desk.js";
import { applicationListing, discover, filters, indexListings, toggleBookmark } from "../src/discovery.js";

const item = {
  id: "grants:1",
  source: "grants",
  title: "Robotics",
  type: "Grant",
  sponsor: "NSF",
  amount: null,
};
const file = { id: "file-1", name: "original.pdf" };
const app = { item, fields: [{ label: "Proof", prompt: "Upload", file }] };
function memory(initial = null) {
  return {
    raw: initial,
    full: false,
    getItem() {
      return this.raw;
    },
    setItem(key, value) {
      if (this.full) throw Error("quota");
      this.raw = value;
    },
  };
}

test("loading broken storage neither crashes nor writes over recoverable content", () => {
  const invalid = [
    { apps: { a: null } },
    { apps: { wrongKey: app } },
    { apps: { [item.id]: { ...app, fields: [{ ...app.fields[0], text: 123 }] } } },
    { saved: { [item.id]: { ...item, listingIds: {} } } },
    { saved: { [item.id]: { ...item, links: [null] } } },
  ];
  for (const raw of [
    "{",
    "{}",
    ...invalid.map((patch) => JSON.stringify({ profile: {}, saved: {}, apps: {}, ...patch })),
  ]) {
    const source = memory(raw);
    const desk = openDesk(() => source);
    assert.match(desk.snapshot().error, /preserved/);
    desk.commit({ saved: { [item.id]: item } });
    assert.equal(source.raw, raw);
  }
  const unavailable = openDesk(() => {
    throw Error("blocked");
  });
  assert.match(unavailable.commit({ profile: { name: "A" } }).error, /unavailable/);
});

test("legacy limits reopen only the affected answer and preserve the original desk until an edit", () => {
  const answer = {
    label: "Goals",
    prompt: "Describe your goals",
    text: "My draft",
    reviewed: true,
    minWords: 1,
    maxWords: 250.5,
    maxChars: Number.MAX_SAFE_INTEGER + 1,
  };
  const proof = { ...app.fields[0], kind: "proof", reviewed: true };
  const legacy = {
    profile: { name: "Sam" },
    saved: { [item.id]: item },
    apps: { [item.id]: { item, fields: [answer, proof] } },
  };
  const raw = JSON.stringify(legacy);
  const source = memory(raw);
  const store = openDesk(() => source);
  const { desk, error } = store.snapshot();
  assert.equal(error, "");
  assert.equal(source.raw, raw);
  assert.deepEqual(desk.profile, legacy.profile);
  assert.deepEqual(desk.saved, legacy.saved);
  const [repaired, untouched] = desk.apps[item.id].fields;
  assert.deepEqual(repaired, {
    label: answer.label,
    prompt: answer.prompt,
    text: answer.text,
    reviewed: false,
    minWords: 1,
    maxWords: 250,
  });
  assert.deepEqual(untouched, proof);
  const result = store.commit({ profile: { name: "Sam Lee" } });
  assert.deepEqual(result.removed, []);
  assert.equal(result.desk.apps, desk.apps);
  assert.deepEqual(openDesk(() => source).snapshot(), { desk: result.desk, error: "" });
});

test("commits repair unusable limits before serialization without breaking saveApp identity", () => {
  const source = memory();
  const store = openDesk(() => source);
  const valid = {
    label: "Name",
    prompt: "Name",
    reviewed: true,
    text: "Sam Lee",
    hardMinChars: 0,
    hardMaxChars: null,
  };
  const invalid = {
    ...valid,
    minWords: 1.2,
    maxWords: Infinity,
    minChars: -4,
    maxChars: 80,
    hardMinChars: NaN,
    hardMaxChars: Number.MAX_SAFE_INTEGER + 1,
  };
  const incoming = { item, fields: [valid, invalid], pdf: file };
  const apps = { [item.id]: incoming };
  const result = store.commit({ apps });
  assert.equal(result.error, "");
  assert.equal(result.desk.apps[item.id], incoming);
  assert.equal(incoming.fields[0], valid);
  assert.equal(invalid.reviewed, true);
  assert.deepEqual(incoming.fields[1], {
    label: "Name",
    prompt: "Name",
    text: "Sam Lee",
    reviewed: false,
    minWords: 2,
    maxChars: 80,
  });
  assert.deepEqual(openDesk(() => source).snapshot(), { desk: result.desk, error: "" });

  const fields = [
    valid,
    { ...incoming.fields[1], reviewed: true },
    { ...valid, reviewed: false, hardMaxChars: 0 },
  ];
  const reviewed = { ...incoming, fields };
  const next = store.commit({ apps: { [item.id]: reviewed } });
  assert.equal(next.desk.apps[item.id], reviewed);
  assert.equal(next.desk.apps[item.id].fields, fields);
  assert.equal(fields[1].reviewed, true);
  assert.equal(fields[2].hardMaxChars, 0);
  assert.deepEqual(openDesk(() => source).snapshot(), { desk: next.desk, error: "" });
});

test("failed metadata writes never orphan previously durable files or accept new attachments", () => {
  const source = memory();
  const desk = openDesk(() => source);
  assert.equal(source.raw, null);
  desk.commit({ apps: { [item.id]: app } });
  source.full = true;
  const change = desk.commit({ apps: {} });
  assert.ok(change.error);
  assert.equal(change.removed, undefined);
  assert.deepEqual(openDesk(() => source).snapshot().desk.apps[item.id], app);
  const failed = desk.commit({ apps: { b: { ...app, pdf: { id: "new" } } } });
  assert.equal(failed.desk.apps.b, undefined);
  source.full = false;
  const recovered = desk.commit({ profile: { name: "New name" } });
  assert.deepEqual(recovered.removed, [file]);
  assert.equal(recovered.error, "");
  assert.deepEqual(JSON.parse(source.raw).apps, {});
});

test("a stale tab cannot overwrite another tab's draft or remove its attachments", () => {
  const source = memory();
  const first = openDesk(() => source);
  first.commit({ apps: { [item.id]: app } });
  const second = openDesk(() => source);
  first.commit({ apps: { [item.id]: { ...app, status: "Submitted" } } });
  const stale = second.commit({ apps: {} });
  assert.match(stale.error, /another tab/);
  assert.equal(stale.removed, undefined);
  assert.equal(JSON.parse(source.raw).apps[item.id].status, "Submitted");
});

test("merged federal listings remain searchable and addressable by either identity", () => {
  const merged = {
    ...item,
    id: "nsf:27-501",
    source: "nsf",
    sourceIds: ["nsf", "grants"],
    listingIds: ["nsf:27-501", item.id],
  };
  assert.equal(indexListings([merged])(item), merged);
  assert.equal(indexListings([app], (x) => x.item)(merged), app);
  assert.deepEqual(discover([merged], { ...filters, source: "grants", q: item.id }, {}), [merged]);
  assert.deepEqual(discover([merged], { ...filters, minimum: "0" }, {}), []);
  const saved = { [item.id]: item, [merged.id]: { ...item, id: merged.id } };
  assert.deepEqual(toggleBookmark(saved, merged), {});
  assert.deepEqual(toggleBookmark({}, merged), { [merged.id]: merged });
});

test("application cards and editors use the new schedule without replacing the saved notice", () => {
  const saved = { ...item, deadline: "2026-12-01", instructions: "Version 1" };
  const current = {
    ...item,
    id: "nsf:27-501",
    deadline: null,
    schedule: "Multiple rounds",
    instructions: "Version 2",
  };
  const updated = applicationListing(saved, current);
  assert.deepEqual(
    [updated.id, updated.deadline, updated.schedule, updated.instructions],
    [item.id, null, current.schedule, saved.instructions],
  );
  assert.equal(applicationListing({ ...saved, detailDeadline: true }, item).deadline, saved.deadline);
  assert.equal(applicationListing(saved, { ...item, deadline: "2027-03-01" }).deadline, "2027-03-01");
  assert.equal(applicationListing(saved, undefined), saved);
});
