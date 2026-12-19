import { deadlineFields } from "./catalog.mjs";

// California State Library, California Grants Portal Data (daily CKAN export).
const resource = "111c8c88-21f6-453c-ae2c-b4785a0624f5";
function date(value) {
  const iso = value?.match(/^\d{4}-\d\d-\d\d/)?.[0];
  return iso && Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso) ? iso : null;
}

export function californiaGrant(row) {
  const mixed = /\bloan\b/i.test(row.Type);
  const range = row.EstAmounts?.match(/^(?:Between (\$[\d,]+(?:\.\d+)?) and )?(\$[\d,]+(?:\.\d+)?)$/i);
  const amounts = range?.slice(1).filter(Boolean).map((x) => x.replace(/\.00$/, ""));
  const eligibility = [row.ApplicantType, row.ApplicantTypeNotes, row.Geography].filter(Boolean).join("\n");
  const instructions = [
    row.LOI === "Yes" && "Letter of intent required (LOI: Yes)",
    mixed && `Funding type: ${row.Type}`,
    row.MatchingFunds && `Matching funds: ${row.MatchingFunds}`,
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
    ...deadlineFields(date(row.ApplicationDeadline), row.ApplicationDeadline),
    posted: date(row.OpenDate),
    award: mixed ? "Grant / loan" : amounts?.join(" – ") ?? null,
    amount: amounts && !mixed ? Number(amounts.at(-1).replace(/[$,]/g, "")) : null,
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
    if (!result?.records?.length || !Number.isInteger(result.total) || result.records.length !== result.total)
      throw new Error("Incomplete state catalog");
    return result.records.filter((r) => /grant/i.test(r.Type) && r.Title && r.PortalID).map(californiaGrant);
  },
  async detail(item) {
    return item.detail;
  },
};
