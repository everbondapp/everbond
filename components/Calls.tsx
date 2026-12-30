"use client";
import Link from "next/link";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { keccak256, type Address } from "viem";
import { boardAbi } from "@/lib/abi";
import { BOARD } from "@/lib/addresses";
import { num, short, span } from "@/lib/format";
import type { Call, Home, Style } from "@/lib/types";
import { Art, Empty, Face, NotOpen, Oops, useApi, useNow } from "./ui";
import { useWallet } from "./wallet";
import css from "./People.module.css";

/** A call stores the position in this list, so the order can never change. */
export const REASONS = ["Strong start", "Lots of bonds", "Good story", "Undervalued", "Just a feeling"] as const;

/** Everyone's picture is a bond drawing seeded by their address, in the style they chose. */
export const Avatar = memo(function Avatar({ who, styleId, styles, size = 44 }: { who: Address; styleId: number; styles?: Style[] | null; size?: number }) {
  return <span className={css.avatar} style={{ width: size, height: size }}><Art seed={keccak256(who)} styleId={styleId} styles={styles} size={size} /></span>;
});

/** Names and picture styles for a list of wallets. Where a read fails the address is shown instead. */
function useNames(whos: string) {
  const { client } = useWallet();
  const [names, set] = useState(new Map<Address, { name: string; styleId: number }>());
  useEffect(() => {
    if (!whos) return;
    let on = true;
    const list = whos.split(",") as Address[];
    client.multicall({ batchSize: 0, contracts: list.map((who) => ({ address: BOARD, abi: boardAbi, functionName: "profiles", args: [who] }) as const) })
      .then((r) => {
        if (on) set(new Map(r.flatMap((x, i) => (x.status === "success" ? [[list[i], { name: x.result[0].trim(), styleId: x.result[2] }] as const] : []))));
      }, () => {});
    return () => { on = false; };
  }, [client, whos]);
  return names;
}

/** Which of these wallets `me` follows. */
function useFollows(me: Address | null, whos: string) {
  const { client } = useWallet();
  const id = `${me}:${whos}`;
  const [state, set] = useState<{ id: string; on: Set<Address> | null }>({ id: "", on: null });
  const load = useCallback(() => {
    if (!me) return;
    const list = whos ? (whos.split(",") as Address[]) : [];
    if (!list.length) { set({ id, on: new Set() }); return; }
    client.multicall({ allowFailure: false, batchSize: 0, contracts: list.map((who) => ({ address: BOARD, abi: boardAbi, functionName: "follows", args: [me, who] }) as const) })
      .then((r) => set({ id, on: new Set(list.filter((_, i) => r[i])) }), () => set({ id, on: null }));
  }, [client, me, whos, id]);
  useEffect(() => { load(); }, [load]);
  const ready = state.id === id;
  return { on: ready ? state.on : null, failed: ready && !state.on, reload: load };
}

const wallets = (calls: Call[] | null) => [...new Set((calls ?? []).map((c) => c.who))].sort().join();

/** `solo` leaves out who made each call, for one person's own page. */
export function CallList({ calls, styles, solo = false }: { calls: Call[]; styles: Style[] | null; solo?: boolean }) {
  const now = useNow();
  const names = useNames(solo ? "" : wallets(calls));
  return (
    <div className="list">
      {calls.map((c) => {
        const person = names.get(c.who);
        const tone = Math.abs(c.times - 1) < 0.005 ? "" : c.times > 1 ? "good" : "bad";
        return (
          <div key={`${c.who}${c.coin}`} className={solo ? `${css.call} ${css.solo}` : css.call}>
            {!solo && (
              <Link href={`/u/${c.who}`} className={css.pair}>
                <Avatar who={c.who} styleId={person?.styleId ?? 0} styles={styles} />
                <span><b><bdi>{person?.name || short(c.who)}</bdi></b>{person?.name && <small>{short(c.who)}</small>}</span>
              </Link>
            )}
            <Link href={`/coin/${c.coin}`} className={css.pair}>
              <Face logo={c.logo} coin={c.coin} symbol={c.symbol} size={44} />
              <span><b><bdi>{c.symbol || short(c.coin)}</bdi></b><small>{REASONS[c.reason] ?? "No reason given"}{now > 0 && `, ${span(now - c.at)} ago`}</small></span>
            </Link>
            <div className={`${css.times} num`}><b className={tone}>{num(c.times)}x</b><small>since the call</small></div>
          </div>
        );
      })}
    </div>
  );
}

const TABS = [["new", "Newest"], ["best", "Best"], ["follow", "Following"]] as const;
/** /api/calls returns this many at most. */
const WINDOW = 100;

export function Calls() {
  const { address, open } = useWallet();
  const home = useApi<Home>("/api/home");
  const calls = useApi<Call[]>("/api/calls", 20);
  const styles = useApi<Style[]>("/api/styles");
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("new");
  const all = calls.data;
  const whos = useMemo(() => wallets(all), [all]);
  const follows = useFollows(tab === "follow" ? address : null, whos);
  const list = useMemo(() => {
    if (!all) return [];
    if (tab === "best") return [...all].sort((a, b) => b.times - a.times);
    if (tab === "follow") return all.filter((c) => follows.on?.has(c.who));
    return all;
  }, [all, tab, follows.on]);

  const body = () => {
    if (home.data && (!home.data.open || home.data.missing.includes("board"))) return <NotOpen />;
    if (!all) return calls.error ? <Oops text={calls.error} retry={calls.reload} /> : <div className="wait" />;
    if (!all.length) return <Empty title="No calls yet" action={<Link className="btn small" href="/explore">Find a coin</Link>}>Open any coin you like the look of and call it there.</Empty>;
    if (tab === "follow") {
      if (!address) return <Empty title="Connect to see who you follow" action={<button className="btn small" onClick={open}>Connect wallet</button>}>Follows are saved on-chain with your wallet.</Empty>;
      if (follows.failed) return <Oops text="The chain did not say who you follow." retry={follows.reload} />;
      if (!follows.on) return <div className="wait" />;
      if (!list.length) return <Empty title="Nothing here yet">Nobody you follow made one of the latest {all.length === 1 ? "calls" : `${all.length} calls`}. Open a caller&rsquo;s page to follow them.</Empty>;
    }
    return <CallList calls={list} styles={styles.data} />;
  };

  return (
    <div className="wrap page">
      <div className="page-head">
        <h1>Calls</h1>
        <p>A call is one wallet saying it likes a coin. Each wallet can call a coin once, and a call can never be edited. Calls are opinions, not advice.</p>
      </div>
      <div className="stack" style={{ gap: 20 }}>
        <div className="row between">
          <div className={`tabs ${css.tabs}`} role="group" aria-label="Sort calls">
            {TABS.map(([id, label]) => <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}
          </div>
          <Link className="btn small quiet" href="/explore">Find a coin to call</Link>
        </div>
        <p className="soft">2x means the price is now twice what it was when the call was made.{all && all.length >= WINDOW && ` This page covers the latest ${WINDOW} calls.`}</p>
        {body()}
      </div>
    </div>
  );
}
