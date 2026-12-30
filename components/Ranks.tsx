"use client";
import Link from "next/link";
import { useState } from "react";
import { eth, ethText, num, usd } from "@/lib/format";
import type { Coin, Home } from "@/lib/types";
import s from "./Browse.module.css";
import { COIN_LIMIT } from "./Explore";
import { Empty, Face, NotOpen, Oops, useApi } from "./ui";

type Board = { label: string; about: string; none: string; left: (n: number) => string; of: (c: Coin) => number; big: (v: number, usdPerEth: number) => string; small: (v: number, usdPerEth: number) => string };
const coinWord = (n: number) => `${n} ${n === 1 ? "coin" : "coins"}`;

const BOARDS = {
  bonds: {
    label: "Bonds made", about: "How many bonds each coin's vault has made since launch.",
    none: "No coin has made a bond yet.", left: (n) => `${coinWord(n)} with no bonds yet ${n === 1 ? "is" : "are"} left out.`,
    of: (c) => c.vault?.bondCount ?? 0, big: (v) => num(v), small: (v) => (v === 1 ? "bond" : "bonds"),
  },
  fees: {
    label: "Creator fees", about: "ETH in creator fees that has reached each vault since launch, before it is split between bonds and the creator.",
    none: "No vault has received creator fees yet.", left: (n) => `${coinWord(n)} with no fees yet ${n === 1 ? "is" : "are"} left out.`,
    of: (c) => (c.vault ? eth(c.vault.totalFees) : 0), big: (v) => ethText(v), small: (v, p) => usd(v * p),
  },
  cap: {
    label: "Market cap", about: "The current pool price times the coin's full supply. It moves with every trade and is not money anyone can take out.",
    none: "No coin has a price yet.", left: (n) => `${coinWord(n)} without a price ${n === 1 ? "is" : "are"} left out.`,
    of: (c) => c.mcapEth, big: (v, p) => usd(v * p), small: (v) => ethText(v),
  },
} satisfies Record<string, Board>;
type Key = keyof typeof BOARDS;

export function Ranks() {
  const { data: home, error, reload } = useApi<Home>("/api/home", 15);
  const [key, setKey] = useState<Key>("bonds");
  if (!home) return error ? <Oops text={error} retry={reload} /> : <div className="wait" role="status" aria-label="Loading ranks" />;
  if (!home.open) return <NotOpen />;
  if (!home.coins.length) return <Empty title="Nothing to rank yet" action={<Link className="btn small glow" href="/launch">Launch coin</Link>}>Ranks start with the first coin launched on Everbond.</Empty>;

  const board: Board = BOARDS[key];
  const rows = home.coins.map((coin) => ({ coin, v: board.of(coin) })).filter((r) => r.v > 0).sort((a, b) => b.v - a.v);
  const left = home.coins.length - rows.length;
  return (
    <>
      <div className={s.tools}>
        <div className={`tabs ${s.sort}`} role="group" aria-label="Rank coins by">
          {(Object.keys(BOARDS) as Key[]).map((k) => <button key={k} aria-pressed={k === key} onClick={() => setKey(k)}>{BOARDS[k].label}</button>)}
        </div>
      </div>
      <p className={`soft ${s.count} ${s.note}`} role="status">{board.about}</p>
      {rows.length ? (
        <ol className={`list ${s.plain}`}>
          {rows.map(({ coin, v }) => {
            const place = 1 + rows.findIndex((r) => r.v === v); // equal figures share a place
            return (
              <li key={coin.address}>
                <Link className={s.rank} href={`/coin/${coin.address}`}>
                  <span className={`num ${s.place}`}>{place}</span>
                  <Face logo={coin.logo} coin={coin.address} symbol={coin.symbol} size={42} />
                  <div style={{ minWidth: 0 }}><b>{coin.name}</b><small>{coin.symbol}</small></div>
                  <div className={s.chain} aria-hidden="true"><i style={{ width: `${(v / rows[0].v) * 100}%` }} /></div>
                  <div className={`num ${s.value}`}><b>{board.big(v, home.ethUsd)}</b><small>{board.small(v, home.ethUsd)}</small></div>
                </Link>
              </li>
            );
          })}
        </ol>
      ) : <Empty title={board.none}>Coins move onto this list as soon as they have a figure to compare.</Empty>}
      {(left > 0 && rows.length > 0 || home.coins.length >= COIN_LIMIT || error) && (
        <p className={`dim ${s.after} ${s.note}`}>
          {left > 0 && rows.length > 0 && `${board.left(left)} `}
          {home.coins.length >= COIN_LIMIT && `Only the latest ${COIN_LIMIT} coins are ranked. `}
          {error && "The last refresh failed, so these figures may be a little old."}
        </p>
      )}
    </>
  );
}
