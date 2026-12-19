// Runs only in the active top-level document. Never return existing field values.
export function formFields(answers = null) {
  const candidates = new Map();
  const clean = (s) =>
    s
      ?.replace(/\s+/g, " ")
      .replace(/\s*[*:]+\s*$/, "")
      .trim();
  for (const input of document.querySelectorAll("input,textarea")) {
    if (!["text", "textarea", "tel", "email", "url"].includes(input.type)) continue;
    const label = clean(input.getAttribute("aria-label") || input.labels?.[0]?.innerText);
    if (
      !label ||
      /pass(word|code)|otp|one.time|social security|ssn|tax id|signature|attest|certif(y|ication)|account number|credit card|bank|security code|verification code/i.test(
        [label, input.autocomplete, input.name].join(" "),
      )
    )
      continue;
    if (candidates.has(label)) {
      candidates.set(label, null);
      continue;
    }
    candidates.set(label, input);
  }
  const available = [];
  for (const [label, input] of candidates) {
    if (
      !input ||
      !input.isConnected ||
      input.value ||
      input.readOnly ||
      input.matches(":disabled") ||
      !input.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
      input.closest("[inert],[aria-hidden=true]")
    )
      continue;
    if (answers) {
      if (!Object.hasOwn(answers, label)) continue;
      const text = answers[label];
      if (typeof text !== "string" || !text.trim() || (input.maxLength >= 0 && text.length > input.maxLength))
        continue;
      const test = input.cloneNode();
      test.value = text;
      if (test.value !== text || !test.validity.valid) continue;
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      if (input.value !== text) continue;
    }
    available.push({ label, limit: input.maxLength });
  }
  return available;
}

export function matching(fields, entries) {
  if (!Array.isArray(entries)) throw Error("Expected a list of answers.");
  return fields.flatMap(({ label, limit }) => {
    const matches = entries.filter((x) => x?.prompt === label && typeof x.text === "string" && x.text.trim());
    if (matches.length !== 1 || (limit >= 0 && matches[0].text.length > limit)) return [];
    return [{ label, text: matches[0].text }];
  });
}
