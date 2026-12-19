// A solicitation can move between Grants.gov and NSF's recent-announcements
// feed. Sponsor URLs alone are not unique, and private listings stay separate.
export function identity(item) {
  if (item.source === "manual" || !/\b(?:NSF|National Science Foundation)\b/i.test(item.sponsor))
    return item.id;
  const number =
    String(item.number).trim().match(/^(?:NSF\s*)?(\d\d)-?(\d{3})$/i) ??
    item.url?.match(/\/nsf(\d\d)-?(\d{3})\//i);
  return number ? `nsf:${number[1]}-${number[2]}` : item.id;
}

export function aliases(first, second) {
  const union = (key, ids) => [
    ...new Set([first[key], ...(first[ids] || []), second[key], ...(second[ids] || [])]),
  ];
  return { sourceIds: union("source", "sourceIds"), listingIds: union("id", "listingIds") };
}
