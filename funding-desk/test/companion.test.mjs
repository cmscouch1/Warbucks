import test from "node:test";
import assert from "node:assert/strict";
import { formFields, matching } from "../companion/form.js";
import { extract } from "../src/requirements.js";
import { suggest } from "../src/engine.js";

test("web prompts retain labels, map profile facts, and refuse oversized or ambiguous answers", () => {
  const fields = extract("[Web:30] Email address\n[Web:-1] Describe your career goals (100 words)", true);
  assert.equal(fields[0].maxChars, 30);
  assert.equal(fields[1].maxWords, 100);
  const entry = { prompt: fields[0].prompt, text: suggest(fields[0], { email: "a@example.org" }, {}).text };
  const inputs = [
    { label: "Email address", limit: 30 },
    { label: "Parent email address", limit: 30 },
  ];
  assert.deepEqual(matching(inputs, [entry]), [{ label: "Email address", text: "a@example.org" }]);
  assert.deepEqual(matching(inputs, [entry, entry]), []);
  assert.deepEqual(matching(inputs, [{ ...entry, text: "x".repeat(31) }]), []);
});

test("only unique visible empty text controls are written and only after selection", (t) => {
  const events = [];
  function input(label, properties = {}) {
    return {
      type: "text",
      value: "",
      isConnected: true,
      maxLength: -1,
      getAttribute: () => label,
      matches: () => false,
      checkVisibility: () => true,
      closest: () => null,
      cloneNode: () => ({ validity: { valid: true } }),
      dispatchEvent: (event) => events.push(event.type),
      ...properties,
    };
  }
  const controls = [
    input("Applicant"),
    input("City"),
    input("City"),
    input("Code", { type: "password" }),
    input("Existing", { value: "keep" }),
    input("Locked", { readOnly: true }),
    input("Hidden", { checkVisibility: () => false }),
    input("Signature"),
    input("Changed"),
  ];
  globalThis.document = { querySelectorAll: () => controls };
  t.after(() => delete globalThis.document);
  assert.deepEqual(
    formFields().map((x) => x.label),
    ["Applicant", "Changed"],
  );
  assert.deepEqual(events, []);
  controls.at(-1).value = "new";
  formFields(Object.fromEntries(controls.map((c) => [c.getAttribute(), "reviewed"])));
  assert.deepEqual(
    controls.map((c) => c.value),
    ["reviewed", "", "", "", "keep", "", "", "", "new"],
  );
  assert.deepEqual(events, ["input", "change"]);
});
