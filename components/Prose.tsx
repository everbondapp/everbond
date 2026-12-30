import type { ReactNode } from "react";
import s from "./Prose.module.css";

export type Section = { id: string; title: string; body: ReactNode };

/** A long page of text with a contents list that stays in view on wide screens. */
export const Prose = ({ title, lead, sections }: { title: string; lead: ReactNode; sections: Section[] }) => (
  <div className="wrap page">
    <header className="page-head"><h1>{title}</h1><p>{lead}</p></header>
    <div className={s.layout}>
      <nav className={s.contents} aria-label="On this page">
        <ol>{sections.map((x) => <li key={x.id}><a href={`#${x.id}`}>{x.title}</a></li>)}</ol>
      </nav>
      <article className={`prose ${s.body}`}>
        {sections.map((x) => <section key={x.id} id={x.id} aria-labelledby={`${x.id}-h`}><h2 id={`${x.id}-h`}>{x.title}</h2>{x.body}</section>)}
      </article>
    </div>
  </div>
);

/** Name on the left, explanation on the right. */
export const Rows = ({ label, rows }: { label: string; rows: [ReactNode, ReactNode][] }) => (
  <table className={s.rows}>
    <caption>{label}</caption>
    <tbody>{rows.map(([name, text], i) => <tr key={i}><th scope="row">{name}</th><td>{text}</td></tr>)}</tbody>
  </table>
);

export const Code = ({ label, children }: { label: string; children: string }) => (
  <pre className={s.code} tabIndex={0} role="region" aria-label={label}><code>{children}</code></pre>
);

/** The Everbond mark with its two links pulled apart. Shared by the not-found and error pages. */
export const Apart = ({ title, text, code, children }: { title: string; text: string; code?: string | null; children: ReactNode }) => (
  <div className="wrap page">
    <div className="stack" style={{ gap: 26, justifyItems: "start" }}>
      <svg width="260" height="92" viewBox="0 0 260 92" fill="none" strokeWidth="13" aria-hidden="true">
        <rect x="8" y="20" width="100" height="54" rx="27" stroke="var(--glow)" transform="rotate(-9 58 47)" />
        <rect x="150" y="20" width="100" height="54" rx="27" stroke="var(--ice)" transform="rotate(7 200 47)" />
      </svg>
      <div className="page-head" style={{ marginBottom: 0 }}><h1>{title}</h1><p>{text}</p>{code && <p className="dim">Error code: {code}</p>}</div>
      <div className="row">{children}</div>
    </div>
  </div>
);
