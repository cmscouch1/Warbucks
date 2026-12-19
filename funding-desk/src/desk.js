export const storageKey = "warbucks:desk:1";
const empty = () => ({ profile: {}, saved: {}, apps: {} });
const unavailable =
  "Browser storage unavailable or full. Edits are in memory only. Download your work before leaving.";
const changed =
  "This workspace changed in another tab. Copy any unsaved answers, then reload before editing.";

// Counts are whole numbers: a legacy maximum of 250.5 still allows exactly 250.
const bounds = Object.entries({
  minWords: Math.ceil,
  minChars: Math.ceil,
  hardMinChars: Math.ceil,
  maxWords: Math.floor,
  maxChars: Math.floor,
  hardMaxChars: Math.floor,
});

function repairLimits(app) {
  // saveApp checks the incoming application's identity after committing. Replace
  // only repaired fields, without mutating fields shared with an older snapshot.
  let fields;
  for (const [index, field] of app.fields.entries()) {
    let repaired;
    for (const [key, round] of bounds) {
      const limit = field[key];
      if (limit == null || (Number.isSafeInteger(limit) && limit >= 0)) continue;
      repaired ??= { ...field, reviewed: false };
      if (Number.isFinite(limit) && limit >= 0 && limit <= Number.MAX_SAFE_INTEGER)
        repaired[key] = round(limit);
      else delete repaired[key];
    }
    if (repaired) {
      fields ??= app.fields.slice();
      fields[index] = repaired;
    }
  }
  if (fields) app.fields = fields;
}

function parse(raw) {
  if (raw === null) return empty();
  const value = JSON.parse(raw);
  const record = (x) => x && typeof x === "object" && !Array.isArray(x);
  const string = (x) => typeof x === "string";
  const optional = (x, valid) => x == null || valid(x);
  const list = (x, valid = string) => optional(x, (v) => Array.isArray(v) && v.every(valid));
  const file = (x) => optional(x, (v) => record(v) && string(v.id) && string(v.name));
  const listing = (id, x) =>
    record(x) &&
    id === x.id &&
    id !== "" &&
    string(x.title) &&
    string(x.sponsor) &&
    [
      "summary",
      "eligibility",
      "instructions",
      "deadline",
      "schedule",
      "type",
      "award",
      "url",
      "source",
      "rawDeadline",
    ].every((key) => optional(x[key], string)) &&
    optional(x.number, (v) => string(v) || Number.isFinite(v)) &&
    list(x.listingIds) &&
    list(x.sourceIds) &&
    list(x.applicants) &&
    list(x.links, (link) => record(link) && string(link.label) && string(link.url));
  const field = (f) =>
    record(f) && string(f.label) && string(f.prompt) && optional(f.text, string) && file(f.file);
  if (
    !record(value?.apps) ||
    !record(value.saved) ||
    !record(value.profile) ||
    !Object.values(value.profile).every((x) => typeof x === "string") ||
    !Object.entries(value.saved).every(([id, item]) => listing(id, item)) ||
    !Object.entries(value.apps).every(
      ([id, app]) =>
        listing(id, app?.item) &&
        file(app.pdf) &&
        optional(app.status, string) &&
        Array.isArray(app.fields) &&
        app.fields.every(field),
    )
  ) {
    throw Error("Unrecognized workspace");
  }
  for (const app of Object.values(value.apps)) repairLimits(app);
  return value;
}

function attachments(desk) {
  return Object.values(desk.apps)
    .flatMap((app) => [app.pdf, ...app.fields.map((f) => f.file)])
    .filter(Boolean);
}

// Never write on mount. A stale tab must not erase a newer application or
// remove a file that is still referenced by the last durable workspace.
export function openDesk(storage = () => window.localStorage) {
  let raw,
    error = "",
    desk = empty();
  try {
    raw = storage().getItem(storageKey);
    desk = parse(raw);
  } catch {
    error =
      raw === undefined
        ? unavailable
        : "The saved workspace could not be read. Its original data has been preserved. Changes will not be saved.";
  }
  let persisted = desk;
  const blocked = error;
  const snapshot = () => ({ desk, error });
  function commit(patch) {
    const previous = desk;
    for (const [id, app] of Object.entries(patch.apps ?? {})) {
      if (app !== previous.apps[id]) repairLimits(app);
    }
    desk = { ...desk, ...patch };
    function failed() {
      // A new binary without durable metadata would be stranded in IndexedDB.
      // Reject the upload so its caller can remove it; retain other edits.
      const before = new Set(attachments(previous).map((x) => x.id));
      if (attachments(desk).some((x) => !before.has(x.id))) desk = previous;
      return snapshot();
    }
    if (blocked) return failed();
    try {
      const store = storage();
      if (store.getItem(storageKey) !== raw) {
        error = changed;
        return failed();
      }
      const next = JSON.stringify(desk);
      store.setItem(storageKey, next);
      raw = next;
      error = "";
    } catch {
      error = unavailable;
      return failed();
    }
    const keep = new Set(attachments(desk).map((x) => x.id));
    const removed = attachments(persisted).filter((x) => !keep.has(x.id));
    persisted = desk;
    return { ...snapshot(), removed };
  }
  return { snapshot, commit, changed };
}
