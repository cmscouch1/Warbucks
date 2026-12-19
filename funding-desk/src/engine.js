export const profileFields = {
  name: "Full name",
  email: "Email address",
  phone: "Phone number",
  organization: "Organization",
  school: "School / university",
  major: "Field of study",
  gpa: "GPA",
  location: "City and state",
  project: "Project title",
  topics: "Interests and keywords",
};
export const evidenceFields = {
  goals: "Education and career goals",
  need: "Financial need and circumstances",
  service: "Leadership, work and community service",
  achievements: "Achievements and qualifications",
  plan: "Project approach and timeline",
  impact: "Outcomes and evaluation",
  resources: "Budget justification",
  data: "Data management and sharing",
  notes: "Other evidence",
};
const topics = {
  goals: /goal|aspiration|career|ambition|future plan/i,
  need: /financial need|hardship|afford|circumstance|barrier|adversity/i,
  service: /leader|service|volunteer|community|work experience/i,
  achievements: /achiev|honor|academic|qualif|experience|accomplish|biograph/i,
  plan: /project|proposal|research|approach|method|timeline|abstract|intent/i,
  impact: /outcome|impact|evaluat|measure|success|benefit/i,
  resources: /budget|expense|cost|funds|spend/i,
  data: /data management|data sharing|sharing plan/i,
};
const exact = {
  name: /^(?:(?:your|student|applicant|legal|full) )*name$/,
  email: /^(?:(?:your|student|applicant|contact|personal) )?e ?mail( address)?$/,
  phone: /^(?:(?:your|student|applicant|contact|mobile|cell) )?(?:telephone|phone)( number)?$/,
  organization: /^(?:legal )?(?:organization|organisation|company|business)( name)?$/,
  school: /^(?:(?:current|name of) )?(?:school|university|college|institution|school university)( name)?$/,
  major: /^(?:intended |academic )?(?:major|field of study|program of study)$/,
  gpa: /^(?:cumulative )?(?:gpa|grade point average)$/,
  location: /^city (?:and )?state$/,
  project: /^(?:(?:proposed )?project title|title of project|project name)$/,
};
const normalize = (s) =>
  s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
export const keyFor = (label) => Object.keys(exact).find((key) => exact[key].test(normalize(label)));
const words = (s) =>
  new Set(
    normalize(s)
      .split(" ")
      .filter(
        (x) =>
          x.length > 2 &&
          !/^(your|what|with|this|from|that|must|will|have|about|please|describe|include|should|their|which|words|limit|application|maximum|submit|more|than|and|the|for|you|how|our)$/.test(
            x,
          ),
      ),
  );
const overlap = (a, b) => [...a].filter((x) => b.has(x)).length;
export const wordCount = (s) => s.trim().match(/\S+/g)?.length ?? 0;

export function fit(item, profile) {
  const text = words(`${item.title} ${item.summary || ""} ${item.sponsor}`);
  const matched = [...words([profile.major, profile.topics, profile.project].join(" "))].filter((w) =>
    text.has(w),
  );
  const institution =
    /(?:only be submitted by|who may submit proposals|restricted to)[\s\S]{0,130}institutions of higher education/i.test(
      item.eligibility,
    ) ||
    /awards to institutions of higher education/i.test(item.summary) ||
    (item.applicants?.length && !item.applicants.some((code) => ["21", "25", "99"].includes(code)));
  const conflict =
    (profile.kind === "Individual" && institution) ||
    (profile.kind === "Organization" && item.type === "Scholarship");
  return {
    matched,
    conflict,
    score:
      (conflict ? -100 : 0) +
      matched.length * 5 +
      (profile.kind === "Individual" && item.type === "Scholarship" ? 2 : 0),
  };
}

export function problem(f, text) {
  if (!text.trim()) return "No answer yet";
  if (f.minWords && wordCount(text) < f.minWords) return `At least ${f.minWords} words required`;
  if (f.minChars && text.length < f.minChars) return `At least ${f.minChars} characters required`;
  if (f.maxWords && wordCount(text) > f.maxWords) return `Over ${f.maxWords} words`;
  if (f.maxChars && text.length > f.maxChars) return `Over ${f.maxChars} characters`;
  return "";
}

export function suggest(f, profile, item) {
  const empty = { text: "", sources: [] };
  if (f.kind === "proof") return empty;
  const prompt = `${f.label} ${f.prompt}`;
  if (/consent|certify|signatur|attest|social security|password|tax return|recommendation/i.test(prompt))
    return empty;
  const direct = keyFor(f.prompt) || keyFor(f.label);
  if (direct) {
    let text = profile[direct] || "";
    const prefix = f.prompt.match(/must begin with ["“]([^"”]+)["”]/i)?.[1];
    if (direct === "project" && text && prefix && !text.startsWith(prefix)) text = prefix + text;
    return { text, sources: [profileFields[direct]] };
  }
  if (f.kind === "budget") return budget(profile.budget || "");
  if (f.pdf && f.prompt === f.label && !/essay|statement|description|summary|explain|describe/i.test(f.label))
    return empty;
  const terms = words(prompt);
  const context = words(`${item.title} ${item.summary || ""}`);
  const ranked = [];
  for (const [key, label] of Object.entries(evidenceFields)) {
    const relevant = topics[key]?.test(prompt);
    for (const part of (profile[key] || "").split(/\n+|(?<=[.?!])\s+(?=[A-Z])/)) {
      const text = part.trim();
      const tokens = words(text);
      const shared = overlap(tokens, terms);
      if (!text || (!relevant && shared < 2)) continue;
      ranked.push({ text, label, score: (relevant ? 10 : 0) + 3 * shared + overlap(tokens, context) });
    }
  }
  const used = new Set(),
    chosen = new Set();
  for (const { text, label } of ranked.sort((a, b) => b.score - a.score)) {
    if (problem({ ...f, minWords: 0, minChars: 0 }, [...chosen, text].join(" "))) continue;
    chosen.add(text);
    used.add(label);
  }
  return { text: [...chosen].join(" "), sources: [...used] };
}

export function budget(input) {
  const rows = ["Item,Amount (USD)"];
  let total = 0;
  for (const line of input.trim().split(/\n+/)) {
    const match = line.trim().match(/^(.+?)\s*:\s*\$?(\d+(?:\.\d{1,2})?)$/);
    if (!match || /^[=+@-]/.test(match[1]))
      return { text: "", sources: [], error: "Use one item per line: Materials: 250.00" };
    total += Math.round(Number(match[2]) * 100);
    if (!Number.isSafeInteger(total)) return { text: "", sources: [], error: "Check the budget amounts." };
    rows.push(`"${match[1].replaceAll('"', '""')}",${Number(match[2]).toFixed(2)}`);
  }
  rows.push(`Total,${(total / 100).toFixed(2)}`);
  return { text: rows.join("\n"), sources: ["Budget items"] };
}
