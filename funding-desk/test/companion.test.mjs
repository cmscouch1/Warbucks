import test from "node:test";
import assert from "node:assert/strict";
import { formFields, matching, promptLines } from "../companion/form.js";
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

function input(label, properties = {}) {
  return {
    type: "text",
    value: "",
    isConnected: true,
    maxLength: -1,
    minLength: -1,
    getAttribute: (key) => key === "aria-label" ? label : null,
    matches: () => false,
    checkVisibility: () => true,
    closest: () => null,
    cloneNode: () => ({ validity: { valid: true } }),
    dispatchEvent: () => {},
    ...properties,
  };
}

test("only unique visible empty text controls are written and only after selection", (t) => {
  const events = [];
  const controls = [
    input("Applicant", { dispatchEvent: (event) => events.push(event.type) }),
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
  formFields(Object.fromEntries(controls.map((c) => [c.getAttribute("aria-label"), "reviewed"])));
  assert.deepEqual(
    controls.map((c) => c.value),
    ["reviewed", "", "", "", "keep", "", "", "", "new"],
  );
  assert.deepEqual(events, ["input", "change"]);
});

test("live changes cannot redirect subsequent answers or falsely count cleared ones", (t) => {
  const controls = [
    input("Name", {
      dispatchEvent: (event) => {
        if (event.type !== "input") return;
        controls[1].getAttribute = (key) => key === "aria-label" ? "Parent street" : null;
        controls.push(input("City"));
      },
    }),
    input("Street"),
    input("City"),
    input("State", { dispatchEvent: () => { controls[0].value = ""; } }),
  ];
  globalThis.document = { querySelectorAll: () => controls };
  t.after(() => delete globalThis.document);
  const result = formFields({ Name: "Sam", Street: "Elm St", City: "North", State: "CA" });
  assert.deepEqual(controls.map((x) => x.value), ["", "", "", "CA", ""]);
  assert.deepEqual(result.map((x) => x.label), ["State"]);
});

test("minimum lengths apply during preview and fill even when programmatic validity passes", (t) => {
  const controls = [input("Title", { minLength: 5 }), input("Unavailable", { maxLength: 0 })];
  globalThis.document = { querySelectorAll: () => controls };
  t.after(() => delete globalThis.document);
  const fields = formFields();
  assert.deepEqual(fields.map((x) => x.label), ["Title"]);
  assert.deepEqual(matching(fields, [{ prompt: "Title", text: "Plan" }]), []);
  assert.deepEqual(formFields({ Title: "Plan" }), []);
  assert.equal(controls[0].value, "");
  assert.equal(formFields({ Title: "Plans" }).length, 1);
});

test("clipboard prompts include minimums only when present, even with no maximum", (t) => {
  const controls = [
    input("Title", { maxLength: 80, minLength: 5 }),
    input("Name", { maxLength: 80 }),
    input("Essay", { minLength: 200 }),
    input("Organization"),
    input("Notes", { minLength: 0 }),
  ];
  globalThis.document = { querySelectorAll: () => controls };
  t.after(() => delete globalThis.document);
  const prompts = promptLines(formFields());
  assert.equal(prompts, "[Web:80:5] Title\n[Web:80] Name\n[Web:-1:200] Essay\n[Web:-1] Organization\n[Web:-1:0] Notes");
});

test("labels composed from multiple references retain their context through the clipboard round trip", (t) => {
  const controls = ["project", "parent"].map((prefix) => input("Title", {
    getAttribute: (key) => key === "aria-labelledby" ? `${prefix} title` : "Title",
  }));
  const labels = { project: "Project", parent: "Parent", title: "Title: *" };
  globalThis.document = {
    querySelectorAll: () => controls,
    getElementById: (id) => ({ innerText: labels[id], matches: () => false }),
  };
  t.after(() => delete globalThis.document);
  const fields = formFields();
  const prompts = extract(promptLines(fields), true);
  assert.deepEqual(prompts.map((x) => x.prompt), ["Project Title", "Parent Title"]);
  const answers = matching(fields, [{ prompt: prompts[0].prompt, text: "Community lab" }]);
  formFields(Object.fromEntries(answers.map(({ label, text }) => [label, text])));
  assert.deepEqual(controls.map((x) => x.value), ["Community lab", ""]);
});
