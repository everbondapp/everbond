"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { encodeFunctionData, keccak256, type Address } from "viem";
import { boardAbi } from "@/lib/abi";
import { BOARD } from "@/lib/addresses";
import { EXPLORER } from "@/lib/chain";
import { short } from "@/lib/format";
import type { Call, Home, Style } from "@/lib/types";
import { Avatar, CallList } from "./Calls";
import { StylePick } from "./Styles";
import { CoinLine, Empty, NotOpen, Oops, useApi } from "./ui";
import { useWallet } from "./wallet";
import css from "./People.module.css";

type Person = { name: string; link: string; styleId: number };
const bytes = (s: string) => new TextEncoder().encode(s).length;
const isWeb = (s: string) => /^https?:\/\/[^\s"'<>\\]+$/i.test(s) && URL.canParse(s);

export function Profile({ who }: { who: Address }) {
  const { address } = useWallet();
  const home = useApi<Home>("/api/home", 30);
  const calls = useApi<Call[]>("/api/calls", 30);
  const styles = useApi<Style[]>("/api/styles");
  const saved = useApi<Person>(`/api/profile/${who}`);
  // What this wallet saved a moment ago. The API can lag behind it.
  const [own, setOwn] = useState<Person | null>(null);
  const [editing, setEditing] = useState(false);
  const person = own ?? saved.data;
  const me = address === who;
  const name = person?.name.trim(), link = person?.link.trim();
  const coins = home.data?.coins.filter((c) => c.vault?.creator === who);
  const theirs = calls.data?.filter((c) => c.who === who);

  if (home.data && (!home.data.open || home.data.missing.includes("board"))) {
    return <div className="wrap page"><div className="page-head"><h1>{short(who)}</h1></div><NotOpen /></div>;
  }
  return (
    <div className="wrap page">
      <div className={css.person}>
        <Avatar who={who} styleId={person?.styleId ?? 0} styles={styles.data} size={104} />
        <div>
          <h1><bdi>{name || short(who)}</bdi></h1>
          <a className={`soft num ${css.wrapAny}`} href={`${EXPLORER}/address/${who}`} target="_blank" rel="noreferrer">{who}</a>
          {link && (isWeb(link)
            ? <a className={`link ${css.wrapAny}`} href={link} target="_blank" rel="noreferrer nofollow">{link.replace(/^https?:\/\//i, "").replace(/\/$/, "")}</a>
            : <span className={`soft ${css.wrapAny}`}>{link}</span>)}
          {!person && saved.error && <p className="soft">The name and link did not load. <button className="link" onClick={saved.reload}>Try again</button></p>}
        </div>
        {me ? <button className="btn small quiet" aria-expanded={editing} disabled={!person} onClick={() => setEditing(!editing)}>{editing ? "Close" : "Edit profile"}</button> : <Follow who={who} />}
      </div>

      {me && editing && person && <EditProfile who={who} start={person} styles={styles} onSaved={(p) => { setOwn(p); setEditing(false); }} />}

      <section className={css.section}>
        <h2>Coins</h2>
        {!coins || !home.data ? (home.error ? <Oops text={home.error} retry={home.reload} /> : <div className="wait" />)
          : coins.length ? <div className="list">{coins.map((c) => <CoinLine key={c.address} coin={c} usd={home.data!.ethUsd} />)}</div>
          : <Empty title="No coins" action={me && <Link className="btn small glow" href="/launch">Launch coin</Link>}>{me ? "You are" : "This wallet is"} not the creator of any coin on Everbond right now.</Empty>}
      </section>

      <section className={css.section}>
        <h2>Calls</h2>
        {!theirs ? (calls.error ? <Oops text={calls.error} retry={calls.reload} /> : <div className="wait" />)
          : theirs.length ? <><p className="soft">Calls are opinions, not advice. 2x means the price has doubled since the call.</p><CallList calls={theirs} styles={styles.data} solo /></>
          : <Empty title="No calls" action={me && <Link className="btn small" href="/explore">Find a coin</Link>}>{calls.data!.length >= 100 ? "None of the latest 100 calls came from this wallet." : me ? "You have not called a coin yet." : "This wallet has not called a coin yet."}</Empty>}
      </section>
    </div>
  );
}

function Follow({ who }: { who: Address }) {
  const { address, client, open, send } = useWallet();
  const [on, setOn] = useState<boolean | "failed" | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setOn(null);
    if (!address) return;
    try { setOn(await client.readContract({ address: BOARD, abi: boardAbi, functionName: "follows", args: [address, who] })); }
    catch { setOn("failed"); }
  }, [address, client, who]);
  useEffect(() => { load(); }, [load]);

  if (!address) return <button className="btn small glow" onClick={open}>Follow</button>;
  if (on === "failed") return <div className="row"><small className="soft">Could not check if you follow them.</small><button className="btn small quiet" onClick={load}>Try again</button></div>;
  return (
    <button className={`btn small ${on ? "quiet" : "glow"}`} disabled={busy || on === null} onClick={async () => {
      setBusy(true);
      const ok = await send({ to: BOARD, data: encodeFunctionData({ abi: boardAbi, functionName: "follow", args: [who, !on] }) }, on ? "Unfollow" : "Follow");
      setBusy(false);
      if (ok) setOn(!on);
    }}>{on ? "Unfollow" : "Follow"}</button>
  );
}

function EditProfile({ who, start, styles, onSaved }: { who: Address; start: Person; styles: Parameters<typeof StylePick>[0]["styles"]; onSaved: (p: Person) => void }) {
  const { send } = useWallet();
  const [name, setName] = useState(start.name);
  const [link, setLink] = useState(start.link);
  const [styleId, setStyleId] = useState(start.styleId);
  const [busy, setBusy] = useState(false);
  const next = { name: name.trim(), link: link.trim(), styleId };
  const nameProblem = bytes(next.name) > 32 ? `That is ${bytes(next.name) - 32} too long` : null;
  const linkProblem = !next.link ? null
    : !/^https:/i.test(next.link) || !isWeb(next.link) ? "Use a full address that starts with https://"
    : bytes(next.link) > 100 ? `That is ${bytes(next.link) - 100} too long` : null;
  const same = next.name === start.name && next.link === start.link && styleId === start.styleId;
  return (
    <form className={`card ${css.form}`} style={{ marginTop: 28 }} onSubmit={async (e) => {
      e.preventDefault();
      if (nameProblem || linkProblem || same) return;
      setBusy(true);
      const ok = await send({ to: BOARD, data: encodeFunctionData({ abi: boardAbi, functionName: "setProfile", args: [next.name, next.link, styleId] }) }, "Save profile");
      setBusy(false);
      if (ok) onSaved(next);
    }}>
      <h2 style={{ fontSize: "1.5rem" }}>Edit profile</h2>
      <div className="two">
        <label className="field" data-bad={!!nameProblem}>
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!nameProblem} autoComplete="off" />
          <small>{nameProblem ?? "Up to 32 letters. Accents and symbols count as more than one."}</small>
        </label>
        <label className="field" data-bad={!!linkProblem}>
          <span>Link</span>
          <input type="url" value={link} onChange={(e) => setLink(e.target.value)} aria-invalid={!!linkProblem} placeholder="https://" autoComplete="off" spellCheck={false} />
          <small>{linkProblem ?? "Your site or social page. Up to 100 letters, or leave it empty."}</small>
        </label>
      </div>
      <div className="field">
        <span>Picture style</span>
        <StylePick styles={styles} value={styleId} onPick={setStyleId} seed={keccak256(who)} />
        <small>Your picture is drawn from your address, so it is yours in every style.</small>
      </div>
      <p className="soft">Your profile is saved on-chain, where anyone can read it. Old versions stay in the chain&rsquo;s history.</p>
      <div className="row"><button className="btn glow" disabled={busy || same || !!nameProblem || !!linkProblem}>Save profile</button></div>
    </form>
  );
}
