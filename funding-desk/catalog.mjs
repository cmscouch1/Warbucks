import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const interval = 6 * 60 * 60 * 1000;
const retryInterval = 5 * 60 * 1000;
const cacheVersion = 2;
const day = () => new Date().toISOString().slice(0, 10);

// Providers use dates decades out (e.g. 2076 and 2099) for rolling notices.
export function deadlineFields(deadline, raw = deadline) {
  if (deadline && Number(deadline.slice(0, 4)) >= new Date().getUTCFullYear() + 40)
    return { deadline: null, rawDeadline: raw };
  return { deadline };
}

function validateRows(rows, source) {
  if (!Array.isArray(rows) || !rows.length) throw new Error("No listings");
  const ids = new Set();
  return rows.map((row) => {
    if (
      row?.source !== source.id ||
      ![row.id, row.title, row.sponsor, row.url].every((s) => typeof s === "string" && s.trim()) ||
      ids.has(row.id) ||
      !/^https?:\/\//i.test(row.url) ||
      !URL.canParse(row.url) ||
      [row.deadline, row.lastDeadline, row.posted].some(
        (d) => d != null && (typeof d !== "string" || !/^\d{4}-\d\d-\d\d$/.test(d)),
      )
    )
      throw new Error("Invalid or duplicate listing");
    ids.add(row.id);
    return row.deadline ? { ...row, ...deadlineFields(row.deadline) } : row;
  });
}

// Merge NSF announcements with their Grants.gov listings by solicitation, not by
// sponsor URL (some state agencies use one page for dozens of different grants).
function identity(item) {
  const nsf =
    String(item.number).match(/^(?:NSF\s*)?(\d\d)-?(\d{3})$/i) ?? item.url.match(/\/nsf(\d\d)-?(\d{3})\//i);
  return nsf && /NSF|National Science Foundation/i.test(item.sponsor) ? `nsf-${nsf[1]}-${nsf[2]}` : item.id;
}

export async function catalog(sources, directory) {
  const states = new Map();
  const pending = new Map();
  const filename = (source) => join(directory, source.id + ".json");
  await mkdir(directory, { recursive: true });
  for (const source of sources) {
    let snapshot;
    try {
      const { updated, rows, version } = JSON.parse(await readFile(filename(source), "utf8"));
      if (!Number.isFinite(updated) || updated > Date.now()) throw new Error("Invalid cache time");
      snapshot = {
        rows: validateRows(rows, source),
        updated,
        nextCheck: version === cacheVersion ? updated + interval : 0,
      };
    } catch (error) {
      if (error.code !== "ENOENT") console.warn("Ignoring unreadable source cache", source.id);
    }
    states.set(source.id, { rows: [], ...snapshot, source, details: new Map() });
  }

  async function load(state) {
    const { source } = state;
    state.checking = true;
    try {
      const rows = validateRows(await source.list(state.rows), source);
      const snapshot = { rows, updated: Date.now(), version: cacheVersion };
      const file = filename(source);
      await writeFile(file + ".tmp", JSON.stringify(snapshot));
      await rename(file + ".tmp", file);
      Object.assign(state, snapshot, { error: null, details: new Map() });
      state.nextCheck = snapshot.updated + interval;
    } catch (error) {
      console.warn("Could not refresh", source.name, error.message);
      state.error = "Refresh failed";
      state.nextCheck = Date.now() + retryInterval;
    } finally {
      state.checking = false;
    }
  }
  function refresh(force = false) {
    return Promise.all(
      [...states.values()].map((state) => {
        const id = state.source.id;
        if (pending.has(id)) return pending.get(id);
        if (!force && Date.now() < state.nextCheck) return;
        const task = load(state).finally(() => pending.delete(id));
        pending.set(id, task);
        return task;
      }),
    );
  }
  function snapshot(today = day()) {
    const rows = new Map();
    const status = [];
    for (const state of states.values()) {
      const { id, name, url, scope } = state.source;
      status.push({
        id,
        name,
        url,
        scope,
        count: 0,
        updated: state.updated,
        error: state.error,
        checking: state.checking,
      });
      for (const { detail, ...item } of state.rows) {
        const key = identity(item);
        const existing = rows.get(key);
        if (!existing) rows.set(key, item);
        else if (existing.id !== item.id) {
          const solicitation = [existing, item].find((x) => x.url.includes("/solicitation"));
          const preferred = solicitation ?? existing;
          const other = preferred === item ? existing : item;
          rows.set(key, {
            ...preferred,
            sourceIds: [preferred.source, other.source],
            listingIds: [preferred.id, other.id],
            posted: preferred.posted || other.posted,
            deadline: preferred.schedule ? preferred.deadline : preferred.deadline || other.deadline,
            rawDeadline: preferred.rawDeadline || other.rawDeadline,
            alternate: other.url,
          });
        }
      }
    }
    const items = [...rows.values()].filter((x) => {
      const expires = x.lastDeadline || x.deadline;
      return !expires || expires >= today;
    });
    for (const source of status)
      source.count = items.filter((item) => item.source === source.id || item.sourceIds?.includes(source.id)).length;
    return { items, sources: status, today };
  }
  function detail(id) {
    for (const { source, rows, details } of states.values()) {
      const item = rows.find((x) => x.id === id);
      if (!item) continue;
      if (!details.has(id)) {
        const result = source.detail(item).catch((error) => {
          details.delete(id);
          throw error;
        });
        details.set(id, result);
      }
      return details.get(id);
    }
    return null;
  }
  return { refresh, snapshot, detail };
}
