"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ethText, num, usd } from "@/lib/format";
import type { Coin, MarketRow } from "@/lib/types";
import s from "./Home.module.css";
import { Face, Oops, useApi } from "./ui";
import { turn } from "./Wheel";

const LINKS = 60;

/** Coins trading on Pons right now, and what a day like today would feed an Everbond vault. */
export function Forecast({ ethUsd, ours, failed, retry }: { ethUsd: number; ours: Coin[]; failed: string | null; retry: () => void }) {
  const { data, error, reload } = useApi<MarketRow[]>("/api/market", 60);
  const [pick, setPick] = useState(0);
  const [share, setShare] = useState(50);
  const [spend, setSpend] = useState(0.002);
  const taken = new Set(ours.map((c) => c.address.toLowerCase())); // these have a vault already
  const rows = data?.filter((r) => r.volume24h && !taken.has(r.address.toLowerCase())).slice(0, 6) ?? [];
  const coin = rows[pick] ?? rows[0];
  const [seen, setSeen] = useState(0);
  const t = turn({ volume: coin && ethUsd ? (coin.volume24h ?? 0) / ethUsd : 0, taxBps: 0, shareBps: share * 100, spend });
  const bonds = Math.min(14_400, Math.floor(t.bonds)); // ten a minute at most

  useEffect(() => { // count towards the new answer
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { setSeen(bonds); return; }
    let id = 0, from = -1;
    const start = seen, begin = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - begin) / 500), v = Math.round(start + (bonds - start) * (1 - (1 - k) ** 3));
      if (v !== from) { from = v; setSeen(v); }
      if (k < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bonds]);

  if (!data) return error ? <Oops text={error} retry={reload} /> : <div className={`wait ${s.tall}`} role="status" aria-label="Loading coins from Pons" />;
  if (!ethUsd) return failed ? <Oops text={failed} retry={retry} /> : <div className={`wait ${s.tall}`} role="status" aria-label="Loading the ETH price" />;
  if (!coin) return <Oops text="No Pons coins came back from the price service just now." retry={reload} />;
  const lit = Math.round(LINKS * Math.min(1, Math.log10(1 + seen) / 4));
  return (
    <div className={s.board}>
      <div className={s.picks} role="group" aria-label="Coins trading on Pons">
        {rows.map((r, i) => (
          <button key={r.address} aria-pressed={r === coin} onClick={() => setPick(i)}>
            <Face logo={r.image} coin={r.address} symbol={r.symbol} size={40} />
            <span><b>{r.name}</b><small>{usd(r.volume24h ?? 0)} traded in 24h</small></span>
            {r.change24h !== null && <span className={`num ${r.change24h < 0 ? "bad" : "good"}`}>{r.change24h > 0 ? "+" : ""}{num(r.change24h, 1)}%</span>}
          </button>
        ))}
      </div>
      <div className={s.answer}>
        <p className="soft">With a vault, the last 24 hours of {coin.symbol || coin.name} could have paid for</p>
        <p className={`figure num ${s.big}`} aria-live="polite">{seen.toLocaleString("en-US")} <span>{seen === 1 ? "bond" : "bonds"}</span></p>
        <div className={s.meter} aria-hidden="true">{Array.from({ length: LINKS }, (_, i) => <i key={i} data-on={i < lit} />)}</div>
        <div className="two">
          <label className="field"><span>Share that makes bonds: {share}%</span><input type="range" min={10} max={100} value={share} onChange={(e) => setShare(+e.target.value)} /></label>
          <label className="field"><span>Spend per bond: {ethText(spend)}</span><input type="range" min={0.0004} max={0.05} step={0.0002} value={spend} onChange={(e) => setSpend(+e.target.value)} /></label>
        </div>
        <dl className={s.flow}>
          <div><dt>Fees to the vault</dt><dd className="num">{ethText(t.toVault)}</dd></div>
          <div><dt>Bond budget</dt><dd className="num">{ethText(t.budget)}</dd></div>
          <div><dt>Yours to keep</dt><dd className="num">{ethText(t.creator)}</dd></div>
        </dl>
        <p className={`dim ${s.read}`}>An estimate from GeckoTerminal&apos;s 24 hour volume, worked out as if each coin had a vault and no creator tax. <Link className="link" href="/wheel">See the full sum</Link></p>
      </div>
    </div>
  );
}
