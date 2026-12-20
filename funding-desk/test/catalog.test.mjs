import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { catalog, interval } from "../catalog.mjs";

const federal = {
  id: "grants:364294", source: "grants", number: "27501",
  title: "Robotics", sponsor: "National Science Foundation",
  url: "https://www.grants.gov/search-results-detail/364294",
  posted: "2026-12-01", deadline: "2076-12-01",
};
const solicitation = {
  ...federal, id: "nsf:27-501", source: "nsf", number: "NSF 27-501",
  url: "https://www.nsf.gov/funding/opportunities/frr/nsf27-501/solicitation",
  posted: null, deadline: null,
};
const source = (row) => ({ id: row.source, list: async () => [row] });
async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), "desk-catalog-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("merged notices have stable provenance, original dates and consistent counts in either order", async (t) => {
  for (const pair of [[federal, solicitation], [solicitation, federal]]) {
    const store = await catalog(pair.map(source), await directory(t));
    await store.refresh();
    const { items, sources } = store.snapshot("2026-12-19");
    assert.equal(items.length, 1);
    const [item] = items;
    assert.equal(item.id, solicitation.id);
    assert.equal(item.posted, federal.posted);
    assert.deepEqual(item.sourceIds, ["nsf", "grants"]);
    assert.deepEqual(item.listingIds, [solicitation.id, federal.id]);
    assert.equal(item.deadline, null);
    assert.equal(item.rawDeadline, federal.deadline);
    assert.deepEqual(sources.map((s) => s.count), [1, 1]);
  }
});

test("multiple NSF rounds cannot inherit one federal close or outlive a finite schedule", async (t) => {
  const store = await catalog([
    source({ ...federal, deadline: "2027-02-11" }),
    source({ ...solicitation, schedule: "February 11, 2027\nFebruary 10, 2028", lastDeadline: "2028-02-10" }),
  ], await directory(t));
  await store.refresh();
  const current = store.snapshot("2027-07-01");
  assert.equal(current.items[0].deadline, null);
  assert.deepEqual(current.expired, {});
  assert.deepEqual(current.sources.map((s) => s.count), [1, 1]);
  const expired = store.snapshot("2028-02-11");
  assert.equal(expired.items.length, 0);
  assert.deepEqual(expired.expired, { [solicitation.id]: "2028-02-10", [federal.id]: "2028-02-10" });
  assert.deepEqual(expired.sources.map((s) => s.count), [0, 0]);
});

test("expiry index includes only confirmed past dates and survives cache reload", async (t) => {
  const dir = await directory(t);
  const nsf = source({ ...solicitation, number: "NSF 26-526", id: "nsf:26-526", lastDeadline: "2026-10-23" });
  const grant = source({ ...federal, deadline: "2026-12-19" });
  const store = await catalog([grant, nsf], dir);
  await store.refresh();
  assert.deepEqual(store.snapshot("2026-12-19").expired, { "nsf:26-526": "2026-10-23" });
  const restored = await catalog([grant, nsf], dir);
  assert.deepEqual(restored.snapshot("2026-12-20").expired, {
    "nsf:26-526": "2026-10-23",
    [federal.id]: "2026-12-19",
  });
  grant.list = async () => [federal];
  await restored.refresh(true);
  assert.deepEqual(restored.snapshot("2026-12-20").expired, { "nsf:26-526": "2026-10-23" });
});

test("bad cache cannot break other sources and failed loads retry without losing valid data", async (t) => {
  const dir = await directory(t);
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  t.mock.method(console, "warn", () => {});
  await writeFile(join(dir, "grants.json"), JSON.stringify({ updated: now, rows: {} }));
  const grants = source(federal);
  const store = await catalog([grants, source(solicitation)], dir);
  assert.equal(store.snapshot().items.length, 0);
  await store.refresh();
  grants.list = async () => [federal, federal];
  await store.refresh(true);
  assert.match(store.snapshot().sources[0].error, /failed/);
  assert.equal(store.snapshot().items.length, 1);
  grants.list = async () => [federal];
  Date.now.mock.mockImplementation(() => now + 5 * 60_000);
  await store.refresh();
  assert.equal(store.snapshot().sources[0].error, null);
});

test("a closed notice leaves the current catalog", async (t) => {
  const store = await catalog([source({ ...federal, deadline: null, closed: true })], await directory(t));
  await store.refresh();
  const { items, expired } = store.snapshot("2026-12-20");
  assert.equal(items.length, 0);
  assert.equal(expired[federal.id], "2026-12-20");
});

test("startup reuses fresh snapshots but refreshes at the original six-hour boundary", async (t) => {
  const dir = await directory(t);
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  const grants = source(federal);
  const list = t.mock.method(grants, "list");
  await (await catalog([grants], dir)).refresh();
  Date.now.mock.mockImplementation(() => now + interval - 1);
  const restored = await catalog([grants], dir);
  await restored.refresh();
  assert.equal(list.mock.callCount(), 1);
  Date.now.mock.mockImplementation(() => now + interval);
  await restored.refresh();
  assert.equal(list.mock.callCount(), 2);
});
