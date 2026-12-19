import { fit } from "./engine.js";
import { aliases, identity } from "./identity.js";

export const filters = { type: "All", source: "", minimum: "", within: "", sort: "featured", q: "" };

// A federal notice can acquire or lose an NSF counterpart between refreshes.
// Retain the original storage key when resuming an application or toggling a bookmark.
export function indexListings(items, getItem = (value) => value) {
  const index = new Map();
  for (const value of items) {
    const item = getItem(value);
    index.set(identity(item), value);
    for (const id of item.listingIds || []) index.set(id, value);
  }
  for (const value of items) index.set(getItem(value).id, value);
  return (item) =>
    index.get(item.id) || item.listingIds?.map((id) => index.get(id)).find(Boolean) || index.get(identity(item));
}

export function toggleBookmark(saved, item) {
  const matches = indexListings([item]);
  const remaining = Object.values(saved).filter((x) => !matches(x));
  if (remaining.length === Object.keys(saved).length) remaining.push(item);
  return Object.fromEntries(remaining.map((x) => [x.id, x]));
}

// Keep the sponsor text as it appeared when work started. Only dates from the
// index can be superseded by a new index; some are published in details alone.
export function applicationListing(item, current) {
  if (!current) return item;
  const detailOnly = item.detailDeadline && !current.schedule && !current.rawDeadline && !current.deadline;
  return {
    ...item,
    deadline: detailOnly ? item.deadline : (current.deadline ?? null),
    schedule: current.schedule,
    lastDeadline: current.lastDeadline,
    rawDeadline: current.rawDeadline,
    ...aliases(item, current),
  };
}

export function discover(items, filter, profile, today, sources = []) {
  const providers = new Map(sources.map(({ id, name }) => [id, name]));
  const terms = filter.q.toLowerCase().trim().split(/\s+/);
  const matches = items.filter((item) => {
    if (filter.source && item.source !== filter.source && !item.sourceIds?.includes(filter.source))
      return false;
    if (filter.type !== "All" && filter.type !== item.type) return false;
    if (filter.minimum !== "" && (!Number.isFinite(item.amount) || item.amount < Number(filter.minimum)))
      return false;
    const days = (Date.parse(item.deadline) - Date.parse(today)) / 86400000;
    if (filter.within && !(days >= 0 && days <= Number(filter.within))) return false;
    const text = [
      item.title,
      item.sponsor,
      item.summary,
      item.number,
      item.type,
      item.source,
      providers.get(item.source),
      ...(item.sourceIds || []).map((id) => providers.get(id)),
      item.id,
      ...(item.listingIds || []),
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((x) => text.includes(x));
  });
  const due = (item) => item.deadline || "9999";
  if (filter.sort === "deadline") return matches.sort((a, b) => due(a).localeCompare(due(b)));
  if (filter.sort === "amount") return matches.sort((a, b) => (b.amount || 0) - (a.amount || 0));
  if (filter.sort === "recent") return matches.sort((a, b) => (b.posted || "").localeCompare(a.posted || ""));

  // Rotate types so the largest database doesn't drown out smaller collections.
  const position = new Map();
  const quality = (item) => Number(!!item.award) + Number(!!item.deadline);
  return matches
    .sort((a, b) => quality(b) - quality(a))
    .map((item) => {
      const index = position.get(item.type) || 0;
      position.set(item.type, index + 1);
      return {
        item,
        score: fit(item, profile).score,
        order: index * 3 + ["Scholarship", "Grant", "Fellowship"].indexOf(item.type),
      };
    })
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((x) => x.item);
}
