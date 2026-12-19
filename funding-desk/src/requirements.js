import { keyFor, profileFields } from "./engine.js";

// These are candidates for review, never a certification of completeness.
const requirements = [
  ["Transcript", /\btranscripts?\b/i, "proof"],
  ["FAFSA submission summary", /FAFSA submission summary/i, "proof"],
  ["Tax return", /\b(?:IRS (?:form )?1040|form 1040|tax return)\b/i, "proof"],
  ["Test score report", /test score report/i, "proof"],
  ["Writing sample", /writing sample/i, "proof"],
  ["Recommendation", /\b(?:letters? of reference|reference letters?|recommendations?)\b/i, "proof"],
  ["Letter of collaboration", /\bletters? of collaboration\b/i, "proof"],
  ["Diagnosis verification form", /\bdiagnosis verification form\b/i, "proof"],
  ["Proof of enrollment", /proof of (?:enrollment|enrolment)|enrollment verification/i, "proof"],
  ["Proof of financial need", /proof of (?:financial need|income)/i, "proof"],
  [
    "Résumé",
    /\br[eé]sum[eé](?!\w| (?:classes|studies|work|attendance)\b)|curriculum vitae|\bCV\b/i,
    "document",
  ],
  ["Personal statement", /personal statement/i, "document"],
  ["Education and career goals", /statement of (?:educational|career)|career goals/i, "document"],
  ["Financial need statement", /statement of financial need|financial need statement/i, "document"],
  ["Essay", /\bessay\b/i, "document"],
  ["Letter of intent", /letter of intent/i, "document"],
  ["Project title", /^(?:project|proposal) titles?\b/i, "entry"],
  ["Project summary", /project summary|project abstract/i, "document"],
  ["Project description", /project (?:description|narrative)|research plan/i, "document"],
  ["Data management and sharing plan", /data management (?:and sharing )?plan/i, "document"],
  ["Budget justification", /budget (?:narrative|justification)/i, "document"],
  [
    "Budget",
    /\bbudget\b(?! (?:justification|narrative|period|cap|limit|request|act|bill|approved))/i,
    "budget",
  ],
];

const aiTool =
  /\b(?:AI|A\.I|gen[- ]?AI|artificial intelligence|Chat[- ]?GPT|large language models?|LLMs?)\b/i;

export function writingRestriction(text) {
  if (!text || !aiTool.test(text)) return "";
  // Keep the sponsor's own words. Don't combine an AI mention with an
  // unrelated ban elsewhere in the notice or split examples after "e.g.".
  for (const sentence of text.split(/\n+|(?<=[.!?])(?<!e\.g\.|i\.e\.|A\.I\.)\s+/i)) {
    for (const clause of sentence.split(/;/)) {
      const tool = aiTool.exec(clause);
      if (!tool) continue;
      const before = clause.slice(0, tool.index);
      const after = clause.slice(tool.index + tool[0].length);
      if (
        /\b(?:not|neither) (?:strictly )?(?:prohibit|forbid|ban|discourage)|\bno (?:restrictions?|ban) on\b/i.test(
          clause,
        )
      )
        continue;
      if (
        /\bno (?:use of )?(?:generative )?$/i.test(before) &&
        !/^\s+(?:experience|knowledge|expertise|skills?|background|training)\b/i.test(after)
      )
        return sentence.trim();
      if (
        /\b(?:do not|don['’]t|cannot|can['’]t|may not|must not|should not|shall not|never) (?:use|submit|write|generate|prepare|rely on|allow|permit|accept)\b/i.test(
          before,
        ) ||
        /\b(?:not|cannot) (?:be )?(?:written|generated|completed|drafted|prepared|produced|created|assisted) (?:by|using|with)\b/i.test(
          before,
        ) ||
        /\b(?:without|avoid|refrain from) (?:any |the |using |use of |assistance from |generative )*$/i.test(
          before,
        ) ||
        /\b(?:prohibits?|forbids?|bans?|discourages?|not (?:allowed|permitted) to)\b/i.test(before) ||
        /\b(?:prohibited|forbidden|banned|discouraged|disqualified|rejected|unacceptable|not (?:be )?(?:allowed|permitted|accepted|eligible|considered|reviewed|recommended|encouraged)|(?:not|cannot|never) (?:to )?be used|(?:result in|lead to) disqualification)\b/i.test(
          after,
        )
      )
        return sentence.trim();
    }
  }
  return "";
}

function limits(prompt, unit) {
  const text = prompt.replace(/(?<=\d),(?=\d{3}\b)/g, "");
  const minimum = String.raw`(?:at least|no (?:fewer|less) than|min(?:imum)?\.?(?: of)?)`;
  const maximum = String.raw`(?:up to|no more than|max(?:imum)?\.?(?: of)?)`;
  const range = String.raw`(?:[-–—]|to|and|,?\s*(?:but |and )?${maximum})`;
  // Consume the whole token so fractions and decimals can't become partial
  // limits. Never persist a rounded or non-finite value in the desk.
  const token = String.raw`\d+(?:[.,/]\d+)*`;
  const valid = (x) => /^\d+$/.test(x) && Number.isSafeInteger(Number(x));
  const count = new RegExp(
    String.raw`(?<![.,/+−-])\b(?:(?<low>${token})\s*(?:${unit}s?\s*)?${range}\s*)?(?<value>${token})[\s-]*${unit}s?\b`,
    "gi",
  );
  const lowPrefix = new RegExp(String.raw`\b${minimum}\s*:?\s*$`, "i");
  let min, max;
  for (const match of text.matchAll(count)) {
    const { low, value } = match.groups;
    if (!valid(value) || (low != null && !valid(low))) continue;
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    if (low != null) min = Number(low);
    else if (lowPrefix.test(before) || /^\s*(?:min(?:imum)?|or more)\b/i.test(after)) {
      min = Number(value);
      continue;
    }
    max = Math.min(max ?? Infinity, Number(value));
  }
  const named = new RegExp(
    String.raw`\b${unit}s? (limit|maximum|minimum)\s*:?\s*(${token})\b(?:\s*(?:[-–—]|to)\s*(${token})\b)?`,
    "gi",
  );
  for (const [, type, value, upper] of text.matchAll(named)) {
    if (!valid(value) || (upper != null && !valid(upper))) continue;
    if (type.toLowerCase() === "minimum" || upper != null) min = Number(value);
    if (type.toLowerCase() !== "minimum") max = Math.min(max ?? Infinity, Number(upper ?? value));
  }
  return { min, max };
}

export function field(label, prompt = label, kind = "entry") {
  const words = limits(prompt, "word");
  const chars = limits(prompt, "character");
  return {
    label,
    prompt,
    kind,
    maxWords: words.max,
    maxChars: chars.max,
    minWords: words.min,
    minChars: chars.min,
    format: /\bPDF\b/i.test(prompt)
      ? "pdf"
      : kind === "budget"
        ? "csv"
        : kind === "document" || /\bdocx\b/i.test(prompt)
          ? "docx"
          : "txt",
  };
}

function formField(label, limit) {
  const entry = field(label);
  entry.hardMaxChars = Number.isSafeInteger(limit) && limit >= 0 ? limit : null;
  if (entry.hardMaxChars != null) {
    entry.maxChars = Math.min(entry.maxChars ?? Infinity, entry.hardMaxChars);
  }
  return entry;
}

export function pdfFields(entries) {
  const labels = entries.map(({ label }) => label.replace(/_+/g, " ").trim() || label);
  const unique = new Set(labels);
  const duplicate = new Set();
  for (const label of labels) {
    if (!unique.delete(label)) duplicate.add(label);
  }
  return entries.map(({ label, maxChars }, i) => ({
    ...formField(duplicate.has(labels[i]) ? label : labels[i], maxChars),
    pdf: true,
    pdfName: label,
  }));
}

// Keep the complete sponsor text for display, but don't create checklist
// items from negative clauses or optional alternatives.
const excluded =
  /\b(?:not (?:required|permitted|needed|necessary)|(?:do not|don't|must not|should not) (?:need to |have to )?(?:submit|include|upload|provide|attach)|optional|no (?!more |less |fewer )[^.;!?]{1,40}? (?:needed|required))\b/i;
function requiredClauses(line) {
  if (!excluded.test(line)) return line;
  return line
    .split(
      /(?<=[.!?;])\s+|,?\s+but\s+|(?:,\s+| and )(?=(?:do not|(?:an? )?optional|no |[^,]+ is (?:optional|not required)))/i,
    )
    .filter((part) => !excluded.test(part))
    .join(" ");
}

const directPrompt =
  /^(?:please |(?:essay|prompt)(?: #?\d+)?[: ]+)?(?:describe|explain|outline|tell us|discuss|write|share|(?:why|how|what)\b.*\byou[r]?\b)\b/i;

// Split only when both sides name a request. In "describe your service
// and include the hours worked", the second part qualifies the first.
function separateRequests(line) {
  if (line.startsWith("[Web:")) return [line];
  const parts = line.split(/( and |(?<=[.;])\s+|,? but )/i);
  const result = [];
  let current = parts[0];
  for (let i = 1; i < parts.length; i += 2) {
    const next = parts[i + 1];
    const joined = parts[i].trim().toLowerCase() === "and";
    const command = /^(?:attach|include|submit|provide|upload|prepare)\b/i.test(next);
    const shared =
      joined &&
      (excluded.test(current) ||
        /\bare (?:optional|not required)\b/i.test(next) ||
        (directPrompt.test(current) && !command && !/^(?:an?|the) /i.test(next)));
    const noun = next.replace(/^(?:(?:an?|your|the|online|official|optional|[\d,]+[- ]word) )+/i, "");
    const separate =
      !shared &&
      requirements.some(
        ([label, pattern]) =>
          (command ? pattern.test(next) : noun.search(pattern) === 0) &&
          (label !== "Education and career goals" || /statement of/i.test(next)),
      );
    if (
      separate &&
      (directPrompt.test(current) || requirements.some(([, pattern]) => pattern.test(current)))
    ) {
      result.push(current);
      current = next;
    } else {
      current += parts[i] + next;
    }
  }
  result.push(current);
  return result;
}

function requested(label, text) {
  // Funding announcements also discuss legislative budgets, reimbursement
  // terms and policy recommendations. Require an actual submission cue.
  if (label === "Budget") {
    if (/^budget\s*[:–-]?\s*\$|^letters? of collaboration\b/i.test(text)) return false;
    return (
      /^(?:(?:a|the|your|detailed|proposed|project|itemized) )*budget\b/i.test(text) ||
      /\b(?:include[sd]?|submit|provide|upload|attach|prepare|complete|require[sd]?)\b[^.!?;]{0,90}\bbudget\b/i.test(
        text,
      ) ||
      /\bbudget (?:is required|must be submitted|template|worksheet)\b/i.test(text)
    );
  }
  if (label === "Data management and sharing plan" && /^(?:the )?budget may include\b/i.test(text))
    return false;
  if (label === "Recommendation") {
    return (
      /\b(?:letters? of (?:reference|recommendation)|reference letters?|recommendation (?:forms?|letters?)|recommendations? (?:from|must|is|are|required))\b/i.test(
        text,
      ) ||
      /^(?:(?:submit|provide|include|upload|attach|one|two|three|\d+|a|an|online|academic|professional|teacher|counselor|professor|employer) )*recommendations?\b/i.test(
        text,
      )
    );
  }
  return true;
}

export function extract(instructions, manual = false) {
  const fields = new Map();
  const lines = instructions
    .split(/\n+/)
    .map((x) => x.trim().replace(/^(?:[-•*]|\d+[.)])\s+/, ""))
    .filter(Boolean)
    .flatMap(separateRequests);
  const essayHeading = /^\*?essay (?:topics|questions|prompts)\*?:?$/i;
  const hasEssaySection = lines.some((line) => essayHeading.test(line));
  let essaySection = false;
  let essayGuidance = "";
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    const portal = manual && line.match(/^\[Web:(-?\d+)(?::(\d+))?\] (.+)$/);
    if (portal) {
      essaySection = false;
      const entry = formField(portal[3], Number(portal[1]));
      const minimum = Number(portal[2]);
      entry.hardMinChars = Number.isSafeInteger(minimum) ? minimum : null;
      if (entry.hardMinChars != null) entry.minChars = Math.max(entry.minChars ?? 0, entry.hardMinChars);
      fields.set(line, { ...entry, portal: true });
      continue;
    }
    if (
      !manual &&
      /^(?:faqs?\b|frequently asked questions|questions you might|A\. Merit Review Principles)/i.test(line)
    )
      break;
    if (essayHeading.test(line)) {
      essaySection = true;
      essayGuidance = "";
      continue;
    }
    if (hasEssaySection && /^essay responses?\*?:?$/i.test(line)) continue;
    const warning = essaySection && writingRestriction(line);
    if (warning && warning === line) {
      essayGuidance = warning;
      continue;
    }
    if (!directPrompt.test(line)) essaySection = false;
    // Some sponsor pages put a question or a recommender preference in the
    // paragraph immediately after its heading.
    if (/^\*?personal statement topic:?$/i.test(line) && /^[“"]/.test(lines[i + 1]))
      line += "\n" + lines[++i];
    if (
      /recommendation:$/i.test(line) &&
      /^(?:we|you|the recommender)\b.*\b(?:teacher|recommender)\b/i.test(lines[i + 1])
    )
      line += "\n" + lines[++i];
    const text = requiredClauses(line);
    if (!text || /\bdeadline\b.*\bhas passed\b/i.test(text)) continue;
    if (/transcripts? (?:must|should) (?:display|include|show):$/i.test(text)) {
      const components = [line];
      while (/^(?:Student name|School name|Grades|Credit hours|Course name|Term)\b/i.test(lines[i + 1])) {
        components.push(lines[++i]);
      }
      const previous = fields.get("Transcript");
      if (previous) components.unshift(previous.prompt);
      fields.set("Transcript", field("Transcript", components.join("\n"), "proof"));
      continue;
    }
    const key = keyFor(text);
    if (key && (manual || /:$/.test(text))) {
      fields.set(profileFields[key], field(profileFields[key], line));
      continue;
    }
    const direct = directPrompt.test(text);
    const hits = requirements.filter(([label, pattern]) => pattern.test(text) && requested(label, text));
    const essay = /\bessay\b/i.test(text);
    if (
      (direct &&
        !/^(?:please )?write (?:a |an )?(?:letter of recommendation|reference letter)/i.test(text)) ||
      (!hits.length && manual)
    ) {
      const prompt = essaySection && essayGuidance ? `${line}\n${essayGuidance}` : line;
      fields.set(line, field(line.slice(0, 80), prompt, essay || essaySection ? "document" : "entry"));
      continue;
    }
    if (
      !manual &&
      text.length > 95 &&
      !essay &&
      !/^(?:\*?personal statement\b|a personal statement\b|(?:online )?teacher recommendation:)/i.test(
        text,
      ) &&
      !/\b(?:must|shall|include|submit|provide|upload|attach|required|prepare|should|include[sd]|copy of)\b/i.test(
        text,
      )
    )
      continue;
    for (const [label, , kind] of hits) {
      if (
        label === "Education and career goals" &&
        (essay || /personal statement/i.test(text)) &&
        !/statement of (?:educational|career)/i.test(text)
      )
        continue;
      const previous = fields.get(label);
      if (previous?.prompt.split("\n").includes(line)) continue;
      if (label === "Essay" && previous) fields.set(line, field(label, line, kind));
      else fields.set(label, field(label, previous ? previous.prompt + "\n" + line : line, kind));
    }
  }
  return [...fields.values()];
}
