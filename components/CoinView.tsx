"use client";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { encodeFunctionData, parseAbi, type Address } from "viem";
import { bondAbi, boardAbi, vaultAbi } from "@/lib/abi";
import { BOARD } from "@/lib/addresses";
import { EXPLORER, STATE_VIEW, stateViewAbi, ZERO } from "@/lib/chain";
import { amountText, ethText, num, short, span, usd } from "@/lib/format";
import { bondKey, poolId, priceOf, SUPPLY } from "@/lib/pool";
import type { Bond, CoinPage, Style, Vault } from "@/lib/types";
import { REASONS } from "./Calls";
import { PriceChart } from "./PriceChart";
import { outlook, pct, useLive } from "./outlook";
import { clip, parseAmount, Trade } from "./Trade";
import { Art, BondTile, Empty, Face, LAUNCHED, Oops, useApi, useNow } from "./ui";
import { useWallet } from "./wallet";
import css from "./CoinView.module.css";

type Page = CoinPage & { bond: Address | null };
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Some nodes learn about a new coin a minute or two late. */
const justLaunched = (address: string) => {
  try { const last = JSON.parse(sessionStorage.getItem(LAUNCHED) ?? "null"); return !!last && same(last.coin, address) && Date.now() - last.at < 300_000; } catch { return false; }
};

export function CoinView({ address }: { address: string }) {
  const { data, error, reload } = useApi<Page>(`/api/coin/${encodeURIComponent(address)}`, 10);
  const { data: styles } = useApi<Style[]>("/api/styles");
  // The API holds an answer for a few seconds, so look again once that has passed.
  const refresh = useCallback(() => { reload(); setTimeout(reload, 5000); }, [reload]);

  if (!data) {
    if (error === "Not found") {
      if (justLaunched(address)) return <Empty title="Your coin is launched">The chain data this page reads is a little behind. The coin will show here by itself, usually within a minute or two.</Empty>;
      return (
        <Empty title="No coin found at this address" action={<Link className="btn small quiet" href="/explore">See all coins</Link>}>
          This page works for Pons v3 coins that trade against ETH on Robinhood Chain, and for bonds made by Everbond. A coin launched in the last few minutes can take a moment to show, and this page keeps looking for it. Otherwise, check the address.
        </Empty>
      );
    }
    if (error === "That is not an address") {
      return (
        <Empty title="That is not an address" action={<Link className="btn small quiet" href="/explore">See all coins</Link>}>
          A coin address starts with 0x and has 40 more characters after it.
        </Empty>
      );
    }
    if (error) return <Oops text={error} retry={reload} />;
    return <div className="stack" role="status" aria-label="Loading the coin"><div className="wait" /><div className={css.layout}><div className={`wait ${css.waitChart}`} /><div className={`wait ${css.waitChart}`} /></div></div>;
  }
  return (
    <>
      {error && <p className={`soft ${css.stale}`} role="status">The last refresh failed, so these figures may be a little old.</p>}
      {data.bond ? <BondView page={data} address={data.bond} styles={styles} refresh={refresh} /> : <MainView page={data} styles={styles} refresh={refresh} />}
    </>
  );
}

/* ---------------------------------------------------------------- main coin */

function MainView({ page, styles, refresh }: { page: Page; styles: Style[] | null; refresh: () => void }) {
  const { vault, ethUsd } = page;
  const symbol = clip(page.symbol) || "coin";
  const maker = vault?.creator ?? page.deployer;
  return (
    <>
      <header className={css.head}>
        <Face logo={page.logo} coin={page.address} symbol={page.symbol} size={92} round={22} />
        <div className={css.title}>
          <h1>{page.name || short(page.address)}</h1>
          <p className={css.ticker}>{page.symbol}</p>
          <Where address={page.address} />
        </div>
      </header>
      {page.description && <p className={css.about}>{page.description}</p>}
      <Links coin={page.address} />

      <dl className={`facts ${css.facts}`}>
        <Fact name="Price" top={page.priceEth ? usd(page.priceEth * ethUsd) : "No price yet"} below={page.priceEth ? ethText(page.priceEth) : null} />
        <Fact name="Market cap" top={page.priceEth ? usd(page.mcapEth * ethUsd) : "No price yet"} below={page.priceEth ? ethText(page.mcapEth) : null} />
        {vault && <Fact name="Bonds made" top={vault.bondCount.toLocaleString("en-US")} below={`${num(vault.shareBps / 100)}% of fees make more`} />}
        <Fact name="Creator" top={<a className={css.plain} href={`${EXPLORER}/address/${maker}`} target="_blank" rel="noreferrer nofollow">{short(maker)}</a>}
          below={page.launchedAt ? `launched ${new Date(page.launchedAt * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : null} />
      </dl>

      <div className={css.layout}>
        <div className={css.first}><PriceChart address={page.address} symbol={symbol} /></div>
        <aside className={css.side}><div className="sticky">{page.priceEth ? <Trade coin={page} onDone={refresh} /> : <NoPool symbol={symbol} />}</div></aside>
        <div className={css.rest}>
          {vault
            ? <><Schedule page={page} vault={vault} symbol={symbol} refresh={refresh} /><Money page={page} vault={vault} refresh={refresh} /></>
            : (
              <section className="card stack" aria-labelledby="none-h">
                <h2 id="none-h" className={css.h}>This coin makes no bonds</h2>
                <p className="soft">It was launched on Pons without Everbond, so it has no vault and none of its fees make new tokens. You can still follow its price and trade it here. If you get its creator fees, you can <Link className="link" href={`/connect?coin=${page.address}`}>give it a vault</Link>.</p>
                <div className="row"><Link className="btn small quiet" href="/explore">See coins that make bonds</Link></div>
              </section>
            )}
          {page.priceEth > 0 && <MakeCall coin={page.address} symbol={symbol} />}
        </div>
      </div>
      {vault && <Bonds page={page} vault={vault} styles={styles} symbol={symbol} />}
    </>
  );
}

const Fact = ({ name, top, below }: { name: string; top: ReactNode; below: ReactNode }) => <div><dt>{name}</dt><dd>{top}{below && <small>{below}</small>}</dd></div>;

const NoPool = ({ symbol }: { symbol: string }) => (
  <Empty title="Not trading yet">The Uniswap pool for {symbol} has no price, so there is nothing to buy from or sell to here.</Empty>
);

function Where({ address }: { address: Address }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(null), 2500); return () => clearTimeout(t); }, [copied]);
  return (
    <p className={css.where}>
      <code title={address}>{short(address)}</code>
      <button className={css.mini} onClick={() => navigator.clipboard.writeText(address).then(() => setCopied("yes"), () => setCopied("no"))}>
        <span aria-live="polite">{copied === "yes" ? "Copied" : copied === "no" ? "Copy failed" : "Copy address"}</span>
      </button>
      <a className="link" href={`${EXPLORER}/token/${address}`} target="_blank" rel="noreferrer nofollow">View on Blockscout</a>
    </p>
  );
}

const socialsAbi = parseAbi(["function socials() view returns (string twitter, string telegram, string discord, string website, string farcaster)"]);
const SOCIALS = ["X", "Telegram", "Discord", "Website", "Farcaster"];

/** Written by whoever launched the coin. Only http(s) becomes a link, and it always shows where it leads. */
function Links({ coin }: { coin: Address }) {
  const { client } = useWallet();
  const [list, setList] = useState<readonly string[] | "failed" | null>(null);
  useEffect(() => {
    let on = true;
    client.readContract({ address: coin, abi: socialsAbi, functionName: "socials" }).then((s) => { if (on) setList(s); }, () => { if (on) setList("failed"); });
    return () => { on = false; };
  }, [client, coin]);
  if (list === "failed") return <p className={`soft ${css.links}`}>The coin&rsquo;s links did not load.</p>;
  const rows = (list ?? []).flatMap((raw, i) => {
    const text = raw.trim();
    if (!text) return [];
    let url: URL | null = null;
    try { url = new URL(text); } catch { /* shown as text */ }
    const web = url && /^https?:$/.test(url.protocol) ? url : null;
    return [web
      ? <a key={i} className="link" href={web.href} target="_blank" rel="noreferrer nofollow">{SOCIALS[i]} ({clip(web.host, 40)})</a>
      : <span key={i} className="soft">{SOCIALS[i]}: {clip(text, 60)}</span>];
  });
  return rows.length ? <p className={css.links}>{rows}</p> : null;
}

/* ----------------------------------------------------------------- schedule */

function rules(v: Vault, symbol: string): string[] {
  const s = v.settings, gap = span(s.gap), out: string[] = [];
  const quiet = s.quiet ? ` If ${span(s.quiet)} pass without one, a bond is made anyway.` : "";
  if (s.mode === 0) out.push(`One bond every ${gap}.`);
  if (s.mode === 1) out.push(`One bond for every ${amountText(BigInt(s.feeStep))} ETH of creator fees that reach the vault, at least ${gap} apart.${quiet}`);
  if (s.mode === 2) out.push(`One bond each time ${symbol} rises ${pct((1.0001 ** s.tickStep - 1) * 100)} above the best price the vault has on record, at least ${gap} apart.${quiet}`);
  if (s.mode === 3) out.push(`The first wait was ${gap}. Each bond cuts it in half until it reaches ${span(s.endGap)}. Right now the wait is ${span(v.gap)}.`);
  if (s.mode === 4) out.push(`The first wait was ${gap}. Each bond doubles it until it reaches ${span(s.endGap)}. Right now the wait is ${span(v.gap)}.`);
  out.push(`Each bond may use up to ${amountText(BigInt(s.spend))} ETH of the budget. Up to half buys ${symbol}, swaps it into the new bond and burns the bonds it gets. Up to half can go to the caller's gas. What is not used stays in the budget.`);
  out.push(`One transaction can spend at most a quarter of a percent of the ETH depth of the ${symbol} pool on buys, and that allowance takes ten minutes to refill. That makes trading around a single buy cost more than it takes.`);
  if (BigInt(s.reserve) > 0n) out.push(`${amountText(BigInt(s.reserve))} ETH always stays in the budget.`);
  if (s.dailyCap) out.push(`No more than ${s.dailyCap} a day.`);
  if (s.maxBonds) out.push(`It stops after ${s.maxBonds.toLocaleString("en-US")} bonds.`);
  out.push("The creator can change this schedule, but not the share of fees that goes to bonds.");
  return out;
}

function Schedule({ page, vault, symbol, refresh }: { page: Page; vault: Vault; symbol: string; refresh: () => void }) {
  const { address, open, send } = useWallet();
  const now = useNow();
  const live = useLive(page, vault);
  const [busy, setBusy] = useState(false);
  const next = now ? outlook(vault, live, now) : null;
  const make = async () => {
    if (!address) return open();
    setBusy(true);
    // More bonds can come due before this lands, and each one needs its own gas.
    const n = BigInt(Math.max(1, next?.ready ?? 1)), most = n + 2n > 10n ? 10n : n + 2n;
    const room = (estimate: bigint) => (estimate * most * 13n) / (n * 10n);
    if (await send({ to: vault.address, data: encodeFunctionData({ abi: vaultAbi, functionName: "bond", args: [10n] }) }, "Make a bond", room)) refresh();
    setBusy(false);
  };
  return (
    <section className="card stack" aria-labelledby="when-h">
      <h2 id="when-h" className={css.h}>When the next bond comes</h2>
      <div className={css.next}>
        <div>
          <p className={`figure num ${css.count}`}>{next?.title ?? "–"}</p>
          <p className="soft">{next?.text}</p>
        </div>
        <button className="btn glow" disabled={!next?.ready || busy} onClick={make}>Make a bond</button>
      </div>
      <p className={`soft ${css.small}`}>
        You pay the gas and the budget pays it back in the same transaction, plus a small tip, as long as that is no more than what the bonds spend on the coin.
        {next && next.ready > 1 ? ` One press makes all ${next.ready}.` : ""}
      </p>
      <ul className={css.rules}>{rules(vault, symbol).map((r) => <li key={r}>{r}</li>)}</ul>
    </section>
  );
}

/* -------------------------------------------------------------------- vault */

function Money({ page, vault, refresh }: { page: Page; vault: Vault; refresh: () => void }) {
  const { address, open, send } = useWallet();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const amount = parseAmount(text), bad = text.trim() !== "" && amount === null;
  const wei = (s: string) => `${amountText(BigInt(s))} ETH`;
  const add = async () => {
    if (!address) return open();
    if (amount === null) return;
    setBusy(true);
    if (await send({ to: vault.address, value: amount }, "Add ETH")) { setText(""); refresh(); }
    setBusy(false);
  };
  return (
    <section className="card stack" aria-labelledby="vault-h">
      <div className="row between">
        <h2 id="vault-h" className={css.h}>Vault</h2>
        <a className="link" href={`${EXPLORER}/address/${vault.address}`} target="_blank" rel="noreferrer nofollow">{short(vault.address)}</a>
      </div>
      <dl className="dl">
        <div><dt>Budget from fees</dt><dd>{wei(vault.feeBudget)}</dd></div>
        <div><dt>Budget from top-ups</dt><dd>{wei(vault.topUpBudget)}</dd></div>
        <div><dt>Owed to the creator</dt><dd>{wei(vault.creatorOwed)}</dd></div>
        <div><dt>All creator fees received</dt><dd>{wei(vault.totalFees)}</dd></div>
        <div><dt>Waiting in the Pons escrow</dt><dd>{wei(vault.inEscrow)}</dd></div>
        <div><dt>Not yet moved by Pons</dt><dd>{page.pendingInHook === null ? "Did not load" : wei(page.pendingInHook)}</dd></div>
      </dl>
      <p className={`soft ${css.small}`}>
        {num(vault.shareBps / 100)}% of creator fees become budget. That share can never change. ETH in the escrow comes in with the next bond. Trading fees sit in the Pons hook first; Pons sweeps them on its own schedule and keeps its part, so less than the last figure will arrive.
      </p>
      <form className={css.add} onSubmit={(e) => { e.preventDefault(); add(); }}>
        <label className="field" data-bad={bad}>
          <span>Add ETH to the budget</span>
          <span className={css.unit}><input inputMode="decimal" autoComplete="off" placeholder="0.01" value={text} disabled={busy} onChange={(e) => setText(e.target.value)} aria-invalid={bad} /><b>ETH</b></span>
          <small>{bad ? "Type a plain number, like 0.05" : "Anyone can add. You cannot take it back, but the creator can withdraw what has not been spent."}</small>
        </label>
        <button className="btn quiet" disabled={busy || (!!address && amount === null)}>Add ETH</button>
      </form>
    </section>
  );
}

function Bonds({ page, vault, styles, symbol }: { page: Page; vault: Vault; styles: Style[] | null; symbol: string }) {
  const [shown, setShown] = useState(24);
  const { bonds } = page;
  return (
    <section className={css.bonds} aria-labelledby="bonds-h">
      <h2 id="bonds-h">Bonds of {symbol}</h2>
      {!vault.bondCount
        ? <Empty title="No bonds yet">The first one appears when the schedule allows it and the budget can pay for it.</Empty>
        : (
          <>
            <p className="soft">Newest first. Each is its own token, priced in {symbol}, with its full supply locked in a pool. The figure is its market cap.
              {vault.bondCount > bonds.length ? ` This page lists the newest ${bonds.length} of ${vault.bondCount.toLocaleString("en-US")}.` : ""}</p>
            <div className="grid">{bonds.slice(0, shown).map((b) => <BondTile key={b.address} bond={b} styles={styles} />)}</div>
            {bonds.length > shown && <div><button className="btn small quiet" onClick={() => setShown(shown + 48)}>Show more bonds</button></div>}
          </>
        )}
    </section>
  );
}

/* -------------------------------------------------------------------- calls */

function MakeCall({ coin, symbol }: { coin: Address; symbol: string }) {
  const { address, client, open, send } = useWallet();
  const [reason, setReason] = useState(0);
  const [busy, setBusy] = useState(false);
  const [called, setCalled] = useState<boolean | "failed" | null>(null);
  const check = useCallback(async () => {
    // With no wallet this still answers, which shows that the contract is there.
    try { return await client.readContract({ address: BOARD, abi: boardAbi, functionName: "called", args: [address ?? ZERO, coin] }); } catch { return "failed" as const; }
  }, [client, address, coin]);
  useEffect(() => { let on = true; setCalled(null); check().then((c) => { if (on) setCalled(c); }); return () => { on = false; }; }, [check]);
  const call = async () => {
    if (!address) return open();
    setBusy(true);
    if (await send({ to: BOARD, data: encodeFunctionData({ abi: boardAbi, functionName: "call", args: [coin, reason] }) }, "Make a call")) setCalled(true);
    setBusy(false);
  };
  const done = called === true;
  return (
    <section className="card stack" aria-labelledby="call-h">
      <h2 id="call-h" className={css.h}>Make a call on {symbol}</h2>
      <p className="soft">A call puts on record that your wallet picked this coin at its price right now. It is public, costs only gas, and cannot be changed or repeated. Read others on the <Link className="link" href="/calls">Calls page</Link>.</p>
      <fieldset className={css.reasons} disabled={done || busy}>
        <legend>Your reason</legend>
        {REASONS.map((r, i) => <label key={r}><input type="radio" name="reason" checked={reason === i} onChange={() => setReason(i)} />{r}</label>)}
      </fieldset>
      <div className="row">
        <button className="btn quiet" disabled={busy || called !== false} onClick={call}>Make a call</button>
        <span className="soft" role="status">
          {done ? "This wallet has already called this coin." : called === null ? "Checking your earlier calls" : called === "failed" ? "The calls contract did not answer." : ""}
        </span>
        {called === "failed" && <button className="btn small quiet" onClick={() => { setCalled(null); check().then(setCalled); }}>Try again</button>}
      </div>
    </section>
  );
}

/* --------------------------------------------------------------------- bond */

/** The page data lists the newest bonds. An older one is read from the chain directly. */
function useBond(page: Page, address: Address) {
  const { client } = useWallet();
  const listed = page.bonds.find((b) => same(b.address, address)) ?? null;
  const [read, setRead] = useState<Bond | "failed" | null>(null);
  const [again, setAgain] = useState(0);
  const vault = page.vault?.address, inList = !!listed, coin = page.address, coinPrice = page.priceEth;
  useEffect(() => {
    if (inList || !vault) return;
    let on = true;
    (async () => {
      try {
        const b = { address, abi: bondAbi } as const;
        const [name, symbol, seed, styleId, at, fee] = await client.multicall({
          allowFailure: false,
          contracts: [{ ...b, functionName: "name" }, { ...b, functionName: "symbol" }, { ...b, functionName: "seed" }, { ...b, functionName: "styleId" }, { ...b, functionName: "createdAt" }, { address: vault, abi: vaultAbi, functionName: "feeOf", args: [address] }],
        });
        const key = bondKey(address, coin, fee);
        const [sqrt] = await client.readContract({ address: STATE_VIEW, abi: stateViewAbi, functionName: "getSlot0", args: [poolId(key)] });
        const priceInCoin = priceOf(address, key, sqrt);
        if (on) setRead({ address, coin, name, symbol, seed, styleId, fee, index: -1, at: Number(at), priceInCoin, mcapEth: priceInCoin * coinPrice * SUPPLY });
      } catch { if (on) setRead((r) => (r && r !== "failed" ? r : "failed")); }
    })();
    return () => { on = false; };
  }, [client, inList, vault, address, coin, coinPrice, again]);
  return { bond: listed ?? read, retry: () => { setRead(null); setAgain((n) => n + 1); } };
}

const positionAbi = parseAbi([
  "function getPositionInfo(bytes32 poolId, address owner, int24 tickLower, int24 tickUpper, bytes32 salt) view returns (uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128)",
  "function getFeeGrowthInside(bytes32 poolId, int24 tickLower, int24 tickUpper) view returns (uint256 feeGrowthInside0X128, uint256 feeGrowthInside1X128)",
]);
type Owed = { coin: bigint; bond: bigint };

/** Fees the vault's locked position has earned and not yet sent on. */
function useOwed(bond: Bond, vault: Address) {
  const { client } = useWallet();
  const [owed, setOwed] = useState<Owed | "failed" | null>(null);
  const { address, coin, fee } = bond;
  const load = useCallback(async () => {
    try {
      const key = bondKey(address, coin, fee), first = same(key.currency0, address), id = poolId(key);
      const [lower, upper] = first ? [-23_000, 887_200] : [-887_200, 23_000]; // the range EverbondVault opens every bond with
      const [[liquidity, last0, last1], [now0, now1]] = await Promise.all([
        client.readContract({ address: STATE_VIEW, abi: positionAbi, functionName: "getPositionInfo", args: [id, vault, lower, upper, `0x${"0".repeat(64)}`] }),
        client.readContract({ address: STATE_VIEW, abi: positionAbi, functionName: "getFeeGrowthInside", args: [id, lower, upper] }),
      ]);
      const earned = (now: bigint, last: bigint) => (BigInt.asUintN(256, now - last) * liquidity) >> 128n;
      const zero = earned(now0, last0), one = earned(now1, last1);
      setOwed(first ? { bond: zero, coin: one } : { coin: zero, bond: one });
    } catch { setOwed("failed"); }
  }, [client, address, coin, fee, vault]);
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load(); }, 20_000); return () => clearInterval(t); }, [load]);
  return { owed, load };
}

function BondView({ page, address, styles, refresh }: { page: Page; address: Address; styles: Style[] | null; refresh: () => void }) {
  const { bond, retry } = useBond(page, address);
  if (bond === "failed") return <Oops text="The chain did not return this bond." retry={retry} />;
  if (!bond || !page.vault) return <div className="wait" role="status" aria-label="Loading the bond" />;
  const { ethUsd } = page;
  const main = clip(page.symbol) || "coin", priceEth = bond.priceInCoin * page.priceEth;
  return (
    <>
      <header className={css.head}>
        <div className={css.art}><Art seed={bond.seed} styleId={bond.styleId} styles={styles} size={220} label={`Picture of ${bond.name}`} /></div>
        <div className={css.title}>
          <h1>{bond.name || short(address)}</h1>
          <p className={css.ticker}>{bond.symbol}</p>
          <p className={css.parent}>
            {bond.index >= 0 ? `Bond ${(bond.index + 1).toLocaleString("en-US")} of` : "A bond of"}{" "}
            <Link className={css.main} href={`/coin/${page.address}`}><Face logo={page.logo} coin={page.address} symbol={page.symbol} size={26} round={8} /><span className="link">{page.name || short(page.address)}</span></Link>
          </p>
          <Where address={address} />
        </div>
      </header>

      <dl className={`facts ${css.facts}`}>
        <Fact name={`Price in ${main}`} top={num(bond.priceInCoin, 4)} below={`${main} for one ${clip(bond.symbol) || "bond"}`} />
        <Fact name="Price in ETH" top={num(priceEth)} below={usd(priceEth * ethUsd)} />
        <Fact name="Market cap" top={usd(bond.mcapEth * ethUsd)} below={ethText(bond.mcapEth)} />
      </dl>

      <div className={`${css.layout} ${css.solo}`}>
        <aside className={css.side}><div className="sticky">{page.priceEth && bond.priceInCoin ? <Trade coin={page} bond={bond} onDone={refresh} /> : <NoPool symbol={clip(bond.symbol) || "this bond"} />}</div></aside>
        <div className={css.rest}>
          <Fees bond={bond} vault={page.vault} main={main} />
          <section className="card stack" aria-labelledby="how-h">
            <h2 id="how-h" className={css.h}>What this bond is</h2>
            <ul className={css.rules}>
              <li>A token with a fixed supply of 1 billion. No one can mint more.</li>
              <li>The whole supply went into one Uniswap pool when it was made, and the vault cannot take that liquidity out.</li>
              <li>The pool trades it against {main}, so its price in ETH moves with {main} as well as with its own trades.</li>
              <li>{page.name || main} made it with its own trading fees or with ETH someone added. Everbond promises nothing about its price.</li>
            </ul>
            <div className="row"><Link className="btn small quiet" href={`/coin/${page.address}`}>See {main}</Link></div>
          </section>
        </div>
      </div>
    </>
  );
}

function Fees({ bond, vault, main }: { bond: Bond; vault: Vault; main: string }) {
  const { address, open, send } = useWallet();
  const { owed, load } = useOwed(bond, vault.address);
  const [busy, setBusy] = useState(false);
  const known = owed !== null && owed !== "failed" ? owed : null;
  const nothing = !!known && known.coin === 0n && known.bond === 0n;
  const collect = async () => {
    if (!address) return open();
    setBusy(true);
    if (await send({ to: vault.address, data: encodeFunctionData({ abi: vaultAbi, functionName: "collect", args: [[bond.address]] }) }, "Send fees to the creator")) load();
    setBusy(false);
  };
  return (
    <section className="card stack" aria-labelledby="fees-h">
      <h2 id="fees-h" className={css.h}>Trading fees of this bond</h2>
      <p className="soft">Every trade in this pool pays {num(bond.fee / 10_000)}%. The fees belong to the creator, {short(vault.creator)}. Anyone can send them on, and whoever does pays the gas.</p>
      <dl className="dl">
        <div><dt>Waiting in {main}</dt><dd>{known ? amountText(known.coin) : owed === "failed" ? "Did not load" : "–"}</dd></div>
        <div><dt>Waiting in {clip(bond.symbol) || "bond"}</dt><dd>{known ? amountText(known.bond) : owed === "failed" ? "Did not load" : "–"}</dd></div>
      </dl>
      <div className="row">
        <button className="btn quiet" disabled={busy || nothing || owed === null} onClick={collect}>Send fees to the creator</button>
        {nothing && <span className="soft">There is nothing to send yet.</span>}
      </div>
    </section>
  );
}
