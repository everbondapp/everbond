"use client";
import Link from "next/link";
import { useState } from "react";
import { short } from "@/lib/format";
import type { Bond, Coin, CoinPage, Home, Style } from "@/lib/types";
import s from "./Browse.module.css";
import { BondTile, Empty, NotOpen, Oops, useApi } from "./ui";

const STEP = 48;

export function Bonds() {
  const home = useApi<Home>("/api/home", 15);
  const styles = useApi<Style[]>("/api/styles");
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState("");
  const [sort, setSort] = useState<"newest" | "cap">("newest");
  const [shown, setShown] = useState(STEP);

  const coins = new Map(home.data?.coins.map((c) => [c.address as string, c]));
  const only = coins.has(chosen) ? chosen : "";
  const names = home.data?.coins.map((c) => `${c.name} (${c.symbol})`) ?? [];

  // The shared list holds each coin's latest bonds. One coin's page holds many more.
  const picked = coins.get(only);
  const latest = home.data?.bonds.filter((b) => !only || b.coin === only) ?? [];
  const more = !!picked?.vault && picked.vault.bondCount > latest.length;
  const full = useApi<CoinPage>(more ? `/api/coin/${only}` : null, 30);
  const loaded = more && full.data ? full.data.bonds : latest;
  const total = picked ? picked.vault?.bondCount ?? 0 : [...coins.values()].reduce((n, c) => n + (c.vault?.bondCount ?? 0), 0);

  const q = text.trim().toLowerCase();
  const found = loaded
    .filter((b) => {
      const c = coins.get(b.coin);
      return !q || [b.name, b.symbol, b.address, c?.name, c?.symbol].some((t) => t?.toLowerCase().includes(q));
    })
    .sort(sort === "cap"
      ? (a, b) => b.mcapEth - a.mcapEth
      : (a, b) => b.at - a.at || b.index - a.index);

  if (!home.data) return home.error ? <Oops text={home.error} retry={home.reload} /> : <div className="wait" role="status" aria-label="Loading bonds" />;
  if (!home.data.open) return <NotOpen />;
  if (!total && !only) return (
    <Empty title="No bonds yet" action={<Link className="btn small glow" href="/explore">See the coins</Link>}>A bond appears here as soon as a coin&rsquo;s vault has enough budget and someone makes it.</Empty>
  );

  const seen = Math.min(shown, found.length);
  return (
    <>
      <div className={s.tools}>
        <div className={s.fields}>
          <label className="field"><span>Find a bond</span><input type="search" value={text} placeholder="Bond or coin name" autoComplete="off" spellCheck={false} onChange={(e) => { setText(e.target.value); setShown(STEP); }} /></label>
          <label className="field"><span>Coin</span>
            <select value={only} onChange={(e) => { setChosen(e.target.value); setShown(STEP); }}>
              <option value="">All coins</option>
              {/* coins can share a name, so those also show their address */}
              {home.data.coins.map((c, i) => <option key={c.address} value={c.address}>{names[i]}{names.indexOf(names[i]) !== names.lastIndexOf(names[i]) && ` ${short(c.address)}`}</option>)}
            </select>
          </label>
        </div>
        <div className={`tabs ${s.sort}`} role="group" aria-label="Sort bonds by">
          <button aria-pressed={sort === "newest"} onClick={() => setSort("newest")}>Newest</button>
          <button aria-pressed={sort === "cap"} onClick={() => setSort("cap")}>Market cap</button>
        </div>
      </div>

      <p className={`soft ${s.count}`} role="status">
        {q ? `${found.length} of the ${loaded.length} bonds loaded here match.` : `Showing ${seen} of ${total} ${total === 1 ? "bond" : "bonds"}.`}
        {loaded.length < total && (only
          ? full.data ? ` The latest ${loaded.length} are loaded.` : full.error ? "" : " Loading the older ones."
          : ` The latest ${loaded.length} are loaded. Choose a coin to load more of its bonds.`)}
      </p>
      {more && full.error && !full.data && <p className={`dim ${s.count}`}>The older bonds did not load. <button className="link" onClick={full.reload}>Try again</button></p>}
      {styles.error && !styles.data && <p className={`dim ${s.count}`}>The style list did not load, so some pictures may show the wrong colours. <button className="link" onClick={styles.reload}>Try again</button></p>}

      {found.length
        ? <div className="grid">{found.slice(0, shown).map((b) => <BondTile key={b.address} bond={b} coin={coins.get(b.coin)} styles={styles.data} />)}</div>
        : q ? <Empty title="No bond matches" action={<button className="btn small quiet" onClick={() => setText("")}>Clear filter</button>}>None of the bonds loaded here have &ldquo;{text.trim()}&rdquo; in their name, symbol, address or coin.</Empty>
        : total ? <div className="wait" role="status" aria-label="Loading bonds" />
        : <Empty title="This coin has no bonds yet" action={<Link className="btn small quiet" href={`/coin/${only}`}>Open the coin</Link>}>Its page shows what the vault is waiting for.</Empty>}

      {found.length > shown && <button className={`btn quiet ${s.after}`} onClick={() => setShown(shown + STEP)}>Show more bonds</button>}
      {home.error && <p className={`dim ${s.after}`} role="status">The last refresh failed, so these figures may be a little old.</p>}
    </>
  );
}
