"use client";
import { useMemo, useRef, useState } from "react";
import { eth, ethText, num } from "@/lib/format";
import type { Coin } from "@/lib/types";
import { resting, Ring3D } from "./Ring3D";

const STOPS = [
  { name: "People trade the coin", short: "Trades", text: "Every buy and sell on Pons pays a 1% hook fee in ETH, plus the creator tax if the coin has one." },
  { name: "Pons pays the vault", short: "Fees", text: "Pons keeps 30% of the hook fee. The other 70% and the whole creator tax go to the coin's vault when Pons runs its sweep." },
  { name: "The vault splits it", short: "Split", text: "The share set at launch becomes bond budget and cannot be withdrawn. The rest belongs to the creator." },
  { name: "A bond is made", short: "Bond", text: "Whoever triggers it gets their gas back, up to what the bond spends on the coin. A new token appears, priced in the coin, with its whole supply locked in a pool." },
  { name: "The budget buys the coin", short: "Buyback", text: "Up to half of each bond's spend buys the main coin, puts it into the new pool and burns the bond tokens it receives. That buy is a trade too." },
];

/** ETH figures for one turn, from the same rules the contracts follow. */
export function turn({ volume, taxBps, shareBps, spend }: { volume: number; taxBps: number; shareBps: number; spend: number }) {
  const hookFee = volume * 0.01, toVault = hookFee * 0.7 + volume * taxBps / 10_000;
  const budget = toVault * shareBps / 10_000;
  const bonds = budget / spend, bought = budget / 2;
  const again = bought * (0.007 + taxBps / 10_000) * shareBps / 10_000;
  return { hookFee, toVault, budget, creator: toVault - budget, bonds, bought, again };
}

export function Wheel({ coins = [], full = false }: { coins?: Coin[]; full?: boolean }) {
  const [at, setAt] = useState(0);
  const [volume, setVolume] = useState(50);
  const [share, setShare] = useState(50);
  const [tax, setTax] = useState(1);
  const [spend, setSpend] = useState(0.002);
  const t = useMemo(() => turn({ volume, taxBps: tax * 100, shareBps: share * 100, spend }), [volume, share, tax, spend]);
  const figures = [ethText(volume), ethText(t.toVault), ethText(t.budget), num(Math.floor(t.bonds)), ethText(t.bought)];
  const labels = useRef<(HTMLElement | null)[]>([]);
  const total = coins.reduce((n, c) => n + (c.vault ? eth(c.vault.totalFees) : 0), 0);
  return (
    <div className="stack" style={{ gap: 40 }}>
      <div className="wheel">
        <div className="wheel-art" role="group" aria-label="Economy wheel: trades pay fees, fees fill the vault, the vault makes bonds, and bonds buy the coin">
          <Ring3D at={at} labels={labels} />
          {STOPS.map((s, i) => (
            <button key={s.short} ref={(el) => { labels.current[i] = el; }} className="stop" style={resting(i)} aria-pressed={i === at} onClick={() => setAt(i)}>
              <b>{s.short}</b><span>{figures[i]}</span>
            </button>
          ))}
          <p className="wheel-sum"><span>For {ethText(volume)} traded</span><strong className="figure">{num(Math.floor(t.bonds))} bonds</strong></p>
        </div>
        <div className="steps">
          {STOPS.map((s, i) => <button key={s.name} aria-expanded={i === at} onClick={() => setAt(i)}><b>{s.name}</b>{i === at && <p>{s.text}</p>}</button>)}
        </div>
      </div>
      {full && (
        <div className="split">
          <div className="card stack" style={{ gap: 20 }}>
            <h2 style={{ fontSize: "1.6rem" }}>Try your own numbers</h2>
            <label className="field"><span>Traded volume: {ethText(volume)}</span><input type="range" min={1} max={1000} value={volume} onChange={(e) => setVolume(+e.target.value)} /></label>
            <label className="field"><span>Share that makes bonds: {share}%</span><input type="range" min={10} max={100} value={share} onChange={(e) => setShare(+e.target.value)} /></label>
            <label className="field"><span>Creator tax: {tax}%</span><input type="range" min={0} max={10} step={0.5} value={tax} onChange={(e) => setTax(+e.target.value)} /></label>
            <label className="field"><span>Spend per bond: {ethText(spend)}</span><input type="range" min={0.0002} max={0.05} step={0.0002} value={spend} onChange={(e) => setSpend(+e.target.value)} /></label>
          </div>
          <div className="card stack">
            <h3>Where it goes</h3>
            <dl className="dl">
              <div><dt>Reaches the vault</dt><dd>{ethText(t.toVault)}</dd></div><div><dt>Bond budget</dt><dd>{ethText(t.budget)}</dd></div>
              <div><dt>Paid to the creator</dt><dd>{ethText(t.creator)}</dd></div><div><dt>Spent buying the coin</dt><dd>{ethText(t.bought)}</dd></div>
              <div><dt>Comes back as new budget</dt><dd>{ethText(t.again)}</dd></div>
            </dl>
            <p className="soft">The buyback only returns {t.budget ? num(t.again / t.budget * 100, 2) : 0}% of the budget to the wheel. It is outside trading that keeps it turning: when trading stops, so do new bonds.</p>
            {coins.length > 0 && <p className="soft">So far, vaults on Everbond have received {ethText(total)} in creator fees.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
