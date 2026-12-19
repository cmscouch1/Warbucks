// Runs only in the active top-level document. Never return existing field values.
export function formFields(answers = null) {
  const clean = (s) =>
    s
      ?.replace(/\s+/g, " ")
      .replace(/(?:\s*[*:])+\s*$/, "")
      .trim();
  // Keep helpers inside this function: Chrome injects it without its module scope.
  function labelFor(input) {
    const refs = input.getAttribute("aria-labelledby");
    if (refs) {
      const parts = refs.trim().split(/\s+/).map((id) => document.getElementById(id));
      if (parts.some((part) => !part || part.matches("input,textarea,select"))) return "";
      return clean(parts.map((part) => part.innerText).join(" "));
    }
    return clean(input.getAttribute("aria-label") || input.labels?.[0]?.innerText);
  }
  function scan() {
    const candidates = new Map();
    for (const input of document.querySelectorAll("input,textarea")) {
      if (!["text", "textarea", "tel", "email", "url"].includes(input.type)) continue;
      const label = labelFor(input);
      if (
        !label ||
        /pass(word|code)|otp|one.time|social security|ssn|tax id|signature|attest|certif(y|ication)|account number|credit card|bank|security code|verification code/i.test(
          [label, input.autocomplete, input.name].join(" "),
        )
      )
        continue;
      candidates.set(label, candidates.has(label) ? null : input);
    }
    return candidates;
  }
  const candidates = scan();
  let live = candidates;
  const available = [];
  for (const [label, input] of candidates) {
    if (
      !input ||
      live.get(label) !== input ||
      !input.isConnected ||
      input.value ||
      input.maxLength === 0 ||
      input.readOnly ||
      input.matches(":disabled") ||
      !input.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
      input.closest("[inert],[aria-hidden=true]")
    )
      continue;
    if (answers) {
      if (!Object.hasOwn(answers, label)) continue;
      const text = answers[label];
      // Native minlength validity isn't enforced for programmatically assigned values.
      if (typeof text !== "string" || !text.trim() || text.length < input.minLength ||
        (input.maxLength >= 0 && text.length > input.maxLength))
        continue;
      const test = input.cloneNode();
      test.value = text;
      if (test.value !== text || !test.validity.valid) continue;
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      // A sponsor's event handlers can relabel, replace or duplicate other fields.
      live = scan();
    }
    const field = { label, limit: input.maxLength };
    if (input.minLength >= 0) field.minimum = input.minLength;
    available.push(field);
  }
  if (!answers) return available;
  return available.filter(({ label }) => {
    const input = candidates.get(label);
    return live.get(label) === input && input.isConnected && input.value === answers[label];
  });
}

export function promptLines(fields) {
  return fields
    .map(({ label, limit, minimum }) => `[Web:${limit}${minimum == null ? "" : `:${minimum}`}] ${label}`)
    .join("\n");
}

export function matching(fields, entries) {
  if (!Array.isArray(entries)) throw Error("Expected a list of answers.");
  return fields.flatMap(({ label, limit, minimum = 0 }) => {
    const matches = entries.filter((x) => x?.prompt === label && typeof x.text === "string" && x.text.trim());
    if (matches.length !== 1 || matches[0].text.length < minimum || (limit >= 0 && matches[0].text.length > limit))
      return [];
    return [{ label, text: matches[0].text }];
  });
}
