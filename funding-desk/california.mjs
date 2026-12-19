// California State Library, California Grants Portal Data (daily CKAN export).
const resource = "111c8c88-21f6-453c-ae2c-b4785a0624f5";
const date = (value) => value?.match(/^\d{4}-\d\d-\d\d/)?.[0] ?? null;

export function californiaGrant(row) {
  const amounts = row.EstAmounts?.match(/\$[\d,]+(?:\.\d+)?/g)?.map((x) => x.replace(/\.00$/, ""));
  const award =
    amounts?.length === 2 ? amounts.join(" – ") : amounts ? row.EstAmounts.replace(/\.00$/, "") : null;
  const eligibility = [row.ApplicantType, row.ApplicantTypeNotes, row.Geography].filter(Boolean).join("\n");
  const instructions = [
    row.LOI === "Yes" && "Letter of intent required (LOI: Yes)",
    row.Description,
    row.MatchingFundsNotes,
    row.FundingMethodNotes,
    row.EstAmounts,
    row.ApplicationDeadline && `Application deadline: ${row.ApplicationDeadline}`,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    id: `ca:${row.PortalID}`,
    source: "ca",
    type: "Grant",
    title: row.Title.trim(),
    sponsor: row.AgencyDept,
    number: row.GrantID,
    summary: row.Purpose,
    url: /^https?:\/\//.test(row.GrantURL) ? row.GrantURL : california.url,
    deadline: date(row.ApplicationDeadline),
    posted: date(row.OpenDate),
    award,
    amount: amounts ? Number(amounts.at(-1).replace(/[$,]/g, "")) : null,
    detail: {
      summary: row.Purpose,
      instructions,
      eligibility,
      links: [{ label: "State catalog", url: california.url }],
    },
  };
}

export const california = {
  id: "ca",
  name: "California Grants Portal",
  url: "https://www.grants.ca.gov/",
  scope: "California State Library · active state grants, excluding loan-only programs",
  async list() {
    const url = new URL("https://data.ca.gov/api/3/action/datastore_search");
    url.search = new URLSearchParams({
      resource_id: resource,
      filters: JSON.stringify({ Status: "active" }),
      limit: 1000,
    });
    const response = await fetch(url, { signal: AbortSignal.timeout(14000) });
    if (!response.ok) throw new Error(`State catalog HTTP ${response.status}`);
    const { result } = await response.json();
    if (!result?.records?.length || result.records.length < result.total)
      throw new Error("Incomplete state catalog");
    return result.records.filter((r) => /grant/i.test(r.Type) && r.Title && r.PortalID).map(californiaGrant);
  },
  async detail(item) {
    return item.detail;
  },
};
