import assert from "node:assert/strict";
import test from "node:test";
import { applicationListing, discover, filters, indexListings, toggleBookmark } from "../src/discovery.js";

const federal = {
  id: "grants:364347",
  source: "grants",
  sponsor: "U.S. National Science Foundation",
  number: "27-504",
  title: "Designing Materials",
  type: "Grant",
  deadline: "2027-02-01",
};
const nsf = {
  ...federal,
  id: "nsf:27-504",
  source: "nsf",
  sponsor: "National Science Foundation",
  number: "NSF 27-504",
};
const merged = {
  ...nsf,
  sourceIds: ["nsf", "grants"],
  listingIds: [nsf.id, federal.id],
};
const sources = [
  { id: "grants", name: "Grants.gov" },
  { id: "nsf", name: "National Science Foundation" },
];

test("legacy drafts and bookmarks resume even after an intervening merge disappears", () => {
  for (const [saved, current] of [[federal, nsf], [nsf, federal]]) {
    const app = { item: saved, fields: [{ text: "My answer" }] };
    const find = indexListings([app], (x) => x.item);
    assert.equal(find(merged), app);
    assert.equal(find(current), app);
    assert.equal(indexListings([current])(saved), current);
    assert.deepEqual(toggleBookmark({ [saved.id]: saved }, current), {});
    assert.deepEqual(toggleBookmark({ [saved.id]: saved, [current.id]: current }, current), {});
  }
});

test("identity accepts compact NSF numbers and URLs but preserves exact drafts and unrelated sponsors", () => {
  const find = indexListings([nsf]);
  assert.equal(find({ ...federal, sponsor: "NSF", number: 27504 }), nsf);
  assert.equal(find({ ...federal, number: null, url: "https://www.nsf.gov/nsf27-504/solicitation" }), nsf);
  assert.equal(find({ ...federal, sponsor: "Another Foundation" }), undefined);
  assert.equal(find({ ...federal, source: "manual" }), undefined);
  assert.equal(find({ ...federal, number: "27-505" }), undefined);
  for (const pair of [[federal, nsf], [nsf, federal]]) {
    const exact = indexListings(pair);
    assert.equal(exact(federal), federal);
    assert.equal(exact(nsf), nsf);
  }
});

test("application cards retain both sets of aliases across source transitions", () => {
  for (const [saved, current] of [[merged, federal], [merged, nsf], [nsf, federal], [federal, nsf]]) {
    const card = applicationListing(saved, current);
    assert.equal(card.id, saved.id);
    assert.deepEqual([...card.sourceIds].sort(), ["grants", "nsf"]);
    assert.deepEqual([...card.listingIds].sort(), [federal.id, nsf.id]);
    for (const { id, name } of sources) {
      const query = { ...filters, source: id, q: name };
      assert.deepEqual(discover([card], query, {}, "2026-12-19", sources), [card]);
    }
  }
});

test("display name search is scoped to actual providers and still works without a source list", () => {
  const other = { ...federal, id: "ca:42", source: "ca" };
  const query = { ...filters, q: "GRANTS.GOV materials" };
  assert.deepEqual(discover([other, merged, federal], query, {}, "2026-12-19", sources), [merged, federal]);
  assert.deepEqual(discover([other, merged, federal], query, {}, "2026-12-19"), []);
});
