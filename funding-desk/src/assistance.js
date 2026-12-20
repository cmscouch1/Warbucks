import { field } from "./requirements.js";
import { problem } from "./engine.js";

export function contextFor({ app, focus, profile, scope, listings }) {
  if (app) {
    const {
      id,
      title,
      sponsor,
      source,
      number,
      type,
      summary,
      instructions,
      eligibility,
      award,
      deadline,
      schedule,
    } = app.item;
    return {
      scope: "application",
      focus,
      profile,
      app: {
        item: {
          id,
          title,
          sponsor,
          source,
          number,
          type,
          summary,
          instructions,
          eligibility,
          award,
          deadline,
          schedule,
        },
        fields: app.fields.map(({ file, separate, pdfName, modelEvidence, ...rest }) => rest),
      },
    };
  }
  const { kind, topics, location, school, major, project, organization } = profile;
  return {
    scope,
    profile: { kind, topics, location, school, major, project, organization },
    listings: listings.map(({ id, source, title, sponsor, type, deadline, award, amount, summary }) =>
      source === "manual" ? { id, source, title, sponsor, type, deadline, award, amount, summary } : { id },
    ),
  };
}

// Never trust a proposal to designate its own underlying form, evidence file,
// constraints or review status. Preserve the original target on every edit.
export function preview(fields, p) {
  const isNew = p.index === null;
  const existing = fields[p.index];
  if (
    !isNew &&
    (!Number.isInteger(p.index) || !existing || existing.label !== p.label || existing.prompt !== p.prompt)
  )
    return null;
  if (!p.label?.trim() || !p.prompt?.trim()) return null;
  const next = isNew ? field(p.label, p.prompt, p.kind) : { ...existing };
  if (!["entry", "document", "proof", "budget"].includes(next.kind)) return null;
  if (next.kind === "proof") return isNew ? next : null;
  if (!p.text?.trim() && !isNew) return null;
  if (
    !next.pdf &&
    !next.portal &&
    ["docx", "pdf", "txt", ...(next.kind === "budget" ? ["csv"] : [])].includes(p.format)
  )
    next.format = p.format;
  if (p.text?.trim()) {
    next.text = p.text;
    next.modelEvidence = p.evidence;
  } else next.text = "";
  next.reviewed = false;
  return next;
}

export function applyProposals(original, selected) {
  const fields = original.slice();
  const indices = new Set();
  for (const p of selected) {
    const next = preview(original, p);
    const index = p.index ?? fields.length;
    if (!next || indices.has(index))
      throw Error("A proposed field no longer matches. Request a fresh draft.");
    indices.add(index);
    fields[index] = next;
  }
  return { fields, first: indices.values().next().value };
}

export function defaultSelection(fields, proposals, request = "") {
  if (/\b(?:still missing|still need|what is still|what do i still)\b/i.test(request)) return [];
  return proposals
    .map((p, i) => {
      const f = preview(fields, p);
      if (!f || fields[p.index]?.text !== undefined || fields[p.index]?.reviewed) return null;
      return f.kind === "proof" || (!p.missing && !problem(f, f.text)) ? i : null;
    })
    .filter((i) => i !== null);
}
