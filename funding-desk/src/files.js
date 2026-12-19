import { problem } from "./engine.js";

// Files stay local. Store binary data separately from frequently edited text.
function files(mode, operation) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("warbucks-files", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction("files", mode);
        const result = operation(tx.objectStore("files"));
        tx.oncomplete = () => resolve(result.result);
        tx.onabort = () => reject(tx.error || Error("File storage operation aborted."));
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}
export async function attach(file) {
  if (!file.size) throw Error("Choose a non-empty file.");
  const id = crypto.randomUUID();
  await files("readwrite", (store) => store.put(file, id));
  return { id, name: file.name };
}
export const discard = (file) => file && files("readwrite", (store) => store.delete(file.id));
async function bytes(file) {
  const blob = await files("readonly", (store) => store.get(file.id));
  if (!blob?.size || blob.name !== file.name) throw Error(`Reattach ${file.name} before downloading.`);
  return new Uint8Array(await blob.arrayBuffer());
}
export function download(name, body) {
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(new Blob([body]));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export const safe = (s) =>
  s
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .trim()
    .slice(0, 70) || "Application";
function checkedAnswers(app) {
  const values = new Map();
  if (!app.fields.length) throw Error("Review at least one item before exporting.");
  for (const f of app.fields) {
    if (f.reviewed !== true) throw Error("Review each item before exporting.");
    if (f.kind === "proof") {
      const attached = f.file?.id && f.file.name && !f.separate;
      const separate = !f.file && f.separate === true;
      if (f.pdf || (!attached && !separate))
        throw Error(`Attach “${f.label}” or mark it provided separately.`);
      continue;
    }
    const issue = problem(f, typeof f.text === "string" ? f.text : "");
    if (issue) throw Error(`“${f.label}”: ${issue}`);
    if (f.pdf) {
      const name = f.pdfName ?? f.label;
      if (values.has(name)) throw Error(`Duplicate answer for PDF field “${name}”.`);
      values.set(name, f.text);
    }
  }
  if (values.size && !app.pdf?.id) throw Error("Reattach the PDF before downloading.");
  return values;
}

export async function packet(app) {
  const values = checkedAnswers(app);
  const { zipSync, strToU8 } = await import("fflate");
  const { fillForm, deliverable } = await import("./documents.js");
  const output = {};
  const manifest = [
    app.item.title,
    app.item.sponsor,
    app.item.url,
    "",
    "Review against the current sponsor instructions before submitting.",
    "",
  ];
  for (const [i, f] of app.fields.entries()) {
    const prefix = `${i + 1}-`;
    manifest.push(`${i + 1}. ${f.label}`);
    if (f.prompt !== f.label) manifest.push(f.prompt);
    if (f.pdf) {
      manifest.push("Included in filled-form.pdf");
    } else if (f.kind === "proof") {
      if (f.file) {
        const filename = prefix + f.file.name.replace(/[/\\]/g, "-");
        output[filename] = await bytes(f.file);
        manifest.push(filename);
      } else manifest.push("Handled separately by applicant or third party");
    } else {
      const filename = `${prefix}${safe(f.label)}.${f.format}`;
      output[filename] = await deliverable(f.label, f.text, f.format);
      manifest.push(filename);
    }
    manifest.push("");
  }
  if (values.size)
    output["filled-form.pdf"] = await fillForm(await bytes(app.pdf), Object.fromEntries(values), {
      requireAll: true,
    });
  output["Review checklist.txt"] = strToU8(manifest.join("\n"));
  return zipSync(output, { level: 1 });
}
