"use client";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { Address, Hex } from "viem";
import { BUILT_IN, bondSvg, svgUrl } from "@/lib/art";
import { ethText, num, pictures } from "@/lib/format";
import type { Bond, Coin, Style } from "@/lib/types";

/** Session storage: the coin this tab launched last, so its page can tell "not here yet" from "no such coin". */
export const LAUNCHED = "everbond.launched";

/** Reads one of the app's API routes and keeps it fresh while the tab is visible. */
export function useApi<T>(path: string | null, every = 0) {
  const [state, set] = useState<{ data: T | null; error: string | null; path: string | null }>({ data: null, error: null, path: null });
  const load = useCallback(async () => {
    if (!path) return;
    const fail = (error: string) => set((s) => ({ data: s.path === path ? s.data : null, error, path }));
    let r: Response;
    try { r = await fetch(path, { cache: "no-store" }); } catch { return fail("You seem to be offline"); }
    const body = await r.json().catch(() => null);
    if (r.ok && body !== null) set({ data: body, error: null, path });
    else fail(body?.error ?? "The site did not answer. Try again in a moment.");
  }, [path]);
  useEffect(() => {
    load();
    if (!every) return;
    const t = setInterval(() => { if (!document.hidden) load(); }, every * 1000);
    return () => clearInterval(t);
  }, [load, every]);
  const fresh = state.path === path;
  return { data: fresh ? state.data : null, error: fresh ? state.error : null, reload: load };
}

export function useNow() {
  const [now, set] = useState(0);
  useEffect(() => { const tick = () => set(Date.now() / 1000); tick(); const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);
  return now;
}

export function Art({ seed, styleId, styles, size = 200, label = "" }: { seed: Hex; styleId: number; styles?: Style[] | null; size?: number; label?: string }) {
  const s = styles?.[styleId] ?? BUILT_IN[styleId];
  if (!s) return <span className="face blank" role={label ? "img" : undefined} aria-label={label || undefined} style={{ width: size, height: size }} />;
  return <img className="face" src={svgUrl(bondSvg(seed, s.palette, s.form))} alt={label} width={size} height={size} loading="lazy" />;
}

/** A coin's own picture. Its initials show only when no source has one. */
export function Face({ logo, coin, symbol, size = 48, round = 12 }: { logo: string | null; coin?: Address; symbol: string; size?: number; round?: number }) {
  const [tried, setTried] = useState(0);
  const url = pictures(logo, coin)[tried];
  return url
    ? <img key={url} className="face" src={url} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" style={{ borderRadius: round }} onError={() => setTried(tried + 1)} />
    : <span className="face blank" aria-hidden="true" style={{ width: size, height: size, borderRadius: round, fontSize: size * 0.36 }}>{symbol.slice(0, 2) || "?"}</span>;
}

export const BondTile = ({ bond, coin, styles }: { bond: Bond; coin?: Coin; styles?: Style[] | null }) => (
  <Link className="tile" href={`/coin/${bond.address}`}>
    <Art seed={bond.seed} styleId={bond.styleId} styles={styles} />
    <div style={{ minWidth: 0, display: "grid" }}><b>{bond.name}</b><small className="soft">{coin ? `priced in ${coin.symbol}` : bond.symbol}</small></div>
    <span className="num">{ethText(bond.mcapEth)}</span>
  </Link>
);

export const CoinLine = ({ coin, usd }: { coin: Coin; usd: number }) => (
  <Link className="line" href={`/coin/${coin.address}`}>
    <Face logo={coin.logo} coin={coin.address} symbol={coin.symbol} />
    <div><b>{coin.name}</b><small>{coin.symbol}</small></div>
    <div className="num"><b>{coin.mcapEth ? `$${num(coin.mcapEth * usd)}` : "–"}</b><small>market cap</small></div>
    <div className="num"><b>{coin.vault?.bondCount ?? 0}</b><small>{coin.vault?.bondCount === 1 ? "bond" : "bonds"}</small></div>
    <div className="num"><b>{ethText(coin.vault ? (Number(coin.vault.feeBudget) + Number(coin.vault.topUpBudget)) / 1e18 : 0)}</b><small>budget</small></div>
  </Link>
);

export const Empty = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => <div className="empty"><h3>{title}</h3><p>{children}</p>{action}</div>;
export const Oops = ({ text, retry }: { text: string; retry: () => void }) => <Empty title="This did not load" action={<button className="btn small quiet" onClick={retry}>Try again</button>}>{text}</Empty>;
export const NotOpen = () => (
  <Empty title="The Everbond contracts are not on-chain yet" action={<Link className="btn small glow" href="/activate">See the contracts</Link>}>
    Launching opens as soon as they are deployed. Any wallet can send them, and they land at the same fixed addresses whoever does it.
  </Empty>
);
