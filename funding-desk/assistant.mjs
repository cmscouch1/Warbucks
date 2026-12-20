import { modelClient, modelConfig } from "./provider.mjs";
import { research } from "./research.mjs";
import { draftApplication } from "./drafting.mjs";
import { profileFields, evidenceFields } from "./src/engine.js";
import { writingRestriction } from "./src/requirements.js";

const object = (x) => x && typeof x === "object" && !Array.isArray(x);
const pick = (x, keys) => Object.fromEntries(keys.filter((k) => Object.hasOwn(x, k)).map((k) => [k, x[k]]));
const listingKeys = [
  "id",
  "title",
  "sponsor",
  "type",
  "source",
  "award",
  "amount",
  "deadline",
  "number",
  "summary",
  "eligibility",
  "instructions",
  "schedule",
];
const fieldKeys = [
  "label",
  "prompt",
  "kind",
  "format",
  "text",
  "reviewed",
  "pdf",
  "portal",
  "minWords",
  "minChars",
  "maxWords",
  "maxChars",
  "hardMaxChars",
  "hardMinChars",
];
const searchKeys = ["kind", "topics", "location", "school", "major", "project", "organization"];

function check(ok, message = "Invalid assistant request.") {
  if (!ok) throw Error(message);
}

// Both the browser and server limit what can be shared. File references, file
// contents, other applications and account information never enter the prompt.
export async function assist(input, store, ask) {
  check(
    object(input) &&
      typeof input.request === "string" &&
      input.request.trim() &&
      input.request.length <= 16000,
    "Enter a request up to 16,000 characters.",
  );
  const { request, app, focus, scope } = input;
  check(object(input.profile) && Object.values(input.profile).every((x) => typeof x === "string"));
  if (scope === "application") {
    check(
      object(app?.item) &&
        Array.isArray(app.fields) &&
        app.fields.every((f) => typeof f?.prompt === "string" && typeof f.label === "string"),
    );
    check(focus == null || (Number.isInteger(focus) && focus >= 0 && focus < app.fields.length));
    const item = pick(app.item, listingKeys);
    const fields = app.fields.map((f) => pick(f, fieldKeys));
    const restriction = writingRestriction(
      [item.instructions, item.summary, item.eligibility, ...fields.map((f) => f.prompt), request].join("\n"),
    );
    check(
      !restriction,
      "The sponsor’s instructions restrict AI writing. Use the manual editor and verify the policy.",
    );
    const profile = pick(input.profile, [
      "kind",
      ...Object.keys(profileFields),
      ...Object.keys(evidenceFields),
      "budget",
    ]);
    return draftApplication({ request, app: { item, fields }, profile, focus }, ask);
  }
  check(["Discover", "Saved", "Applications"].includes(scope));
  const { items, sources, today } = store.snapshot();
  const byId = new Map(
    items.flatMap((item) => [item.id, ...(item.listingIds || [])].map((id) => [id, item])),
  );
  check(Array.isArray(input.listings) && input.listings.every((x) => object(x) && typeof x.id === "string"));
  const selected = new Map();
  for (const listing of input.listings) {
    const item =
      byId.get(listing.id) ??
      (listing.source === "manual" && typeof listing.title === "string" && typeof listing.sponsor === "string"
        ? pick(listing, ["id", "title", "sponsor", "source", "deadline", "type", "award", "amount", "summary"])
        : null);
    if (item && (!item.deadline || item.deadline >= today))
      selected.set(listing.id, { ...item, id: listing.id });
  }
  if (!selected.size)
    return { message: "No current listings in this view. Clear your filters or try Discover.", matches: [] };
  const detail = (id) => {
    if (!selected.has(id) || !byId.has(id)) return null;
    return store.detail(byId.get(id).id);
  };
  const profile = pick(input.profile, searchKeys);
  return research({ request, profile, items: [...selected.values()], sources, today }, ask, detail);
}

async function readRequest(req) {
  const parts = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    check(size <= 1_000_000, "Request too large. Narrow the selection or shorten your notes.");
    parts.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw Error("Expected a JSON request.");
  }
}

export function assistantRoute(store, config = modelConfig(), client = modelClient) {
  const info = { model: config.model, origin: new URL(config.baseURL).origin, local: config.local };
  let pending = 0;
  return async function route(req, res, json) {
    if (req.method === "GET") return json(200, info);
    if (
      req.method !== "POST" ||
      req.headers["x-warbucks"] !== "assist" ||
      req.headers["content-type"] !== "application/json" ||
      (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)
    )
      return json(403, { error: "Send requests from the Warbucks desk." });
    if (pending >= 2)
      return json(429, { error: "The model is busy. Try again after the current requests finish." });
    const controller = new AbortController();
    res.once("close", () => controller.abort());
    pending++;
    try {
      const input = await readRequest(req);
      check(
        input?.origin === info.origin && input?.model === info.model,
        "Model settings changed. Reopen the assistant.",
      );
      const result = await assist(input, store, client(config, controller.signal));
      if (!res.destroyed) json(200, result);
    } catch (error) {
      if (!res.destroyed) json(400, { error: error.message || "Could not prepare a response." });
    } finally {
      pending--;
    }
  };
}
