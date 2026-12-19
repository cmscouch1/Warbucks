// Files stay local. Store binary data separately from frequently edited text.
function files(mode, operation) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("warbucks-files", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("files", mode);
      const result = operation(tx.objectStore("files"));
      tx.oncomplete = () => resolve(result.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}
export async function attach(file) {
  const id = crypto.randomUUID();
  await files("readwrite", (store) => store.put(file, id));
  return { id, name: file.name };
}
export const discard = (file) => file && files("readwrite", (store) => store.delete(file.id));
async function bytes(file) {
  const blob = await files("readonly", (store) => store.get(file.id));
  if (!blob) throw Error(`Reattach ${file.name} before downloading.`);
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
export async function packet(app) {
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
  const values = new Map();
  for (const [i, f] of app.fields.entries()) {
    if (!f.reviewed) throw Error("Review each item before exporting.");
    const prefix = `${i + 1}-`;
    manifest.push(`${i + 1}. ${f.label}`);
    if (f.prompt !== f.label) manifest.push(f.prompt);
    if (f.pdf) {
      values.set(f.pdfName ?? f.label, f.text);
      manifest.push("Included in filled-form.pdf");
    } else if (f.kind === "proof") {
      if (f.file) output[prefix + f.file.name.replace(/[/\\]/g, "-")] = await bytes(f.file);
      manifest.push(f.file?.name || "Handled separately by applicant or third party");
    } else {
      const filename = `${prefix}${safe(f.label)}.${f.format}`;
      output[filename] = await deliverable(f.label, f.text, f.format);
      manifest.push(filename);
    }
    manifest.push("");
  }
  if (values.size)
    output["filled-form.pdf"] = await fillForm(await bytes(app.pdf), Object.fromEntries(values));
  output["Review checklist.txt"] = strToU8(manifest.join("\n"));
  return zipSync(output, { level: 1 });
}
