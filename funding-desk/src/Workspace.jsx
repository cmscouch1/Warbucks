import React, { useState, useRef } from "react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  Download,
  FilePlus2,
  Plus,
  Trash2,
  UserRound,
} from "lucide-react";
import { Options, Panel, ReadNotice, date } from "./ui";
import { applicationListing } from "./discovery";
import { problem, suggest, wordCount, fit } from "./engine";
import { extract, field, pdfFields } from "./requirements";
import { attach, discard, download, packet, safe } from "./files";
import { Assistant } from "./Assistant";

function isReviewed(f) {
  if (f.reviewed !== true || !f.label.trim()) return false;
  if (f.kind === "proof") return f.file ? !!(f.file.id && f.file.name && !f.separate) : f.separate === true;
  return !problem(f, f.text ?? "");
}

export function Workspace({
  app,
  profile,
  save,
  back,
  onProfile,
  current,
  expired,
  remove,
  storageError,
  sourceChecked,
}) {
  const { fields, item } = app;
  const listing = applicationListing(item, current);
  const [index, select] = useState(0);
  const [adding, add] = useState(false);
  const [busy, spin] = useState(false);
  const [message, tell] = useState("");
  const editor = useRef(null);
  function focusItem(i) {
    select(i);
    tell("");
    if (window.matchMedia("(max-width:820px)").matches)
      requestAnimationFrame(() => editor.current?.scrollIntoView({ block: "start" }));
  }
  const f = fields[index];
  const draft = f && suggest(f, profile, item);
  const value = f?.text ?? draft?.text ?? "";
  const proof = f?.kind === "proof";
  const issue = f && (!f.label.trim() ? "Add a title above" : !proof && problem(f, value));
  const reviewedFields = fields.filter(isReviewed);
  const reviewed = reviewedFields.length;
  const answers = reviewedFields
    .filter((x) => !x.pdf && x.kind === "entry")
    .map(({ prompt, text }) => ({ prompt, text }));
  const complete = fields.length > 0 && reviewed === fields.length;
  // Old imports only stored maxChars; retain that ceiling until the form is reimported.
  const hardLimit =
    f?.pdf || f?.portal ? ("hardMaxChars" in f ? f.hardMaxChars : (f.maxChars ?? null)) : undefined;
  const cap = (limit) => (hardLimit == null ? limit : Math.min(hardLimit, limit ?? Infinity));
  const conflict = fit(item, profile).conflict;
  const update = (patch) => save({ ...app, ...patch });
  function modify(patch) {
    tell("");
    return update({ fields: fields.map((x, i) => (i === index ? { ...x, reviewed: false, ...patch } : x)) });
  }
  function append(newFields, extra = {}) {
    if (!newFields.length) throw Error("No fields found. Add an individual prompt or choose another form.");
    if (!update({ ...extra, fields: [...fields, ...newFields] })) return false;
    focusItem(fields.length);
    add(false);
    return true;
  }
  async function run(task) {
    spin(true);
    tell("");
    try {
      await task();
    } catch (error) {
      tell(error.message);
    } finally {
      spin(false);
    }
  }
  async function saveFile(file, commit) {
    const reference = await attach(file);
    if (!editor.current || !commit(reference)) {
      await discard(reference);
      throw Error("Application changed while attaching the file. Try attaching it again.");
    }
  }
  async function importPdf(file) {
    const { readForm } = await import("./documents");
    const entries = await readForm(new Uint8Array(await file.arrayBuffer()));
    if (!entries.length) throw Error("No empty, editable PDF text fields. Add prompts manually.");
    await saveFile(file, (pdf) => append(pdfFields(entries), { pdf }));
  }
  function fileInput(task, accept) {
    return (
      <input
        type="file"
        accept={accept}
        disabled={busy || !!storageError}
        onChange={(e) => {
          const file = e.target.files[0];
          e.target.value = "";
          if (file)
            run(async () => {
              if (file.size > 20000000) throw Error("Choose a file under 20 MB.");
              await task(file);
            });
        }}
      />
    );
  }
  function removeField() {
    if (!confirm(`Remove “${f.label}” from this application?`)) return;
    const rest = fields.filter((_, i) => i !== index);
    const pdf = rest.some((x) => x.pdf) ? app.pdf : undefined;
    update({ fields: rest, pdf });
    select(Math.max(0, index - 1));
    tell("");
  }
  return (
    <main className="wrap work">
      <div className="between">
        <button className="text" onClick={back}>
          <ArrowLeft size={17} />
          Applications
        </button>
        <button className="btn" onClick={onProfile}>
          <UserRound />
          Edit profile
        </button>
      </div>
      <h1>{item.title}</h1>
      <div className="between">
        <p>
          {item.sponsor} · Deadline: {date(listing.deadline)}
        </p>
        <Options
          label="Application status"
          value={app.status}
          values={{
            Draft: "Draft",
            "In review": "In review",
            Submitted: "Submitted",
            Awarded: "Awarded",
            Declined: "Declined",
          }}
          onChange={(status) => update({ status })}
        />
      </div>
      {conflict && (
        <p className="alert">
          Your applicant type may not match. Check who can submit before preparing responses.
        </p>
      )}
      {expired ? (
        <p className="alert">This round closed on {date(expired)}. Your work is still available here.</p>
      ) : (
        sourceChecked &&
        (!current || listing.deadline !== (item.deadline ?? null) || listing.schedule !== item.schedule) && (
          <p className="alert">
            {current
              ? `The schedule changed. Saved deadline: ${date(item.deadline)}.`
              : "This saved notice is no longer in the current catalog."}{" "}
            Check the sponsor’s site.
          </p>
        )
      )}
      <Assistant
        app={app}
        focus={index}
        profile={profile}
        onApply={({ fields: next, first }) => {
          if (update({ fields: next })) focusItem(first ?? 0);
        }}
      />
      <details className="notice">
        <summary>Review source & eligibility</summary>
        <ReadNotice item={item} />
        {listing.schedule && listing.schedule !== item.schedule && (
          <p className="prose">Current schedule: {listing.schedule}</p>
        )}
      </details>
      <div className="editor" inert={busy} aria-busy={busy}>
        <aside>
          <h3>Application checklist</h3>
          <small>
            {reviewed} of {fields.length} reviewed
          </small>
          <div className="tasks">
            {fields.map((x, i) => (
              <button key={i} aria-pressed={i === index} onClick={() => focusItem(i)}>
                {isReviewed(x) ? <CheckCircle2 size={17} /> : <Circle size={17} />}
                <span>{x.label.trim() || "Untitled requirement"}</span>
              </button>
            ))}
          </div>
          <button
            className="text"
            onClick={() => {
              add(true);
              tell("");
            }}
          >
            <Plus size={17} />
            Add requirements
          </button>
          {app.pdf ? (
            <p>Form: {app.pdf.name}</p>
          ) : (
            <label className="upload text">
              <FilePlus2 size={17} />
              Import fillable PDF{fileInput(importPdf, "application/pdf")}
            </label>
          )}
          <details>
            <summary>Fill a web form</summary>
            <p>
              With the optional Warbucks Chrome helper, copy blank prompts from the sponsor’s page, then paste
              into Add requirements. Review each answer here. Copying places personal data on your clipboard.
            </p>
            <button
              className="text"
              disabled={!answers.length}
              onClick={() =>
                run(async () => {
                  await navigator.clipboard.writeText(JSON.stringify(answers));
                  tell(`Copied ${answers.length} reviewed entries. Paste in the helper to preview matches.`);
                })
              }
            >
              <Copy size={16} />
              Copy reviewed answers ({answers.length})
            </button>
          </details>
          <p>
            Check detected items against the notice. Add missing questions and remove items that don’t apply.
            PDF import reads blank text fields only.
          </p>
        </aside>
        <section className="sheet" ref={editor}>
          {f ? (
            <React.Fragment key={index}>
              <div className="between">
                <small>
                  {f.pdf
                    ? "PDF field"
                    : f.portal
                      ? "Web field"
                      : proof
                        ? "Supporting material"
                        : f.kind === "budget"
                          ? "Budget"
                          : "Response"}{" "}
                  {index + 1} / {fields.length}
                </small>
                <button aria-label="Remove requirement" className="icon" onClick={removeField}>
                  <Trash2 size={17} />
                </button>
              </div>
              <h2>{f.label.trim() || "Untitled requirement"}</h2>
              {!f.label.trim() && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const label = new FormData(e.target).get("label").trim();
                    if (label) modify({ label });
                  }}
                >
                  <label>
                    Missing title
                    <input name="label" required pattern=".*\S.*" />
                  </label>
                  <button className="btn">Save title</button>
                </form>
              )}
              {f.prompt !== f.label && <p className="quote">{f.prompt}</p>}
              {proof ? (
                <>
                  <p>
                    Use the original document or confirm that it will be supplied separately. No official
                    evidence or third-party statements are generated.
                  </p>
                  <p>
                    Files are not encrypted. For sensitive records, use the sponsor’s secure portal and mark
                    them provided separately.
                  </p>
                  {f.file ? (
                    <p>
                      {f.file.name}{" "}
                      <button
                        className="text"
                        onClick={() => {
                          modify({ file: null });
                        }}
                      >
                        Detach
                      </button>
                    </p>
                  ) : (
                    <label>
                      Attach original · stored in this browser
                      {fileInput((file) => saveFile(file, (ref) => modify({ file: ref, separate: false })))}
                    </label>
                  )}
                  {!f.file && (
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={!!f.separate}
                        onChange={(e) => modify({ separate: e.target.checked })}
                      />
                      Provided separately
                    </label>
                  )}
                </>
              ) : (
                <>
                  <p>
                    {f.text !== undefined
                      ? "Your answer · profile changes won’t overwrite it."
                      : draft.text
                        ? `Profile suggestion · ${draft.sources.join(", ")}`
                        : draft.error ||
                          "No supported answer yet. Add relevant facts to your profile or write a response."}
                  </p>
                  <textarea
                    rows={9}
                    aria-label="Response"
                    value={value}
                    onChange={(e) => modify({ text: e.target.value })}
                  />
                  <div className="between">
                    <small className={issue ? "warning" : ""}>
                      {wordCount(value)}
                      {f.maxWords != null ? ` / ${f.maxWords}` : ""} words · {value.length}
                      {f.maxChars != null ? ` / ${f.maxChars}` : ""} characters {issue && `· ${issue}`}
                    </small>
                    {f.text !== undefined && draft.text && draft.text !== value && (
                      <button
                        className="text"
                        onClick={() => {
                          if (!value || confirm("Replace your answer with the profile suggestion?"))
                            modify({ text: undefined });
                        }}
                      >
                        Use profile suggestion
                      </button>
                    )}
                  </div>
                  <details>
                    <summary>Prompt & limits</summary>
                    <label>
                      Exact instructions
                      <textarea
                        rows="3"
                        readOnly={f.portal}
                        value={f.prompt}
                        onChange={(e) => {
                          const prompt = e.target.value;
                          const { minWords, minChars, maxWords, maxChars } = field(f.label, prompt);
                          modify({
                            prompt,
                            minWords,
                            minChars,
                            maxWords,
                            maxChars: cap(maxChars),
                            hardMaxChars: hardLimit,
                          });
                        }}
                      />
                    </label>
                    <div className="pair">
                      {["maxWords", "maxChars"].map((key, i) => (
                        <label key={key}>
                          Maximum {i ? "characters" : "words"}
                          <input
                            type="number"
                            min="1"
                            value={f[key] ?? ""}
                            max={i ? (hardLimit ?? undefined) : undefined}
                            disabled={i === 1 && hardLimit === 0}
                            onChange={(e) => {
                              const max = e.target.valueAsNumber;
                              if (e.target.value && (!Number.isSafeInteger(max) || max < 1)) return;
                              const limit = e.target.value ? max : undefined;
                              modify({ [key]: i ? cap(limit) : limit, hardMaxChars: hardLimit });
                            }}
                          />
                        </label>
                      ))}
                    </div>
                  </details>
                  <div className="actions">
                    <button
                      className="btn"
                      disabled={!value}
                      onClick={() =>
                        run(async () => {
                          await navigator.clipboard.writeText(value);
                          tell("Copied");
                        })
                      }
                    >
                      <Copy />
                      Copy
                    </button>
                    {!f.pdf && (
                      <>
                        <Options
                          label="Download format"
                          values={{
                            txt: "TXT",
                            docx: "DOCX",
                            pdf: "PDF",
                            ...(f.kind === "budget" ? { csv: "CSV" } : {}),
                          }}
                          value={f.format}
                          onChange={(format) => modify({ format })}
                        />
                        <button
                          className="btn"
                          disabled={!!issue || busy}
                          onClick={() =>
                            run(async () => {
                              const { deliverable } = await import("./documents");
                              download(
                                `${safe(f.label)}.${f.format}`,
                                await deliverable(f.label, value, f.format),
                              );
                            })
                          }
                        >
                          <Download />
                          Download draft
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
              <div className="review">
                <button
                  className="btn primary"
                  disabled={busy || !!issue || (proof && !f.separate && !f.file)}
                  onClick={() => {
                    modify({ text: value, reviewed: !isReviewed(f) });
                    if (!isReviewed(f)) {
                      const next = fields.findIndex((x, i) => i !== index && !isReviewed(x));
                      if (next >= 0) focusItem(next);
                    }
                  }}
                >
                  <Check />
                  {isReviewed(f) ? "Reopen item" : "Mark reviewed"}
                </button>
              </div>
            </React.Fragment>
          ) : (
            <div className="empty">
              <h2>Add the sponsor’s prompts</h2>
              <p>No specific requirements detected. Paste the questions or import a fillable PDF to start.</p>
              <button className="btn" onClick={() => add(true)}>
                Add requirements
              </button>
            </div>
          )}
          {!adding && message && (
            <p className="alert" role="status">
              {message}
            </p>
          )}
        </section>
      </div>
      <div className="between footer">
        <button
          className="text"
          onClick={() => {
            if (!confirm("Delete this application, including drafts and attached files?")) return;
            remove();
          }}
        >
          Delete application
        </button>
        <button
          className="btn primary"
          disabled={!complete || busy}
          onClick={() => run(async () => download(`${safe(item.title)}.zip`, await packet(app)))}
        >
          <Download />
          Download reviewed packet
        </button>
      </div>
      <p>
        {storageError ? "Changes may be unsaved." : "Saved in this browser."} Export includes reviewed items
        only. Check formatting, eligibility, signatures and all sponsor rules before submitting yourself.
      </p>
      {adding && (
        <Panel title="Add requirements" close={() => add(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const { kind, prompt, label } = Object.fromEntries(new FormData(e.target));
              run(() => {
                if (!prompt.trim()) throw Error("Enter the sponsor’s prompt or instructions.");
                return append(
                  kind === "auto"
                    ? extract(prompt, true)
                    : [field(label.trim() || prompt.trim().slice(0, 80), prompt.trim(), kind)],
                );
              });
            }}
          >
            <label>
              Type
              <select name="kind">
                <option value="auto">Detect from pasted lines</option>
                <option value="entry">Single field</option>
                <option value="document">Written document</option>
                <option value="budget">Budget</option>
                <option value="proof">Supporting material</option>
              </select>
            </label>
            <label>
              Title for single item
              <input name="label" />
            </label>
            <label>
              Exact prompts or directions
              <textarea
                name="prompt"
                rows="8"
                required
                placeholder={
                  "Email address\nTell us about your leadership (200 words)\nLetter of recommendation"
                }
              />
            </label>
            <p>
              For automatic detection, use one requirement per line. Check the results against the original.
            </p>
            {message && <p role="alert">{message}</p>}
            <button className="btn primary">Add to checklist</button>
          </form>
        </Panel>
      )}
    </main>
  );
}
