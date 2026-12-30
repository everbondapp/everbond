"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { num, usd } from "@/lib/format";
import type { Coin, Home, MarketRow } from "@/lib/types";
import s from "./Browse.module.css";
import { CoinLine, Empty, Face, NotOpen, Oops, useApi } from "./ui";

/** /api/home reads at most this many coins, newest first. */
export const COIN_LIMIT = 200;
const STEP = 40;

const budget = (c: Coin) => (c.vault ? Number(c.vault.feeBudget) + Number(c.vault.topUpBudget) : 0);
const SORTS = {
  newest: ["Newest", null],
  cap: ["Market cap", (c: Coin) => c.mcapEth],
  bonds: ["Bonds", (c: Coin) => c.vault?.bondCount ?? 0],
  budget: ["Budget", budget],
} as const;
type Sort = keyof typeof SORTS;

const has = (q: string, c: { name: string; symbol: string; address: string }) =>
  !q || [c.name, c.symbol, c.address].some((t) => t.toLowerCase().includes(q));

const MarketLine = ({ row }: { row: MarketRow }) => (
  <Link className="line" href={`/coin/${row.address}`}>
    <Face logo={row.image} coin={row.address} symbol={row.symbol || row.name} />
    <div><b>{row.name}</b><small>{row.symbol}</small></div>
    <div className="num"><b>{row.fdvUsd ? usd(row.fdvUsd) : "–"}</b><small>market cap</small></div>
    <div className="num"><b>{row.volume24h === null ? "–" : usd(row.volume24h)}</b><small>24h volume</small></div>
    <div className="num"><b className={!row.change24h ? "" : row.change24h > 0 ? "good" : "bad"}>{row.change24h === null ? "–" : `${row.change24h > 0 ? "+" : ""}${num(row.change24h, 1)}%`}</b><small>24h change</small></div>
  </Link>
);

export function Explore() {
  const home = useApi<Home>("/api/home", 15);
  const market = useApi<MarketRow[]>("/api/market", 60);
  const fromUrl = useSearchParams().get("q") ?? "";
  const [text, setText] = useState(fromUrl);
  const [sort, setSort] = useState<Sort>("newest");
  const [shown, setShown] = useState(STEP);
  const written = useRef(fromUrl);

  // The address bar follows the box after a pause, and the box follows a search made in the header.
  useEffect(() => { if (fromUrl !== written.current) { written.current = fromUrl; setText(fromUrl); setShown(STEP); } }, [fromUrl]);
  useEffect(() => {
    if (text === written.current) return;
    const t = setTimeout(() => {
      written.current = text;
      history.replaceState(null, "", text ? `/explore?q=${encodeURIComponent(text)}` : "/explore");
    }, 350);
    return () => clearTimeout(t);
  }, [text]);

  const q = text.trim().toLowerCase();
  const clear = <button className="btn small quiet" onClick={() => setText("")}>Clear filter</button>;
  const nothing = /^0x[0-9a-f]{40}$/.test(q)
    ? <Empty title="That address is not in this list" action={<Link className="btn small quiet" href={`/coin/${q}`}>Open this address</Link>}>It may still be a coin on Pons, or a bond. Open it to check the chain directly.</Empty>
    : <Empty title="No coin matches" action={clear}>Nothing here has &ldquo;{text.trim()}&rdquo; in its name, symbol or address.</Empty>;

  const coins = home.data?.coins ?? [];
  const found = coins.filter((c) => has(q, c));
  const by = SORTS[sort][1];
  if (by) found.sort((a, b) => by(b) - by(a));

  const ours = new Set(coins.map((c) => c.address.toLowerCase()));
  const rows = market.data?.filter((m) => !ours.has(m.address.toLowerCase()));
  const matches = rows?.filter((m) => has(q, m));

  return (
    <>
      <section aria-labelledby="ours">
        <div className={s.tools}>
          <div className={s.fields}>
            <label className="field"><span>Find a coin</span><input type="search" value={text} placeholder="Name, symbol or address" autoComplete="off" spellCheck={false} onChange={(e) => { setText(e.target.value); setShown(STEP); }} /></label>
          </div>
          {coins.length > 1 && <div className={`tabs ${s.sort}`} role="group" aria-label="Sort Everbond coins by">
            {(Object.keys(SORTS) as Sort[]).map((k) => <button key={k} aria-pressed={sort === k} onClick={() => setSort(k)}>{SORTS[k][0]}</button>)}
          </div>}
        </div>
        <h2 id="ours" style={{ marginBottom: 8 }}>Launched on Everbond</h2>
        {!home.data
          ? home.error ? <Oops text={home.error} retry={home.reload} /> : <div className="wait" role="status" aria-label="Loading Everbond coins" />
          : !home.data.open ? <NotOpen />
          : !coins.length ? <Empty title="No coins yet" action={<Link className="btn small glow" href="/launch">Launch coin</Link>}>The first coin launched here will show up in this list.</Empty>
          : <>
              <p className={`soft ${s.count}`} role="status">
                {q ? `${found.length} of ${coins.length} coins match` : coins.length === 1 ? "1 coin" : `${coins.length} coins`}
                {coins.length >= COIN_LIMIT && `. This page reads the latest ${COIN_LIMIT}.`}
              </p>
              {found.length
                ? <ul className={`list ${s.plain} ${s.coins}`} data-sort={sort}>{found.slice(0, shown).map((c) => <li key={c.address}><CoinLine coin={c} usd={home.data!.ethUsd} /></li>)}</ul>
                : nothing}
              {found.length > shown && <button className={`btn quiet ${s.after}`} onClick={() => setShown(shown + STEP)}>Show more coins</button>}
              {home.error && <p className={`dim ${s.after}`} role="status">The last refresh failed, so these figures may be a little old.</p>}
            </>}
      </section>

      <section className={s.panel} aria-labelledby="pons">
        <h2 id="pons">Live on Pons</h2>
        <p className={`soft ${s.intro}`}>
          The Pons coins with the most trading over the last 24 hours. {home.data ? "They were launched on Pons directly, not on Everbond, so they have no vault here and make no bonds." : home.error ? "Some may also have been launched on Everbond, because that list did not load." : ""}
          Figures come from <a className="link" href="https://www.geckoterminal.com/robinhood/pons-v3/pools" target="_blank" rel="noreferrer nofollow">GeckoTerminal</a> and refresh about once a minute.
        </p>
        {/* Wait for our own list too: a coin launched here can also be in the Pons list. */}
        {!rows || !matches || (!home.data && !home.error)
          ? market.error && !rows ? <Oops text={market.error} retry={market.reload} /> : <div className="wait" role="status" aria-label="Loading Pons coins" />
          : matches.length ? <ul className={`list ${s.plain}`}>{matches.map((m) => <li key={m.address}><MarketLine row={m} /></li>)}</ul>
          : rows.length ? <p className="soft">None of the {rows.length} coins listed here match the filter.</p>
          : <p className="soft">GeckoTerminal lists no other Pons coins right now.</p>}
      </section>
    </>
  );
}
