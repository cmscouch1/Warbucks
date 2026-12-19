import React, { useEffect, useRef } from "react";
import { ArrowUpRight, Bookmark, CalendarDays, GraduationCap, Landmark, Orbit, X } from "lucide-react";

export function date(value) {
  if (!value) return "See notice";
  return new Date(value + "T12:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
export function external(url) {
  try {
    return /^https?:$/.test(new URL(url).protocol);
  } catch {
    return false;
  }
}
export function Link({ url, children }) {
  return (
    external(url) && (
      <a href={url} target="_blank" rel="noopener noreferrer">
        {children} <ArrowUpRight size={15} />
      </a>
    )
  );
}
export function Type({ type }) {
  const Icon = { Grant: Landmark, Scholarship: GraduationCap, Fellowship: Orbit }[type] || Landmark;
  return (
    <span className={"type " + type}>
      <Icon size={16} />
      {type}
    </span>
  );
}
export function Save({ saved, toggle }) {
  return (
    <button
      className={"icon bookmark " + (saved ? "active" : "")}
      aria-label={saved ? "Remove from saved" : "Save opportunity"}
      aria-pressed={saved}
      onClick={toggle}
    >
      <Bookmark fill={saved ? "currentColor" : "none"} size={21} />
    </button>
  );
}
export function Facts({ item }) {
  return (
    <div className="facts">
      <span>
        <small>Award</small>
        <b>{item.award || "See notice"}</b>
      </span>
      <span>
        <small>Deadline</small>
        <b>
          <CalendarDays size={15} />
          {date(item.deadline)}
        </b>
      </span>
    </div>
  );
}
export function Panel({ title, close, children, wide = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? "wide" : ""}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="inside">
        <div className="panel-head">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Options({ value, onChange, values, label }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {Object.entries(values).map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </select>
  );
}
export function ReadNotice({ item }) {
  return (
    <>
      {item.eligibility &&
        (item.eligibility.length > 650 ? (
          <details>
            <summary>Who can apply · full criteria</summary>
            <p className="prose">{item.eligibility}</p>
          </details>
        ) : (
          <>
            <h3>Who can apply</h3>
            <p className="prose">{item.eligibility}</p>
          </>
        ))}
      {item.summary && (
        <>
          <h3>Overview</h3>
          <p className="prose">{item.summary}</p>
        </>
      )}
      {item.instructions && (
        <details>
          <summary>Source text & instructions</summary>
          <p className="prose">{item.instructions}</p>
        </details>
      )}
      <div className="links">
        <Link url={item.url}>Original listing</Link>
        <Link url={item.alternate}>Other listing</Link>
        {item.links?.map(({ url, label }, i) => (
          <Link key={i} url={url}>
            {label}
          </Link>
        ))}
      </div>
    </>
  );
}
