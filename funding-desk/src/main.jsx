import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowDownWideNarrow,
  Bookmark,
  Check,
  Compass,
  FileText,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  UserRound,
  X,
} from "lucide-react";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "@fontsource-variable/newsreader";
import { Landscape } from "./Landscape";
import { Facts, Link, Options, Panel, ReadNotice, Save, Type, date } from "./ui";
import { applicationListing, discover, filters, indexListings, toggleBookmark } from "./discovery";
import { fit, profileFields, evidenceFields } from "./engine";
import { extract } from "./requirements";
import { Workspace } from "./Workspace";
import { AssistantPanel } from "./Assistant";
import { openDesk, storageKey } from "./desk";
import { discard } from "./files";
import "./style.css";

const pages = { Discover: Compass, Saved: Bookmark, Applications: FileText };
function useCatalog() {
  const [data, set] = useState({ items: [], sources: [], today: new Date().toISOString().slice(0, 10) });
  const [error, warn] = useState("");
  const [busy, spin] = useState(true);
  const timer = useRef();
  async function sync(force = false) {
    clearTimeout(timer.current);
    spin(true);
    let delay = 300000;
    try {
      const res = await (force
        ? fetch("/api/refresh", { method: "POST", headers: { "X-Refresh": "catalog" } })
        : fetch("/api/catalog"));
      if (!res.ok) throw Error();
      const next = await res.json();
      set(next);
      warn("");
      if (next.sources.some((s) => s.checking)) delay = 1600;
    } catch {
      warn("Can’t reach the catalog. Saved listings and drafts are still available.");
      delay = 30000;
    } finally {
      spin(delay === 1600);
      timer.current = setTimeout(sync, delay);
    }
  }
  useEffect(() => {
    sync();
    return () => clearTimeout(timer.current);
  }, []);
  return { data, error, busy, sync };
}

function App() {
  const { data, busy, error, sync } = useCatalog();
  const [store] = useState(() => openDesk());
  const [{ desk, error: storageError }, setDesk] = useState(store.snapshot);
  const { profile, saved, apps } = desk;
  const [cleanupError, setCleanupError] = useState(false);
  const [page, go] = useState("Discover");
  const [panel, open] = useState(null);
  const [editing, edit] = useState(null);
  const [filter, setFilter] = useState(filters);
  const [limit, show] = useState(18);
  const search = useRef(null);
  useEffect(() => {
    const stale = (event) => {
      if (event.key === storageKey || event.key === null)
        setDesk((old) => ({ ...old, error: store.changed }));
    };
    window.addEventListener("storage", stale);
    return () => window.removeEventListener("storage", stale);
  }, [store]);
  useEffect(() => {
    if (!storageError) return;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [storageError]);
  useEffect(() => {
    const shortcut = (e) => {
      if (
        e.key === "/" &&
        !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) &&
        !document.querySelector("dialog")
      ) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const change = (patch) => {
    setFilter({ ...filter, ...patch });
    show(18);
  };
  const close = () => open(null);
  const navigate = (key) => {
    go(key);
    edit(null);
    change(filters);
    window.scrollTo(0, 0);
  };
  function update(patch) {
    const { desk, error, removed = [] } = store.commit(patch);
    setDesk({ desk, error });
    Promise.all(removed.map(discard)).catch(() => setCleanupError(true));
  }
  function saveApp(app) {
    const latest = store.snapshot().desk.apps;
    if (latest[app.item.id] !== apps[app.item.id]) return false;
    update({ apps: { ...latest, [app.item.id]: app } });
    return store.snapshot().desk.apps[app.item.id] === app;
  }
  function toggle(item) {
    update({ saved: toggleBookmark(saved, currentFor(item) || item) });
  }
  function start(item) {
    const existing = applicationFor(item);
    if (!existing)
      saveApp({ item, fields: extract(item.instructions || "", item.source === "manual"), status: "Draft" });
    close();
    navigate("Applications");
    edit(existing?.item.id || item.id);
  }
  const currentFor = useMemo(() => indexListings(data.items), [data.items]);
  const bookmarkFor = useMemo(() => indexListings(Object.values(saved)), [saved]);
  const applicationFor = indexListings(Object.values(apps), (app) => app.item);
  const applications = Object.values(apps).map((x) => x.item);
  const pool =
    page === "Discover"
      ? [
          ...data.items,
          ...applications.filter((x) => x.source === "manual" && (!x.deadline || x.deadline >= data.today)),
        ]
      : page === "Saved"
        ? [...new Set(Object.values(saved).map((x) => currentFor(x) || x))]
        : applications.map((item) => applicationListing(item, currentFor(item)));
  const results = editing ? [] : discover(pool, filter, profile, data.today, data.sources);
  const searchable = editing ? [] : discover(pool, { ...filter, q: "" }, profile, data.today, data.sources);
  const expiredOn = (item) => {
    if (item.closed) return item.deadline || data.today;
    const last = data.expired?.[item.id] || item.lastDeadline || item.deadline;
    return last && last < data.today ? last : null;
  };
  const activeFilters = [filter.source, filter.minimum, filter.within].filter(Boolean).length;
  const failed = data.sources.filter((s) => s.error);
  const profileButton = () => open("profile");
  const view = panel?.id && panel;
  return (
    <>
      <header>
        <div className="wrap top">
          <button className="brand" onClick={() => navigate("Discover")}>
            <img width="38" height="38" src="/mark.svg" alt="" />
            Warbucks
          </button>
          <nav>
            {Object.entries(pages).map(([name, Icon]) => (
              <button
                key={name}
                aria-current={name === page ? "page" : undefined}
                onClick={() => navigate(name)}
              >
                <Icon size={18} />
                {name}
              </button>
            ))}
          </nav>
          <div className="user">
            <button onClick={() => open("sources")}>
              <span className={"dot " + (error || failed.length ? "warn" : busy ? "pulse" : "")} />
              Sources
            </button>
            <button onClick={profileButton} aria-label="My profile">
              <span className="avatar">
                {profile.name?.trim()?.[0]?.toUpperCase() || <UserRound size={18} />}
              </span>
              <span>My profile</span>
            </button>
          </div>
        </div>
      </header>
      {storageError && (
        <div className="alert storage" role="alert">
          {storageError}
        </div>
      )}
      {cleanupError && (
        <div className="alert" role="alert">
          A detached file could not be removed from browser storage. Export your work before clearing site
          data.
        </div>
      )}
      {error && (
        <div className="alert" role="alert">
          {error} <button onClick={() => sync()}>Retry</button>
        </div>
      )}
      {editing ? (
        <Workspace
          key={editing}
          app={apps[editing]}
          storageError={storageError}
          profile={profile}
          save={saveApp}
          back={() => {
            edit(null);
            window.scrollTo(0, 0);
          }}
          onProfile={profileButton}
          current={currentFor(apps[editing].item)}
          expired={expiredOn(applicationListing(apps[editing].item, currentFor(apps[editing].item)))}
          sourceChecked={
            !!data.sources.find((s) => s.id === apps[editing].item.source && s.updated && !s.error)
          }
          remove={() => {
            const copy = { ...apps };
            delete copy[editing];
            update({ apps: copy });
            edit(null);
            window.scrollTo(0, 0);
          }}
        />
      ) : (
        <main>
          <div className="hero">
            <Landscape />
            <div className="wrap">
              <h1>
                {page === "Discover"
                  ? "Discover funding"
                  : page === "Saved"
                    ? "Saved opportunities"
                    : "My applications"}
              </h1>
              <div className="search">
                <Search size={21} />
                <input
                  aria-label="Search opportunities"
                  placeholder={
                    page === "Discover"
                      ? "Search by keyword, organization, or topic…"
                      : `Search ${page.toLowerCase()}…`
                  }
                  ref={search}
                  value={filter.q}
                  onChange={(e) => change({ q: e.target.value })}
                />
                {filter.q ? (
                  <button className="icon" aria-label="Clear search" onClick={() => change({ q: "" })}>
                    <X size={17} />
                  </button>
                ) : (
                  <kbd>/</kbd>
                )}
              </div>
            </div>
          </div>
          <section className="wrap">
            <div className="tools">
              <div className="tabs">
                {["All", "Grant", "Scholarship", "Fellowship"].map((type) => (
                  <button key={type} aria-pressed={filter.type === type} onClick={() => change({ type })}>
                    {type === "All" ? "All" : type + "s"}
                  </button>
                ))}
              </div>
              <div className="actions">
                <button className="btn" onClick={() => open("filters")}>
                  <SlidersHorizontal />
                  Filters {activeFilters || ""}
                </button>
                <div className="sort">
                  <ArrowDownWideNarrow size={17} />
                  <Options
                    label="Sort opportunities"
                    value={filter.sort}
                    values={{
                      featured: profile.kind || profile.topics ? "Best match" : "Featured",
                      deadline: "Deadline",
                      amount: "Highest award",
                      recent: "Newest",
                    }}
                    onChange={(sort) => change({ sort })}
                  />
                </div>
              </div>
            </div>
            <div className="count">
              <div aria-live="polite">
                <strong>{results.length.toLocaleString()}</strong>{" "}
                {results.length === 1 ? "opportunity" : "opportunities"}
                {busy && " · Refreshing…"}
                {!!failed.length && (
                  <button className="warning" onClick={() => open("sources")}>
                    {" "}
                    · {failed.length} source(s) unavailable
                  </button>
                )}
              </div>
              <div className="actions">
                <button className="text" onClick={() => open("assist")}>
                  Ask
                </button>
                <button className="text" onClick={() => open("add")}>
                  <Plus size={16} /> Add opportunity
                </button>
              </div>
            </div>
            <div className="grid">
              {results.slice(0, limit).map((item) => {
                const app = applicationFor(item);
                const expired = expiredOn(item);
                return (
                  <article key={item.id}>
                    <div className="between">
                      <Type type={item.type} />
                      <Save saved={!!bookmarkFor(item)} toggle={() => toggle(item)} />
                    </div>
                    <h2>
                      <button
                        onClick={() => {
                          if (page !== "Applications") return open(item);
                          edit(item.id);
                          window.scrollTo(0, 0);
                        }}
                      >
                        {item.title}
                      </button>
                    </h2>
                    <p>{item.sponsor}</p>
                    {(app || expired) && (
                      <small className="state">
                        {[app?.status, expired && "Past deadline"].filter(Boolean).join(" · ")}
                      </small>
                    )}
                    <Facts item={item} />
                  </article>
                );
              })}
            </div>
            {!results.length && (
              <div className="empty">
                <h2>
                  {busy
                    ? "Checking sources…"
                    : pool.length
                      ? "No matching opportunities"
                      : page === "Saved"
                        ? "No bookmarks yet"
                        : page === "Applications"
                          ? "No applications yet"
                          : "No listings available"}
                </h2>
                {!busy &&
                  (pool.length ? (
                    <button className="btn" onClick={() => change(filters)}>
                      Clear search and filters
                    </button>
                  ) : page !== "Discover" ? (
                    <button className="btn" onClick={() => navigate("Discover")}>
                      Explore opportunities
                    </button>
                  ) : (
                    <button className="btn" onClick={() => open("sources")}>
                      Check sources
                    </button>
                  ))}
              </div>
            )}
            {limit < results.length && (
              <button className="btn more" onClick={() => show(limit + 18)}>
                Show more opportunities
              </button>
            )}
          </section>
        </main>
      )}
      {panel === "sources" && (
        <Panel title="Funding sources" close={close}>
          <p>
            Automatic checks every six hours while the server runs. Listings without a known closing date stay
            visible. Confirm the current round with the sponsor.
          </p>
          {data.sources.map((s) => (
            <section className="feed" key={s.id}>
              <div className="between">
                <Link url={s.url}>{s.name}</Link>
                <strong>{s.count}</strong>
              </div>
              <p>{s.scope}</p>
              <small className={s.error ? "warning" : ""}>
                {s.checking
                  ? "Checking…"
                  : s.error
                    ? `Unavailable · ${s.updated ? "showing last successful sync" : "no cache"}`
                    : "Checked"}{" "}
                {s.updated && new Date(s.updated).toLocaleString()}
              </small>
            </section>
          ))}
          <p>
            Counts are before combining duplicate notices. Search covers indexed titles, summaries, providers
            and IDs, not private portals.
          </p>
          <button className="primary btn" disabled={busy} onClick={() => sync(true)}>
            <RefreshCw />
            Refresh sources
          </button>
          <p>Manual checks are limited to once per minute.</p>
        </Panel>
      )}
      {panel === "filters" && (
        <Panel title="Filters" close={close}>
          <label>
            Source
            <Options
              value={filter.source}
              values={{
                "": "All sources",
                ...Object.fromEntries(data.sources.map((s) => [s.id, s.name])),
                manual: "Added by me",
              }}
              onChange={(source) => change({ source })}
            />
          </label>
          <label>
            Deadline
            <Options
              value={filter.within}
              values={{ "": "Any deadline", 7: "Next 7 days", 30: "Next 30 days", 90: "Next 90 days" }}
              onChange={(within) => change({ within })}
            />
          </label>
          <label>
            Minimum advertised maximum (USD)
            <input
              type="number"
              min="0"
              placeholder="Any amount"
              value={filter.minimum}
              onChange={(e) => change({ minimum: e.target.valueAsNumber < 0 ? "" : e.target.value })}
            />
          </label>
          <p>
            Deadline and amount filters exclude listings without that information in the index. Some sponsors
            only show amounts in the full notice.
          </p>
          <div className="between">
            <button onClick={() => change({ within: "", minimum: "", source: "" })}>Reset filters</button>
            <button className="btn primary" onClick={close}>
              Show {results.length.toLocaleString()} {results.length === 1 ? "result" : "results"}
            </button>
          </div>
        </Panel>
      )}
      {panel === "profile" && (
        <Profile
          initial={profile}
          close={close}
          save={(profile) => {
            update({ profile });
            close();
          }}
        />
      )}
      {panel === "assist" && (
        <AssistantPanel
          close={close}
          scope={page}
          listings={searchable}
          profile={profile}
          onOpen={(item) => open(item)}
        />
      )}
      {panel === "add" && (
        <Panel title="Add opportunity" close={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const item = Object.fromEntries(new FormData(e.target));
              start({
                ...item,
                title: item.title.trim(),
                sponsor: item.sponsor.trim(),
                id: crypto.randomUUID(),
                source: "manual",
              });
            }}
          >
            <p>
              For a private portal or another source, paste the exact application prompts. This creates a
              local application.
            </p>
            <label>
              Opportunity title
              <input required name="title" pattern=".*\S.*" />
            </label>
            <label>
              Organization
              <input required name="sponsor" pattern=".*\S.*" />
            </label>
            <label>
              Listing URL
              <input name="url" type="url" pattern="https?://.+" placeholder="https://…" />
            </label>
            <div className="pair">
              <label>
                Type
                <select name="type">
                  <option>Scholarship</option>
                  <option>Grant</option>
                  <option>Fellowship</option>
                </select>
              </label>
              <label>
                Deadline
                <input type="date" name="deadline" />
              </label>
            </div>
            <label>
              Requirements · one per line
              <textarea
                rows="7"
                name="instructions"
                placeholder={"Full name\nEssay: Describe your career goals (250 words)\nOfficial transcript"}
              />
            </label>
            <button className="btn primary">Create application</button>
          </form>
        </Panel>
      )}
      {view && (
        <Notice
          key={view.id}
          item={view}
          expiredOn={expiredOn}
          source={data.sources.find((s) => s.id === view.source)}
          profile={profile}
          close={close}
          saved={!!bookmarkFor(view)}
          toggle={() => toggle(view)}
          existing={!!applicationFor(view)}
          start={start}
        />
      )}
    </>
  );
}

function Profile({ initial, close, save }) {
  return (
    <Panel title="My profile" close={close}>
      <p>
        Stored in this browser only, without encryption. Use a private device. Leave unknown facts blank and
        omit sensitive IDs.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save(Object.fromEntries(new FormData(e.target)));
        }}
      >
        <label>
          Applying as
          <select name="kind" defaultValue={initial.kind}>
            <option value="">Not specified</option>
            <option>Individual</option>
            <option>Organization</option>
          </select>
        </label>
        <div className="pair">
          {Object.entries(profileFields).map(([name, label]) => (
            <label key={name}>
              {label}
              <input name={name} type={name === "email" ? "email" : "text"} defaultValue={initial[name]} />
            </label>
          ))}
        </div>
        <h3>Evidence for drafts</h3>
        <p>
          Use complete sentences in your own voice. Suggestions select relevant passages from these notes and
          never invent answers.
        </p>
        {Object.entries(evidenceFields).map(([name, label]) => (
          <label key={name}>
            {label}
            <textarea name={name} rows="3" defaultValue={initial[name]} />
          </label>
        ))}
        <label>
          Budget items · USD, one per line
          <textarea
            name="budget"
            defaultValue={initial.budget}
            placeholder={"Materials: 250\nTravel: 150.50"}
          />
        </label>
        <div className="sticky between">
          <button
            type="button"
            onClick={() => {
              if (confirm("Clear your profile? Saved drafts will remain.")) save({});
            }}
          >
            Clear profile
          </button>
          <button className="btn primary">
            <Check />
            Save profile
          </button>
        </div>
      </form>
    </Panel>
  );
}

function Notice({ item, source, profile, saved, toggle, close, start, existing, expiredOn }) {
  const manual = item.source === "manual";
  const [details, set] = useState(manual ? item : undefined);
  const [error, warn] = useState("");
  useEffect(() => {
    if (manual) return;
    const controller = new AbortController();
    fetch("/api/detail?id=" + encodeURIComponent(item.id), { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw Error();
        set(await res.json());
      })
      .catch(() => {
        if (!controller.signal.aborted)
          warn("Details unavailable. Paste the official requirements in the application workspace.");
      });
    return () => controller.abort();
  }, [item.id, manual]);
  const full = { ...item, ...details, detailDeadline: !item.deadline && !!details?.deadline };
  const expired = expiredOn(full);
  const { conflict, matched } = fit(full, profile);
  const fields = extract(full.instructions || "", manual);
  return (
    <Panel title="Opportunity details" close={close}>
      <div className="between">
        <Type type={item.type} />
        <Save saved={saved} toggle={toggle} />
      </div>
      <h2>{item.title}</h2>
      <p>
        {[item.sponsor, source && !item.sponsor.includes(source.name) && source.name, item.number]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <Facts item={full} />
      {expired && (
        <p className="alert">
          {full.closed && !full.deadline
            ? "This notice is closed. Check the sponsor for a new round."
            : `This round closed on ${date(expired)}. Check the sponsor for a new round.`}
        </p>
      )}
      {conflict && (
        <p className="alert">
          You’re applying as an {profile.kind?.toLowerCase()}. This opportunity may require a different
          applicant type. Check the sponsor’s eligibility criteria before applying.
        </p>
      )}
      {matched.length > 0 && (
        <p>Profile keywords: {matched.join(", ")}. This is not an eligibility decision.</p>
      )}
      {error ? (
        <p className="warning">{error}</p>
      ) : !details ? (
        <p role="status">Reading the notice…</p>
      ) : (
        <>
          <h3>Detected requirements</h3>
          <p>
            {fields.length
              ? fields.map((x) => x.label).join(" · ")
              : "No specific fields detected. Add prompts or a fillable PDF from the sponsor."}
          </p>
        </>
      )}
      <ReadNotice item={full} />
      {full.rawDeadline && !full.deadline && (
        <p>The source lists {full.rawDeadline}, which may be a placeholder. Check the sponsor’s schedule.</p>
      )}
      <div className="sticky between">
        <Link url={item.url}>View source</Link>
        <button
          disabled={!existing && (!!expired || (!error && !details))}
          className="btn primary"
          onClick={() => start(full)}
        >
          {existing ? "Resume application" : "Start application"}
        </button>
      </div>
    </Panel>
  );
}
createRoot(document.getElementById("root")).render(<App />);
