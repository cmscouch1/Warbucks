import { fit } from "./engine.js";

export const filters = { type: "All", source: "", minimum: "", within: "", sort: "featured", q: "" };
export function discover(items, filter, profile, today) {
  const terms = filter.q.toLowerCase().trim().split(/\s+/);
  const matches = items.filter((item) => {
    if (filter.source && item.source !== filter.source) return false;
    if (filter.type !== "All" && filter.type !== item.type) return false;
    if (filter.minimum && !(item.amount >= Number(filter.minimum))) return false;
    const days = (Date.parse(item.deadline) - Date.parse(today)) / 86400000;
    if (filter.within && !(days >= 0 && days <= Number(filter.within))) return false;
    const text = [item.title, item.sponsor, item.summary, item.number, item.type, item.source]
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
