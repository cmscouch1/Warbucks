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
  goals: /\b(?:goals?|aspirations?|career|ambitions?|future plans?)\b/i,
  need: /\b(?:financial need|hardships?|afford\w*|circumstances?|barriers?|adversity)\b/i,
  service: /\b(?:leader\w*|service|volunteer\w*|work experience|community involvement)\b/i,
  achievements: /\b(?:achiev\w*|honors?|qualif\w*|accomplish\w*|biograph\w*|research experience)\b/i,
  plan: /\b(?:approach|methods?|methodology|timeline|abstract|letter of intent|project (?:summary|description|narrative|and)|research plan)\b/i,
  impact: /\b(?:outcomes?|impacts?|evaluat\w*|measure\w*|benefits?)\b/i,
  resources: /\b(?:budgets?|expenses?|costs?|funds|spend\w*)\b/i,
  data: /\b(?:data management|data sharing|sharing plan)\b/i,
};
// "Project" in "project budget" and "academic" in "academic goals" are
// context, not requests for additional evidence categories.
const broadTopics = {
  plan: /\b(?:project|proposal|research)\b/i,
  service: /\bcommunity\b/i,
  achievements: /\b(?:academic|experience|success)\b/i,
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
  project: /^(?:(?:proposed )?project title|title of project|project name|proposal title)$/,
};
const normalize = (s) =>
  s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
export const keyFor = (label) => {
  const name = normalize(label)
    .replace(/^what is your /, "")
    .replace(/ (?:max(?:imum)? )?\d+ (?:words?|characters?)(?: max(?:imum)?)?$/, "");
  return Object.keys(exact).find((key) => exact[key].test(name));
};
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

function applicantConflict(item, kind) {
  if (!kind) return false;
  const eligibility = item.eligibility || "";
  const codes = (item.applicants || []).map(String);
  // California's first eligibility line is the portal's applicant type list.
  const types = item.source === "ca" ? eligibility.split("\n")[0].split(/;\s*/) : [];
  if (
    types.length &&
    types.every((x) =>
      /^(?:Business|Individual|Nonprofit|Other Legal Entity|Public Agency|Tribal Government)$/.test(x),
    )
  ) {
    return kind === "Individual" ? !types.includes("Individual") : types.every((x) => x === "Individual");
  }
  if (kind === "Organization") {
    return (
      item.type === "Scholarship" ||
      (codes.length > 0 && codes.every((code) => code === "21")) ||
      /\b(?:individuals only|only individuals (?:may|can) apply)\b/i.test(eligibility)
    );
  }
  if (kind !== "Individual") return false;
  if (
    /\bindividuals (?:are (?:not eligible|ineligible)|(?:may|can) not apply|cannot apply)\b/i.test(
      eligibility,
    )
  )
    return true;
  // Grants.gov: individuals (21), other (25), unrestricted (99). "Other"
  // still needs the sponsor's eligibility text to resolve restrictions.
  if (codes.includes("21")) return false;
  if (codes.length && !codes.some((code) => ["25", "99"].includes(code))) return true;
  if (
    /\bindividuals? (?:may|can|are eligible to) apply\b|\bindividuals\b(?=\s*(?:[,;.]|and |or |$))/im.test(
      eligibility,
    )
  )
    return false;
  return (
    /\b(?:institutions|organizations|universities|nonprofits|institutions of higher education) only\b/i.test(
      eligibility,
    ) ||
    /(?:only be submitted by|who may submit proposals|restricted to)[\s\S]{0,130}institutions of higher education/i.test(
      eligibility,
    ) ||
    /\bonly (?:institutions of higher education|institutions|organizations|universities|nonprofits) (?:may|can) (?:apply|submit)\b/i.test(
      eligibility,
    ) ||
    /awards to institutions of higher education/i.test(item.summary)
  );
}

export function fit(item, profile) {
  const text = words(`${item.title} ${item.summary || ""} ${item.sponsor}`);
  const matched = [...words([profile.major, profile.topics, profile.project].join(" "))].filter((w) =>
    text.has(w),
  );
  const conflict = applicantConflict(item, profile.kind);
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
  if (f.minWords != null && wordCount(text) < f.minWords) return `At least ${f.minWords} words required`;
  const minChars = Math.max(f.minChars ?? 0, f.hardMinChars ?? 0);
  if (text.length < minChars) return `At least ${minChars} characters required`;
  if (f.maxWords != null && wordCount(text) > f.maxWords) return `Over ${f.maxWords} words`;
  const maxChars = Math.min(f.maxChars ?? Infinity, f.hardMaxChars ?? Infinity);
  if (text.length > maxChars) return `Over ${maxChars} characters`;
  return "";
}

function narrativeTopics(prompt) {
  // Match the whole phrase before considering its individual words.
  const subject = prompt
    .replace(
      /\b(?:project|proposal|research)(?:['’]s)? (?:milestones and )?goals?\b|\bgoals? of (?:the|your) project\b/gi,
      "project approach",
    )
    .replace(/\bevaluation (?:methods?|approach)\b/gi, "evaluation");
  const keys = Object.keys(topics).filter((key) => topics[key].test(subject));
  if (keys.length) return keys;
  return Object.keys(broadTopics).filter((key) => broadTopics[key].test(prompt));
}

export function suggest(f, profile, item) {
  const empty = { text: "", sources: [] };
  if (f.kind === "proof") return empty;
  if (
    /consent|certify|signatur|attest|social security|password|tax return|recommendation|\bproof of\b/i.test(
      `${f.label} ${f.prompt}`,
    )
  )
    return empty;
  const prompt = f.prompt
    .split(/(?<=[.!?;])\s+|\n/)
    .filter((clause) => !/\b(?:optional|not required)\b/i.test(clause))
    .join(" ")
    .replace(/(?:\b(?:do not|don't|must not)\b|,\s*not\b)[^.!?;\n]*/gi, "")
    .trim();
  const direct =
    keyFor(prompt) ||
    (/^(?:project|proposal) titles?\b/i.test(prompt) && f.label === "Project title" ? "project" : undefined);
  if (direct) {
    let text = profile[direct] || "";
    const prefix = f.prompt.match(/must begin with ["“]([^"”]+)["”]/i)?.[1];
    if (direct === "project" && text && prefix && !text.startsWith(prefix)) text = prefix + text;
    return { text, sources: [profileFields[direct]] };
  }
  if (f.kind === "budget") return budget(profile.budget || "");
  if (f.pdf && f.prompt === f.label && !/essay|statement|description|summary|explain|describe/i.test(f.label))
    return empty;
  if (
    !/\b(?:describe|explain|discuss|essay|statement|narrative|summary|justification|outline)\b/i.test(
      prompt,
    ) &&
    /\b(?:name|e-?mail|phone|address|date|hours|amount|total|number|gpa|title|url|website|supervisor|advisor)\b/i.test(
      prompt,
    )
  )
    return empty;
  const terms = words(prompt);
  const categories = narrativeTopics(prompt);
  const context = words(`${item.title} ${item.summary || ""}`);
  const ranked = [];
  for (const [key, label] of Object.entries(evidenceFields)) {
    const relevant = categories.includes(key);
    if (categories.length && !relevant && key !== "notes") continue;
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
  // A short sentence may still contribute to a draft that meets the minimum.
  const ceilings = { maxWords: f.maxWords, maxChars: f.maxChars, hardMaxChars: f.hardMaxChars };
  for (const { text, label } of ranked.sort((a, b) => b.score - a.score)) {
    if (chosen.has(text)) continue;
    if (problem(ceilings, [...chosen, text].join(" "))) continue;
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
