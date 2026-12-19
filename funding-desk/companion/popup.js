import { formFields, matching } from "./form.js";

const el = (id) => document.getElementById(id);
const status = (message) => (el("notice").textContent = message);
async function openPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!/^https:\/\//.test(tab.url)) throw Error();
  el("site").textContent = `Application site: ${new URL(tab.url).origin}`;
  const [scan] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: formFields });
  const fields = scan.result;
  status(`${fields.length} unique, labeled blank text fields.`);
  el("copy").disabled = !fields.length;
  el("copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(fields.map((x) => `[Web:${x.limit}] ${x.label}`).join("\n"));
      status("Paste into Add requirements in Warbucks.");
    } catch {
      status("Clipboard unavailable. Copy the prompts manually.");
    }
  };
  const selected = new Map();
  el("answers").oninput = () => {
    selected.clear();
    el("apply").disabled = true;
    el("preview").replaceChildren();
    try {
      const matches = matching(fields, JSON.parse(el("answers").value));
      status(`${matches.length} exact matches. Choose which to fill.`);
      for (const { label, text } of matches) {
        const row = document.createElement("label"),
          check = document.createElement("input");
        check.type = "checkbox";
        check.onchange = () => {
          if (check.checked) selected.set(label, text);
          else selected.delete(label);
          el("apply").disabled = !selected.size;
        };
        row.append(check, ` ${label}\n${text}`);
        el("preview").append(row);
      }
    } catch {
      status("Paste the reviewed answers copied from Warbucks.");
    }
  };
  el("apply").onclick = async () => {
    el("apply").disabled = true;
    try {
      const [filled] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, documentIds: [scan.documentId] },
        func: formFields,
        args: [Object.fromEntries(selected)],
      });
      status(`Filled ${filled.result.length} of ${selected.size}. Verify entries on the page.`);
      el("preview").replaceChildren();
      el("answers").value = "";
    } catch {
      status("Page changed or inaccessible. Reopen the helper.");
    }
  };
}
openPage().catch(() => status("Open this helper on an HTTPS application page."));
