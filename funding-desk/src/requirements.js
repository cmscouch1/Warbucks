import { keyFor, profileFields } from "./engine.js";

// These are candidates for review, never a certification of completeness.
const requirements = [
  ["Transcript", /\btranscripts?\b/i, "proof"],
  ["FAFSA submission summary", /FAFSA submission summary/i, "proof"],
  ["Tax return", /\b(?:IRS (?:form )?1040|form 1040|tax return)\b/i, "proof"],
  ["Test score report", /test score report/i, "proof"],
  ["Writing sample", /writing sample/i, "proof"],
  ["Recommendation", /recommendation(?:s| form)?\b|reference letter/i, "proof"],
  ["Proof of enrollment", /proof of (?:enrollment|enrolment)|enrollment verification/i, "proof"],
  ["Résumé", /\br[eé]sum[eé]|curriculum vitae|\bCV\b/i, "document"],
  ["Personal statement", /personal statement/i, "document"],
  ["Education and career goals", /statement of (?:educational|career)|career goals/i, "document"],
  ["Financial need statement", /statement of financial need|financial need statement/i, "document"],
  ["Essay", /\bessay\b/i, "document"],
  ["Letter of intent", /letter of intent/i, "document"],
  ["Project title", /^proposal titles?\b/i, "entry"],
  ["Project summary", /project summary|project abstract/i, "document"],
  ["Project description", /project (?:description|narrative)|research plan/i, "document"],
  ["Data management and sharing plan", /data management (?:and sharing )?plan/i, "document"],
  ["Budget justification", /budget (?:narrative|justification)/i, "document"],
  ["Budget", /\bbudget\b(?! (?:justification|narrative|period|cap|limit|request))/i, "budget"],
];

export function field(label, prompt = label, kind = "entry") {
  const limits = prompt.replace(
    /(?:at least|minimum(?: of)?|no fewer than)\s+[\d,]+\s*(?:words?|characters?)/gi,
    "",
  );
  function max(unit) {
    const value =
      limits.match(new RegExp(`(\\d[\\d,]*)[ -]*${unit}s?\\b`, "i"))?.[1] ||
      limits.match(new RegExp(`${unit} limit:?\\s*([\\d,]+)`, "i"))?.[1];
    return value ? Number(value.replaceAll(",", "")) : undefined;
  }
  const min = (unit) =>
    Number(
      prompt
        .match(new RegExp(`(?:at least|minimum(?: of)?|no fewer than)\\s+([\\d,]+)\\s*${unit}s?`, "i"))?.[1]
        ?.replaceAll(",", ""),
    ) || undefined;
  return {
    label,
    prompt,
    kind,
    maxWords: max("word"),
    maxChars: max("character"),
    minWords: min("word"),
    minChars: min("character"),
    format: /\bPDF\b/i.test(prompt)
      ? "pdf"
      : kind === "budget"
        ? "csv"
        : kind === "document" || /\bdocx\b/i.test(prompt)
          ? "docx"
          : "txt",
  };
}

export function pdfFields(entries) {
  const labels = entries.map(({ label }) => label.replace(/_+/g, " ").trim() || label);
  const unique = new Set(labels);
  const duplicate = new Set();
  for (const label of labels) {
    if (!unique.delete(label)) duplicate.add(label);
  }
  return entries.map(({ label, maxChars }, i) => ({
    ...field(duplicate.has(labels[i]) ? label : labels[i]),
    maxChars,
    pdf: true,
    pdfName: label,
  }));
}

export function extract(instructions, manual = false) {
  const fields = new Map();
  const lines = instructions
    .split(/\n+/)
    .map((x) => x.trim().replace(/^(?:[-•*]|\d+[.)])\s+/, ""))
    .filter(Boolean);
  for (const [i, line] of lines.entries()) {
    const portal = manual && line.match(/^\[Web:(-?\d+)\] (.+)$/);
    if (portal) {
      const entry = field(portal[2], portal[2]);
      const limit = Number(portal[1]);
      if (limit >= 0) entry.maxChars = Math.min(entry.maxChars ?? Infinity, limit);
      fields.set(line, { ...entry, portal: true });
      continue;
    }
    if (
      !manual &&
      /^(?:faqs?\b|frequently asked questions|questions you might|A\. Merit Review Principles)/i.test(line)
    )
      break;
    if (!manual && /transcripts? (?:must|should) (?:display|include|show):$/i.test(line)) {
      const components = lines
        .slice(i + 1, i + 7)
        .filter((x) => /^(?:Student name|School name|Grades|Credit hours|Course name|Term\b)/i.test(x));
      fields.set("Transcript", field("Transcript", [line, ...components].join("\n"), "proof"));
      continue;
    }
    const key = keyFor(line);
    if (key && (manual || /:$/.test(line))) {
      fields.set(key, field(profileFields[key], line));
      continue;
    }
    if (
      /not (?:required|permitted)|do not (?:submit|include)|optional|no (?:essay|transcript|budget) (?:needed|required)/i.test(
        line,
      ) &&
      !/need to upload/i.test(line)
    )
      continue;
    const direct =
      /^(?:please |essay[: ]+|prompt[: ]+)?(?:describe|explain|outline|tell us|discuss|write|share |(?:why|how|what)\b.*\byou[r]?\b)/i.test(
        line,
      );
    const hits = requirements.filter(([, pattern]) => pattern.test(line));
    if ((direct && !hits.some((x) => x[2] === "proof")) || (!hits.length && manual)) {
      fields.set(line, field(line.slice(0, 80), line, /\bessay\b/i.test(line) ? "document" : "entry"));
      continue;
    }
    if (
      !manual &&
      line.length > 95 &&
      !/\b(?:must|shall|include|submit|provide|upload|attach|required|prepare|should|include[sd]|copy of)\b/i.test(
        line,
      )
    )
      continue;
    for (const [label, , kind] of hits) {
      const previous = fields.get(label);
      if (previous?.prompt.includes(line)) continue;
      if (label === "Essay" && previous && manual) fields.set(line, field(label, line, kind));
      else fields.set(label, field(label, previous ? previous.prompt + "\n" + line : line, kind));
    }
  }
  return [...fields.values()];
}
