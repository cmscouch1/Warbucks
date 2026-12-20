import React, { useEffect, useState } from "react";
import { Panel } from "./ui";
import { applyProposals, contextFor, defaultSelection, preview } from "./assistance.js";

export function Assistant({ scope, listings, app, focus, profile, onOpen, onApply }) {
  const [info, setInfo] = useState(null);
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [picked, setPicked] = useState([]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/assist", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then(setInfo)
      .catch(() => setError("The model service is not configured."));
    return () => controller.abort();
  }, []);
  async function run(event) {
    event.preventDefault();
    if (!info) return;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const res = await fetch("/api/assist", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Warbucks": "assist" },
        body: JSON.stringify({
          ...contextFor({ app, focus, profile, scope, listings }),
          request,
          origin: info.origin,
          model: info.model,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw Error(body.error || "Could not prepare a response.");
      setResult(body);
      setPicked(body.proposals ? defaultSelection(app.fields, body.proposals, request) : []);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const destination = info
    ? `${info.model} at ${info.origin}${info.local ? " (this computer)" : ""}`
    : "the configured model";
  return (
    <section className="assist">
      <form onSubmit={run}>
        <label>
          Ask in your own words
          <textarea
            rows={app ? 3 : 2}
            required
            maxLength={16000}
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            placeholder={
              app
                ? "Prepare the application, revise this answer, or list what is still missing."
                : "Find scholarships for a first-year chemistry student, or compare the closest grants."
            }
          />
        </label>
        <p>
          This request, relevant profile facts, and the current notice or listings are sent to {destination}.
          Search uses this page and its filters, and reads notices before ranking. The keyword box does not limit it.
          Files and other applications are not sent. Nothing is saved until you choose the drafts.
        </p>
        <button className="btn primary" disabled={busy || !info}>
          {busy ? "Working…" : app ? "Prepare drafts" : "Search with the model"}
        </button>
      </form>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {result?.message && <p role="status">{result.message}</p>}
      {result?.matches && (
        <div className="assist-list">
          {result.matches.map((match) => {
            const item = listings.find((x) => x.id === match.id);
            return (
              <article key={match.id}>
                <h3>{item?.title || match.id}</h3>
                <p>{match.reason}</p>
                {item && (
                  <button className="text" onClick={() => onOpen(item)}>
                    Open listing
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}
      {result?.proposals && (
        <div className="assist-list">
          {result.proposals.map((proposal, i) => {
            const field = preview(app.fields, proposal);
            return (
              <label className="check" key={i}>
                <input
                  type="checkbox"
                  disabled={!field}
                  checked={picked.includes(i)}
                  onChange={(e) =>
                    setPicked(e.target.checked ? [...picked, i] : picked.filter((x) => x !== i))
                  }
                />
                <span>
                  <b>{proposal.label}</b>
                  {proposal.missing && <small className="warning"> · {proposal.missing}</small>}
                  {proposal.text && <p className="prose">{proposal.text}</p>}
                  {proposal.evidence?.length > 0 && <small>Evidence: {proposal.evidence.join(", ")}</small>}
                </span>
              </label>
            );
          })}
          <button
            className="btn primary"
            disabled={!picked.length}
            onClick={() => {
              const next = applyProposals(
                app.fields,
                picked.map((i) => result.proposals[i]),
              );
              onApply(next);
            }}
          >
            Add selected drafts
          </button>
        </div>
      )}
    </section>
  );
}

export function AssistantPanel(props) {
  return (
    <Panel title={props.app ? "Prepare this application" : "Ask the funding desk"} close={props.close} wide>
      <Assistant {...props} />
    </Panel>
  );
}
