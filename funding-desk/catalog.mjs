import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const interval = 6 * 60 * 60 * 1000;
const day = () => new Date().toISOString().slice(0, 10);

// Merge NSF announcements with their Grants.gov listings by solicitation, not by
// sponsor URL (some state agencies use one page for dozens of different grants).
function identity(item) {
  const nsf =
    item.number?.match(/^(?:NSF\s*)?(\d\d)-?(\d{3})$/i) ?? item.url.match(/\/nsf(\d\d)-?(\d{3})\//i);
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
      snapshot = JSON.parse(await readFile(filename(source), "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") console.warn("Ignoring unreadable source cache", source.id);
    }
    states.set(source.id, { rows: [], ...snapshot, source, details: new Map() });
  }

  async function load(state) {
    const { source } = state;
    state.checking = true;
    try {
      const rows = await source.list();
      if (
        !rows.length ||
        rows.some((x) => !x.title || !x.id || x.source !== source.id || !/^https?:\/\//i.test(x.url))
      )
        throw new Error("No valid listing set");
      const snapshot = { rows, updated: Date.now() };
      const file = filename(source);
      await writeFile(file + ".tmp", JSON.stringify(snapshot));
      await rename(file + ".tmp", file);
      Object.assign(state, snapshot, { error: null, details: new Map() });
    } catch (error) {
      console.warn("Could not refresh", source.name, error.message);
      state.error = "Refresh failed";
    } finally {
      state.checking = false;
    }
  }
  function refresh(force = false) {
    return Promise.all(
      [...states.values()].map((state) => {
        const id = state.source.id;
        if (pending.has(id)) return pending.get(id);
        if (!force && Date.now() - state.updated < interval) return;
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
      const current = state.rows.filter((x) => !x.deadline || x.deadline >= today);
      status.push({
        id,
        name,
        url,
        scope,
        count: current.length,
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
            deadline: preferred.deadline || other.deadline,
            alternate: other.url,
          });
        }
      }
    }
    return {
      items: [...rows.values()].filter((x) => !x.deadline || x.deadline >= today),
      sources: status,
      today,
    };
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
