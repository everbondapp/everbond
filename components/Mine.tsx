"use client";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { encodeFunctionData, formatEther, formatUnits, getAddress, isAddress, keccak256, parseAbi, parseEther, zeroHash, type Address, type PublicClient } from "viem";
import { vaultAbi } from "@/lib/abi";
import { PONS_ESCROW } from "@/lib/addresses";
import { escrowAbi, EXPLORER, STATE_VIEW, ZERO } from "@/lib/chain";
import { atMost, dotted, eth, num, short, span } from "@/lib/format";
import { bondKey, poolId } from "@/lib/pool";
import type { Coin, CoinPage, Home, Settings, Style, Vault } from "@/lib/types";
import { outlook, useLive } from "./outlook";
import { StylePick } from "./Styles";
import { Empty, Face, NotOpen, Oops, useApi, useNow } from "./ui";
import { useWallet, type Tx } from "./wallet";
import css from "./People.module.css";

type Run = (tx: Tx, label: string) => Promise<boolean>;
/** Settings the way the contract takes them. */
type ChainSettings = Omit<Settings, "feeStep" | "spend" | "reserve"> & { feeStep: bigint; spend: bigint; reserve: bigint };
type Change = (part: Partial<ChainSettings>, label: string) => Promise<void>;
/** Null leaves that list as it is. */
type Rename = (first: string[] | null, second: string[] | null) => Promise<void>;
type Owned = CoinPage & { vault: Vault };
type Fee = { bond: Address; coin: bigint; own: bigint; worth: number };
type Live = { vault: Vault; words: [string[], string[]]; fees: Fee[] };

// ---------------------------------------------------------------- reading

const positionAbi = parseAbi([
  "function getPositionInfo(bytes32 poolId, address owner, int24 tickLower, int24 tickUpper, bytes32 salt) view returns (uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128)",
  "function getFeeGrowthInside(bytes32 poolId, int24 tickLower, int24 tickUpper) view returns (uint256 feeGrowthInside0X128, uint256 feeGrowthInside1X128)",
]);
/** The range EverbondVault._range gives every bond. */
const OPEN_TICK = 23_000, EDGE_TICK = 887_200;

/** The vault as it is right now, straight from the chain, with the fees each bond's position is owed. */
async function readLive(client: PublicClient, page: Owned): Promise<Live> {
  const v = { address: page.vault.address, abi: vaultAbi } as const;
  const pools = page.bonds.map((b) => {
    const key = bondKey(b.address, page.address, b.fee), first = key.currency0 === b.address;
    const range = first ? [-OPEN_TICK, EDGE_TICK] as const : [-EDGE_TICK, OPEN_TICK] as const;
    return { b, first, id: poolId(key), range };
  });
  const [[creator, settings, feeBudget, topUpBudget, creatorOwed, totalFees, lastBondAt, lastBuyAt, gap, due, bondCount, words, inEscrow], growth] = await Promise.all([
    client.multicall({ allowFailure: false, batchSize: 0, contracts: [
      { ...v, functionName: "creator" }, { ...v, functionName: "settings" }, { ...v, functionName: "feeBudget" }, { ...v, functionName: "topUpBudget" },
      { ...v, functionName: "creatorOwed" }, { ...v, functionName: "totalFees" }, { ...v, functionName: "lastBondAt" }, { ...v, functionName: "lastBuyAt" }, { ...v, functionName: "currentGap" },
      { ...v, functionName: "due" }, { ...v, functionName: "bondCount" }, { ...v, functionName: "words" },
      { address: PONS_ESCROW, abi: escrowAbi, functionName: "balanceOf", args: [v.address] },
    ] }),
    pools.length ? client.multicall({ allowFailure: false, batchSize: 24_000, contracts: pools.flatMap(({ id, range }) => [
      { address: STATE_VIEW, abi: positionAbi, functionName: "getPositionInfo", args: [id, v.address, ...range, zeroHash] },
      { address: STATE_VIEW, abi: positionAbi, functionName: "getFeeGrowthInside", args: [id, ...range] },
    ] as const) }) as Promise<unknown> as Promise<bigint[][]> : [],
  ]);
  const fees = pools.map(({ b, first }, i) => {
    const [liquidity, last0, last1] = growth[i * 2], [now0, now1] = growth[i * 2 + 1];
    const owed = (now: bigint, last: bigint) => (BigInt.asUintN(256, now - last) * liquidity) >> 128n;
    const a = owed(now0, last0), c = owed(now1, last1);
    const coin = first ? c : a, own = first ? a : c;
    return { bond: b.address, coin, own, worth: eth(coin) + eth(own) * b.priceInCoin };
  });
  return {
    vault: {
      ...page.vault, creator, settings: { ...settings, feeStep: `${settings.feeStep}`, spend: `${settings.spend}`, reserve: `${settings.reserve}` },
      feeBudget: `${feeBudget}`, topUpBudget: `${topUpBudget}`, creatorOwed: `${creatorOwed}`, totalFees: `${totalFees}`,
      lastBondAt: Number(lastBondAt), lastBuyAt: Number(lastBuyAt), gap: Number(gap), due: Number(due), bondCount: Number(bondCount), inEscrow: `${inEscrow}`,
    },
    words: [[...words[0]], [...words[1]]],
    fees: fees.filter((f) => f.coin || f.own).sort((a, b) => b.worth - a.worth),
  };
}

/** What payCreator would send now: it pulls anything waiting in the Pons escrow first and splits it. */
const readyFor = (v: Vault) => {
  const waiting = BigInt(v.inEscrow);
  return BigInt(v.creatorOwed) + waiting - arriving(v);
};
/** The budget's part of what waits in the Pons escrow. The next bond brings it in before it spends anything. */
const arriving = (v: Vault) => BigInt(v.inEscrow) * BigInt(v.shareBps) / 10_000n;
const budgetOf = (v: Vault) => BigInt(v.feeBudget) + BigInt(v.topUpBudget) + arriving(v);

// ---------------------------------------------------------------- page

export function Mine() {
  const { address, open } = useWallet();
  const home = useApi<Home>("/api/home", 10);
  const body = () => {
    if (home.data && !home.data.open) return <NotOpen />;
    if (!address) return <Empty title="Connect the wallet that runs your coins" action={<button className="btn small" onClick={open}>Connect wallet</button>}>Your coins, fees and settings show up here.</Empty>;
    if (!home.data) return home.error ? <Oops text={home.error} retry={home.reload} /> : <div className="wait" />;
    return <Coins key={address} me={address} home={home.data} />;
  };
  return (
    <div className="wrap page">
      <div className="page-head">
        <h1>My coins</h1>
        <p>Collect what you have earned and decide how each coin keeps making bonds.</p>
      </div>
      {body()}
    </div>
  );
}

/** One wallet's coins. The one on screen stays there until another is picked, whatever joins or leaves the list. */
function Coins({ me, home }: { me: Address; home: Home }) {
  const [picked, setPicked] = useState<Address | null>(null);
  const mine = home.coins.filter((c) => c.vault?.creator === me), newest = mine[0]?.address;
  useEffect(() => { if (newest) setPicked((p) => p ?? newest); }, [newest]);
  const at = picked ?? newest;
  const full = home.coins.length >= 200; // the home list stops at the newest 200 coins, so older ones are opened by address
  return (
    <>
      {!at && (full
        ? <Empty title="No newer coins for this wallet">{short(me)} does not run any of the newest {home.coins.length} coins. Open an older coin by its address below.</Empty>
        : <Empty title="No coins for this wallet" action={<Link className="btn small glow" href="/launch">Launch coin</Link>}>{short(me)} does not run any coin on Everbond right now. A coin that was just launched or handed over can take a minute to show here.</Empty>)}
      {mine.some((c) => c.address !== at) && (
        <div className={`pick ${css.pick}`} role="group" aria-label="Choose a coin">
          {mine.map((c) => <CoinPick key={c.address} coin={c} on={c.address === at} onPick={() => setPicked(c.address)} />)}
        </div>
      )}
      {full && <OtherCoin onPick={setPicked} />}
      {at && <Panel key={at} address={at} me={me} />}
    </>
  );
}

const CoinPick = ({ coin, on, onPick }: { coin: Coin; on: boolean; onPick: () => void }) => (
  <button aria-pressed={on} onClick={onPick}>
    <Face logo={coin.logo} coin={coin.address} symbol={coin.symbol} size={42} />
    <span><b><bdi>{coin.name || short(coin.address)}</bdi></b><small><bdi>{coin.symbol}</bdi> · {coin.vault!.settings.paused ? "Paused" : coin.vault!.bondCount === 1 ? "1 bond" : `${coin.vault!.bondCount} bonds`}</small><small>{short(coin.address)}</small></span>
  </button>
);

function OtherCoin({ onPick }: { onPick: (a: Address) => void }) {
  const [text, setText] = useState("");
  const at = text.trim().toLowerCase(), ok = isAddress(at), bad = !!at && !ok;
  return (
    <form className={css.amount} style={{ marginTop: 20 }} onSubmit={(e) => { e.preventDefault(); if (ok) onPick(getAddress(at)); }}>
      <label className="field" data-bad={bad}><span>Coin not listed?</span><input value={text} onChange={(e) => setText(e.target.value)} placeholder="0x" aria-invalid={bad} autoComplete="off" spellCheck={false} /><small>{bad ? "Paste the coin's address. It starts with 0x and has 40 more characters." : "Older coins open by address."}</small></label>
      <div className={css.buttons}><button className="btn quiet" disabled={!ok}>Open coin</button></div>
    </form>
  );
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TABS = ["Money", "Settings", "Words", "Role"] as const;

function Panel({ address, me }: { address: Address; me: Address }) {
  const api = useApi<CoinPage>(`/api/coin/${address}`, 30);
  const page = api.data;
  if (!page) return <div className={css.panel}>{api.error === "Not found" ? <Empty title="No coin at this address">Check that you copied the coin&rsquo;s own address and not a wallet&rsquo;s. A coin launched in the last few minutes can take a moment to show.</Empty> : api.error ? <Oops text={api.error} retry={api.reload} /> : <div className="wait" />}</div>;
  if (!page.vault) return <div className={css.panel}><Empty title="Not an Everbond coin">This coin was not launched through Everbond, so it has no vault to manage.</Empty></div>;
  return <Manage page={page as Owned} me={me} />;
}

function Manage({ page, me }: { page: Owned; me: Address }) {
  const { client, send, sending, say } = useWallet();
  const [live, setLive] = useState<Live | null>(null);
  const [failed, setFailed] = useState(false);
  const [working, setWorking] = useState(false);
  const [tab, setTab] = useState<(typeof TABS)[number]>("Money");
  const latest = useRef(page);
  const again = useRef<ReturnType<typeof setTimeout>>(undefined);
  const seen = useRef("");
  const title = useRef<HTMLHeadingElement>(null);
  const from = useRef<Element | null>(null); // where the keyboard was when a transaction began
  useEffect(() => { latest.current = page; });
  const busy = working || sending; // `sending` also covers a transaction started from another coin or page

  // Buttons and fields are off while it runs, which drops the keyboard's place. Put it back afterwards.
  useEffect(() => {
    const was = from.current;
    if (busy || !was) return;
    from.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const back = was.isConnected && !was.matches(":disabled") && was.checkVisibility() ? was : title.current;
    (back as HTMLElement | null)?.focus({ preventScroll: true });
  }, [busy]);

  const load = useCallback(async () => {
    try {
      const now = await readLive(client, latest.current);
      seen.current = JSON.stringify(now, (_, x) => (typeof x === "bigint" ? `${x}` : x));
      setLive(now); setFailed(false);
      return true;
    } catch { setFailed(true); return false; }
  }, [client]);
  // Read again as soon as any transaction ends, however it ended: numbers that are out of date are often why one fails.
  useEffect(() => { if (!sending) load(); }, [load, sending, page.bonds.length]);
  useEffect(() => {
    const look = () => { if (!document.hidden) load(); };
    const t = setInterval(look, 30_000);
    document.addEventListener("visibilitychange", look);
    return () => { clearInterval(t); clearTimeout(again.current); document.removeEventListener("visibilitychange", look); };
  }, [load]);

  const vault = live?.vault ?? page.vault;
  const words = live?.words ?? page.words;
  const now = useNow(), schedule = useLive(page, vault);
  const run: Run = async (tx, label) => {
    from.current ??= document.activeElement;
    setWorking(true);
    try {
      const before = seen.current, ok = !!(await send(tx, label));
      if (!ok) return false;
      // A confirmed change always shows in these numbers. If it does not yet, the node that answered is a moment behind,
      // and the buttons stay off until it catches up, so nobody pays gas for the same thing twice.
      const fresh = async () => { for (let i = 0; i < 6 && (await load()) && seen.current === before; i++) await wait(700); };
      await Promise.race([fresh(), wait(5000)]);
      clearTimeout(again.current);
      again.current = setTimeout(load, 4000);
      return true;
    } finally { setWorking(false); }
  };
  /**
   * The contract replaces everything at once. So start from what is on-chain now and put only the wanted change on top,
   * and a change made in another tab is never undone.
   */
  const onTop = async <T,>(label: string, read: () => Promise<T>, tx: (now: T) => Tx) => {
    from.current = document.activeElement;
    setWorking(true);
    const now = await read().catch(() => null);
    if (now === null) { setWorking(false); say({ kind: "bad", text: `${label}: The chain did not answer, so nothing was sent` }); return; }
    await run(tx(now), label);
  };
  const v = { address: vault.address, abi: vaultAbi } as const;
  const change: Change = (part, label) => onTop(label, () => client.readContract({ ...v, functionName: "settings" }),
    (now) => ({ to: v.address, data: encodeFunctionData({ abi: vaultAbi, functionName: "setSettings", args: [{ ...now, ...part }] }) }));
  const rename: Rename = (first, second) => onTop("Save words", () => client.readContract({ ...v, functionName: "words" }),
    (now) => ({ to: v.address, data: encodeFunctionData({ abi: vaultAbi, functionName: "setWords", args: [first ?? now[0], second ?? now[1]] }) }));

  return (
    <section className={css.panel} aria-label={page.name}>
      <div className="row between">
        <div className="row" style={{ minWidth: 0, flexWrap: "nowrap" }}>
          <Face logo={page.logo} coin={page.address} symbol={page.symbol} size={56} />
          <div style={{ minWidth: 0 }}><h2 ref={title} tabIndex={-1}><bdi>{page.name || short(page.address)}</bdi></h2><p className="soft"><bdi>{page.symbol}</bdi> · {short(page.address)} · <Link className="link" style={{ whiteSpace: "nowrap" }} href={`/coin/${page.address}`}>Open coin page</Link></p></div>
        </div>
        {vault.creator === me && <button className={`btn ${vault.settings.paused ? "glow" : "quiet"}`} disabled={busy} onClick={() => change({ paused: !vault.settings.paused }, vault.settings.paused ? "Resume bonds" : "Pause bonds")}>{vault.settings.paused ? "Resume bonds" : "Pause bonds"}</button>}
      </div>
      {vault.creator !== me ? (
        <Empty title="Another wallet runs this coin"><span className={css.wrapAny}>The creator is {vault.creator}. Connect that wallet to manage it.</span></Empty>
      ) : (
        <>
          <div className={`tabs ${css.tabs}`} role="group" aria-label="Manage this coin">
            {TABS.map((t) => <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}
          </div>
          <div className="split">
            <div>
              {/* All four stay in place, so nothing typed is lost by looking at another one. */}
              <div hidden={tab !== "Money"}><Money page={page} vault={vault} fees={live?.fees ?? null} failed={failed} reload={load} busy={busy} run={run} /></div>
              <div hidden={tab !== "Settings"}><SettingsForm coin={page.address} vault={vault} busy={busy} change={change} after={(settings) => (now ? outlook({ ...vault, settings, gap: settings.gap, due: 0 }, schedule, now).ready : 0)} /></div>
              <div hidden={tab !== "Words"}>{words ? <WordsForm words={words} busy={busy} rename={rename} /> : <div className="wait" />}</div>
              <div hidden={tab !== "Role"}><RoleForm page={page} vault={vault} busy={busy} run={run} /></div>
            </div>
            <Side vault={vault} ready={now ? outlook(vault, schedule, now).ready : vault.due} failed={failed} reload={load} />
          </div>
        </>
      )}
    </section>
  );
}

/** Where the vault stands. What is ready is worked out as on the coin page, so the two never disagree. */
function Side({ vault, ready, failed, reload }: { vault: Vault; ready: number; failed: boolean; reload: () => void }) {
  const coming = arriving(vault), { paused, mode } = vault.settings;
  return (
    <aside className="card stack sticky">
      <h3>{paused ? "Bonds are paused" : "Bonds are on"}</h3>
      <dl className="dl">
        <div><dt>Bonds made</dt><dd>{num(vault.bondCount)}</dd></div>
        <div><dt>Ready to make now</dt><dd>{ready}</dd></div>
        <div><dt>Budget from fees</dt><dd>{atMost(vault.feeBudget)}</dd></div>
        <div><dt>Budget from top-ups</dt><dd>{atMost(vault.topUpBudget)}</dd></div>
        {coming > 0n && <div><dt>Joins with the next bond</dt><dd>{atMost(coming)}</dd></div>}
        <div><dt>Total budget</dt><dd>{atMost(budgetOf(vault))}</dd></div>
        <div><dt>Share of fees for bonds</dt><dd>{vault.shareBps / 100}%</dd></div>
      </dl>
      <p className="soft">
        {paused ? `Nothing is made until you resume.${mode === 0 ? " Time keeps counting, so up to 10 bonds can be ready the moment you do." : mode === 1 ? " Fees keep counting, so up to 10 bonds can be ready the moment you do." : ""}`
          : ready ? "Anyone can make these from the coin page. The budget pays back their gas."
          : "Nothing is ready right now. The settings, the budget and any limits decide when the next one is."}
        {mode === 2 && ` ${paused ? "Resuming" : "Pausing or resuming"} starts Highs again from the price at that moment${paused ? "" : ", so a rise counted until then is lost"}.`}
      </p>
      <a className="link" href={`${EXPLORER}/address/${vault.address}`} target="_blank" rel="noreferrer">See the vault on Blockscout</a>
      {failed && <p className="bad">The latest numbers did not load, so these may be a minute old. <button className="link" onClick={reload}>Try again</button></p>}
    </aside>
  );
}

// ---------------------------------------------------------------- money

/** Plain decimals only, so nothing is rounded or misread on the way to the chain. */
const parse = (text: string, decimals: number): bigint | null => {
  const t = dotted(text);
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t) || (t.split(".")[1]?.length ?? 0) > decimals) return null;
  const [whole, part = ""] = t.split(".");
  return BigInt((whole || "0") + part.padEnd(decimals, "0"));
};
const wei = (text: string) => parse(text, 18);
const BATCH = 20;

function Money({ page, vault, fees, failed, reload, busy, run }: { page: Owned; vault: Vault; fees: Fee[] | null; failed: boolean; reload: () => void; busy: boolean; run: Run }) {
  const ready = readyFor(vault);
  const topUp = BigInt(vault.topUpBudget);
  const next = fees?.slice(0, BATCH) ?? [];
  const inCoin = fees?.reduce((n, f) => n + f.coin, 0n) ?? 0n;
  const inBonds = fees?.filter((f) => f.own).length ?? 0;
  const symbol = <bdi>{page.symbol || "coins"}</bdi>;
  const unread = vault.bondCount > page.bonds.length;
  return (
    <div className={`card ${css.apart}`}>
      <div className="stack">
        <h3>Your share of trading fees</h3>
        <p className={`${css.big} num`}>{atMost(ready)}</p>
        <p className="soft">
          {vault.shareBps === 10_000 ? "This coin was launched with every fee going to bonds, so there is no creator share."
            : `You keep ${(10_000 - vault.shareBps) / 100}% of what Pons pays in. The vault has received ${atMost(vault.totalFees)} so far.`}
          {page.pendingInHook && page.pendingInHook !== "0" && ` Pons is holding ${atMost(page.pendingInHook)} of new fees, before its own cut, until its next sweep.`}
        </p>
        <div className="row"><button className="btn glow" disabled={busy || !ready} onClick={() => run({ to: vault.address, data: encodeFunctionData({ abi: vaultAbi, functionName: "payCreator" }) }, "Pay my share")}>Pay my share</button></div>
      </div>

      <div className="stack">
        <h3>Fees from bond trading</h3>
        {!fees ? (failed ? <Oops text="The chain did not say what your bonds have earned." retry={reload} /> : <div className="wait" style={{ height: 90 }} />)
          : !fees.length ? <p className="soft">{!vault.bondCount ? "This coin has no bonds yet. Once it does, their trading fees collect here."
            : unread ? `The newest ${page.bonds.length} bonds have nothing to collect right now. This page does not read the ${vault.bondCount - page.bonds.length} older ones. Open an older bond's own page to collect from it.`
            : "Every bond has been collected. More builds up as people trade them."}</p>
          : <>
            <p className={`${css.big} num`}>{inCoin ? num(eth(inCoin)) : <>Bond tokens worth {num(fees.reduce((n, f) => n + f.worth, 0))}</>} {symbol}</p>
            <p className="soft">
              Waiting in {fees.length} {fees.length === 1 ? "bond" : "bonds"}{inCoin > 0n && inBonds > 0 && `, along with bond tokens in ${inBonds} of them`}. It all goes to your wallet, and the pools keep their liquidity.
              {fees.length > BATCH && ` Up to ${BATCH} bonds fit in one transaction, so this takes ${Math.ceil(fees.length / BATCH)}. The largest go first.`}
              {unread && ` This page reads the newest ${page.bonds.length} bonds of ${vault.bondCount}. Older ones can be collected on their own pages.`}
            </p>
            <div className="row"><button className="btn" disabled={busy} onClick={() => run({ to: vault.address, data: encodeFunctionData({ abi: vaultAbi, functionName: "collect", args: [next.map((f) => f.bond)] }) }, "Collect bond fees")}>Collect from {next.length} {next.length === 1 ? "bond" : "bonds"}</button></div>
          </>}
      </div>

      <div className="stack">
        <h3>Top up the bond budget</h3>
        <Amount label="Amount in ETH" action="Add budget" busy={busy} hint="You can take this back until bonds use it. Bonds spend the budget from fees first." send={(value) => run({ to: vault.address, value }, "Add budget")} />
      </div>

      <div className="stack">
        <h3>Withdraw top-ups</h3>
        <p className="soft">{atMost(topUp)} of the budget came from top-ups, including any starting budget, and you can withdraw it. The {atMost(vault.feeBudget)} that came from trading fees can only be spent on bonds. Nobody can withdraw it, including you.</p>
        {topUp > 0n && <Amount label="Amount in ETH" action="Withdraw" busy={busy} max={topUp} hint="Sent to your connected wallet." send={(value) => run({ to: vault.address, data: encodeFunctionData({ abi: vaultAbi, functionName: "withdrawTopUp", args: [value] }) }, "Withdraw")} />}
      </div>
    </div>
  );
}

function Amount({ label, action, hint, max, busy, send }: { label: string; action: string; hint: string; max?: bigint; busy: boolean; send: (value: bigint) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const value = wei(text);
  const problem = !text.trim() ? null : !value ? "Enter an amount like 0.05" : max !== undefined && value > max ? `The most you can take is ${formatEther(max)} ETH` : null;
  return (
    <form className={css.amount} onSubmit={async (e) => { e.preventDefault(); if (value && !problem && await send(value)) setText(""); }}>
      <label className="field" data-bad={!!problem}>
        <span>{label}</span>
        <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} placeholder="0.05" aria-invalid={!!problem} readOnly={busy} autoComplete="off" />
        <small>{problem ?? hint}</small>
      </label>
      <div className={css.buttons}>
        {max !== undefined && <button type="button" className="btn quiet" disabled={busy} onClick={() => setText(formatEther(max))}>All</button>}
        <button className="btn" disabled={busy || !value || !!problem}>{action}</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- settings

const MODE_INFO = [
  ["Steady", "A bond every time a set wait passes."],
  ["Volume", "A bond every time trading fees reach an amount."],
  ["Highs", "A bond every time the price sets a new high."],
  ["Snowball", "Starts slow. Each bond halves the wait."],
  ["Wind down", "Starts fast. Each bond doubles the wait."],
] as const;
const U16 = 65_535, U24 = 16_777_215, U32 = 4_294_967_295, U96 = 2n ** 96n - 1n;
const TOO_LONG = "Use 49710 days at most";
const MIN_SPEND = parseEther("0.0001"), MAX_SPEND = parseEther("0.05");

type Draft = {
  mode: number; gap: number; endGap: number; quiet: number; feeStep: string; rise: string; tickStep: number;
  spend: string; reserve: string; maxBonds: string; dailyCap: string; poolFee: string; styleId: number;
};
type Problems = Partial<Record<keyof Settings, string>>;

const rise = (ticks: number) => { const r = (1.0001 ** ticks - 1) * 100; return Number.isFinite(r) ? `${+r.toFixed(2)}` : ""; };
const plain = (text: string) => { const t = dotted(text); return /^(\d+\.?\d*|\.\d+)$/.test(t) ? +t : null; };
const ticksFor = (percent: string) => { const n = plain(percent); return n === null ? -1 : Math.round(Math.log(1 + n / 100) / Math.log(1.0001)); };
const whole = (text: string) => (/^\d{1,10}$/.test(text.trim()) ? +text : -1);
const between = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;

/** Turns the form into contract settings and applies the same rules as EverbondVault._setSettings, plus each number's size. */
function check(d: Draft, saved: Settings): { settings: Settings; problems: Problems } {
  const problems: Problems = {};
  const feeStep = wei(d.feeStep), spend = wei(d.spend), reserve = wei(d.reserve), poolFee = parse(d.poolFee, 4);
  const maxBonds = whole(d.maxBonds), dailyCap = whole(d.dailyCap);
  const volume = d.mode === 1, highs = d.mode === 2, ends = d.mode >= 3, waits = volume || highs;

  if (d.gap > U32) problems.gap = TOO_LONG;
  else if (!between(d.gap, U32) || d.gap === 0) problems.gap = "Use at least 1 second";
  if (spend === null || spend < MIN_SPEND || spend > MAX_SPEND) problems.spend = "Use 0.0001 to 0.05 ETH";
  if (poolFee === null || poolFee < 3_000n || poolFee > 10_000n) problems.poolFee = "Use 0.3 to 1 percent";
  if (volume && (!feeStep || feeStep > U96)) problems.feeStep = "Enter an amount above zero, like 0.01";
  if (highs && (!between(d.tickStep, U24) || d.tickStep < 200)) problems.tickStep = "Use at least 2.1 percent";
  if (ends && d.endGap > U32) problems.endGap = TOO_LONG;
  else if (ends && !between(d.endGap, U32)) problems.endGap = "Enter a length of time";
  else if (d.mode === 3 && (d.endGap === 0 || d.endGap > d.gap)) problems.endGap = "Use at least 1 second, and no more than the first wait";
  else if (d.mode === 4 && d.endGap < d.gap) problems.endGap = "Use at least as long as the first wait";
  if (highs && (!between(d.quiet, 2_592_000) || d.quiet === 0)) problems.quiet = "Use 1 second to 30 days";
  else if (waits && d.quiet > U32) problems.quiet = TOO_LONG;
  else if (waits && !between(d.quiet, U32)) problems.quiet = "Enter a length of time, or 0 for never";
  if (reserve === null || reserve > U96) problems.reserve = "Enter an amount, or 0";
  if (!between(maxBonds, U32)) problems.maxBonds = "Enter a whole number, or 0 for no limit";
  if (!between(dailyCap, U16)) problems.dailyCap = "Enter a whole number up to 65535, or 0 for no limit";

  // Settings that this mode ignores are not on screen, so they keep their saved value if they cannot be read.
  return {
    problems,
    settings: {
      mode: d.mode, paused: saved.paused, gap: d.gap, poolFee: Number(poolFee ?? 0n), styleId: d.styleId, maxBonds, dailyCap,
      endGap: between(d.endGap, U32) ? d.endGap : saved.endGap, quiet: between(d.quiet, U32) ? d.quiet : saved.quiet,
      tickStep: between(d.tickStep, U24) ? d.tickStep : saved.tickStep,
      feeStep: feeStep !== null && feeStep <= U96 ? `${feeStep}` : saved.feeStep, spend: `${spend ?? 0n}`, reserve: `${reserve ?? 0n}`,
    },
  };
}

const changed = (a: Settings, b: Settings) => (Object.keys(a) as (keyof Settings)[]).filter((k) => a[k] !== b[k]);
const draftOf = (s: Settings): Draft => ({
  mode: s.mode, gap: s.gap, endGap: s.endGap, quiet: s.quiet, feeStep: formatEther(BigInt(s.feeStep)), rise: rise(s.tickStep), tickStep: s.tickStep,
  spend: formatEther(BigInt(s.spend)), reserve: formatEther(BigInt(s.reserve)), maxBonds: `${s.maxBonds}`, dailyCap: `${s.dailyCap}`,
  poolFee: formatUnits(BigInt(s.poolFee), 4), styleId: s.styleId,
});

/** `after` says how many bonds would be ready the moment other settings are saved. */
function SettingsForm({ coin, vault, busy, change, after }: { coin: Address; vault: Vault; busy: boolean; change: Change; after: (s: Settings) => number }) {
  const s = vault.settings;
  const styles = useApi<Style[]>("/api/styles", 30);
  const [d, setD] = useState<Draft>(() => draftOf(s));
  const [base, setBase] = useState(s);
  const [moved, setMoved] = useState(false);
  const set = (part: Partial<Draft>) => setD((old) => ({ ...old, ...part }));
  // When the saved settings change, fields nobody touched follow them and typed ones stay.
  if (changed(s, base).some((k) => k !== "paused")) {
    const was = draftOf(base), is = draftOf(s);
    const next = Object.fromEntries((Object.keys(d) as (keyof Draft)[]).map((k) => [k, d[k] === was[k] ? is[k] : d[k]])) as Draft;
    setBase(s); setD(next); setMoved(changed(check(next, s).settings, s).length > 0);
  }
  const { settings, problems } = check(d, s);
  const bad = Object.keys(problems).length > 0;
  const edits = changed(settings, s), same = !edits.length;
  const budget = budgetOf(vault), reserve = BigInt(settings.reserve);
  const left = settings.maxBonds ? Math.max(0, settings.maxBonds - vault.bondCount) : Infinity;
  const covers = bad ? null : Math.min(left, budget > reserve ? Number((budget - reserve) / BigInt(settings.spend)) : 0);
  const timed = d.mode === 0 || d.mode >= 3;
  // Steady divides the time since the last bond by the wait, so a new wait changes what is ready at once.
  const soon = !bad && !s.paused && s.mode === 0 && d.mode === 0 && d.gap !== s.gap ? after(settings) : 0;
  const early = !timed && d.quiet > 0 && d.quiet < d.gap ? " The shortest time comes first, so this acts after that." : "";

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (bad || same) return;
    const full: ChainSettings = { ...settings, feeStep: BigInt(settings.feeStep), spend: BigInt(settings.spend), reserve: BigInt(settings.reserve) };
    change(Object.fromEntries(edits.map((k) => [k, full[k]])), "Save settings");
  };
  return (
    <form className="card" onSubmit={save}><fieldset className={css.form} disabled={busy}>
      <div className="field" role="group" aria-label="Schedule">
        <span>Schedule</span>
        <div className="pick">
          {MODE_INFO.map(([name, text], mode) => <button key={name} type="button" aria-pressed={d.mode === mode} onClick={() => set({ mode })}><b>{name}</b><small>{text}</small></button>)}
        </div>
        {s.mode >= 3 && d.mode === s.mode && <small>The wait is {span(vault.gap)} right now. A new first wait does not restart the {s.mode === 3 ? "halving" : "doubling"}.</small>}
        {d.mode !== s.mode && <small>Switching starts from zero. Bonds that are ready now and fees counted so far are dropped{d.mode >= 3 && ", and the first wait applies again"}. The budget stays.</small>}
      </div>

      {d.mode === 1 && (
        <Text label="Creator fees per bond, in ETH" value={d.feeStep} onChange={(feeStep) => set({ feeStep })} problem={problems.feeStep} hint="Counts everything Pons pays the vault, your share included." />
      )}
      {d.mode === 2 && (
        <Text label="Rise above the best price, in percent" value={d.rise} onChange={(r) => set({ rise: r, tickStep: ticksFor(r) })} problem={problems.tickStep} hint="Compared with the best price at launch or an earlier bond. Saving these settings starts again from today's price." />
      )}
      <div className="two">
        <Duration key={`gap${base.gap}`} label={d.mode === 0 ? "Time between bonds" : timed ? "First wait" : "Shortest time between bonds"} value={d.gap} onChange={(gap) => set({ gap })} problem={problems.gap} hint={d.mode !== 0 ? "" : soon ? `Time already passed counts, so about ${soon} ${soon === 1 ? "bond" : "bonds"} will be ready as soon as you save.` : "If a few waits go by, up to 10 bonds can be made at once."} />
        {d.mode >= 3
          ? <Duration key={`end${base.endGap}`} label={d.mode === 3 ? "Shortest wait" : "Longest wait"} value={d.endGap} onChange={(endGap) => set({ endGap })} problem={problems.endGap} hint="The wait stops changing here." />
          : !timed && <Duration key={`quiet${base.quiet}`} label="Make one anyway after" value={d.quiet} onChange={(quiet) => set({ quiet })} problem={problems.quiet} hint={(d.mode === 2 ? "The quiet limit. Highs always needs one, up to 30 days." : "The quiet limit. 0 means never. A bond made this way uses up the fees counted so far.") + early} />}
      </div>
      <div className="two">
        <Text label="Spend per bond, in ETH" value={d.spend} onChange={(spend) => set({ spend })} problem={problems.spend} hint="Up to half buys the coin. The caller's gas comes out of the rest, and what is left stays in the budget." />
        <Text label="Reserve, in ETH" value={d.reserve} onChange={(r) => set({ reserve: r })} problem={problems.reserve} hint="Always left in the budget." />
        <Text label="Most bonds ever" value={d.maxBonds} onChange={(maxBonds) => set({ maxBonds })} problem={problems.maxBonds} hint={`0 means no limit. ${vault.bondCount} made so far.`} whole />
        <Text label="Most bonds a day" value={d.dailyCap} onChange={(dailyCap) => set({ dailyCap })} problem={problems.dailyCap} hint="0 means no limit. Days start at midnight UTC." whole />
        <Text label="Bond pool fee, in percent" value={d.poolFee} onChange={(poolFee) => set({ poolFee })} problem={problems.poolFee} hint="Charged on trades of new bonds, and you collect it. Bonds already made keep theirs." />
      </div>
      <div className="field">
        <span>Style of new bonds</span>
        <StylePick styles={styles} value={d.styleId} onPick={(styleId) => set({ styleId })} seed={keccak256(coin)} />
      </div>
      {covers !== null && <p className="soft">{left === 0 ? "This coin already has that many bonds, so no more will be made."
        : <>With these settings, the budget as it stands {covers ? `covers at least ${num(covers)} ${covers === 1 ? "bond" : "bonds"}` : "does not cover a bond"}.</>}</p>}
      {moved && !same && <p>The saved settings changed while you were typing. What you typed is still here, and the other fields show the new ones.</p>}
      <div className="row"><button className="btn glow" disabled={busy || bad || same}>Save settings</button>{bad && <span className="bad">Fix the fields marked above first.</span>}</div>
    </fieldset></form>
  );
}

function Text({ label, value, onChange, problem, hint, whole: digits }: { label: string; value: string; onChange: (v: string) => void; problem?: string; hint: ReactNode; whole?: boolean }) {
  return (
    <label className="field" data-bad={!!problem} style={{ alignContent: "start" }}>
      <span>{label}</span>
      <input inputMode={digits ? "numeric" : "decimal"} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!problem} autoComplete="off" />
      <small>{problem ?? hint}</small>
    </label>
  );
}

const UNITS = [["seconds", 1], ["minutes", 60], ["hours", 3600], ["days", 86_400]] as const;

function Duration({ label, value, onChange, problem, hint }: { label: string; value: number; onChange: (seconds: number) => void; problem?: string; hint: string }) {
  const id = useId();
  const [unit, setUnit] = useState<number>(() => UNITS.findLast(([, n]) => value >= n && value % n === 0)?.[1] ?? 1);
  const [text, setText] = useState(() => (value < 0 ? "" : `${value / unit}`)); // below zero means it could not be read
  const put = (t: string, u: number) => { setText(t); setUnit(u); const n = plain(t); onChange(n === null ? -1 : Math.round(n * u)); };
  return (
    <div className="field" role="group" aria-labelledby={id} data-bad={!!problem} style={{ alignContent: "start" }}>
      <span id={id}>{label}</span>
      <div className={css.span}>
        <input inputMode="decimal" aria-label={label} aria-describedby={`${id}-help`} value={text} onChange={(e) => put(e.target.value, unit)} aria-invalid={!!problem} autoComplete="off" />
        <select aria-label={`${label}, unit of time`} value={unit} onChange={(e) => put(text, +e.target.value)}>{UNITS.map(([name, n]) => <option key={name} value={n}>{name}</option>)}</select>
      </div>
      <small id={`${id}-help`}>{problem ?? hint}</small>
    </div>
  );
}

// ---------------------------------------------------------------- words

/** Commas, semicolons, new lines and the tabs between spreadsheet cells all separate words. Other blanks count as spaces. */
const split = (text: string) => text.split(/[,;\t\r\n\u2028\u2029]/).map((w) => w.replace(/\s/g, " ").trim()).filter(Boolean);
const APART = "Separate words with commas or new lines.";
const start = (w: string) => (w.length > 40 ? `${w.slice(0, 40)}…` : w);
/** EverbondVault._setWords and _checkWord: 1 to 32 words, each 1 to 20 letters or digits with spaces only inside. */
const wordProblem = (list: string[]) => {
  if (!list.length) return "Add at least one word";
  if (list.length > 32) return `Use 32 words at most. This has ${list.length}.`;
  const odd = list.find((w) => !/^[A-Za-z0-9 ]+$/.test(w));
  if (odd) return `"${start(odd)}" can only use plain letters, digits and spaces. ${APART}`;
  const long = list.find((w) => w.length > 20);
  return long ? `"${start(long)}" is longer than 20 characters. ${APART}` : null;
};
/** The ticker rule in EverbondVault._nameFor. */
const ticker = (a: string, b: string) => { const up = (w: string, n: number) => w.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, n); return up(a, 4) + up(b, 5); };

function WordsForm({ words, busy, rename }: { words: [string[], string[]]; busy: boolean; rename: Rename }) {
  const [first, setFirst] = useState(words[0].join(", "));
  const [second, setSecond] = useState(words[1].join(", "));
  const [base, setBase] = useState(words);
  const sameList = (x: string[], y: string[]) => JSON.stringify(x) === JSON.stringify(y);
  // When the saved words change, a list nobody touched follows them and a typed one stays.
  if (!sameList(words[0], base[0]) || !sameList(words[1], base[1])) {
    setBase(words);
    if (first === base[0].join(", ")) setFirst(words[0].join(", "));
    if (second === base[1].join(", ")) setSecond(words[1].join(", "));
  }
  const a = split(first), b = split(second);
  const problems = [wordProblem(a), wordProblem(b)];
  const bad = !!problems[0] || !!problems[1];
  const kept = [sameList(a, words[0]), sameList(b, words[1])], same = kept[0] && kept[1];
  const names = bad ? 0 : new Set(a.flatMap((x) => b.map((y) => `${x} ${y}`))).size;
  const box = (label: string, value: string, put: (v: string) => void, count: number, problem: string | null) => (
    <label className="field" data-bad={!!problem}>
      <span>{label}</span>
      <textarea rows={6} value={value} onChange={(e) => put(e.target.value)} aria-invalid={!!problem} spellCheck={false} />
      <small>{problem ?? `${count} of 32 words. ${APART}`}</small>
    </label>
  );
  return (
    <form className="card" onSubmit={(e) => {
      e.preventDefault();
      if (!bad && !same) rename(kept[0] ? null : a, kept[1] ? null : b);
    }}><fieldset className={css.form} disabled={busy}>
      <p className="soft">Each new bond takes one word from each list at random. Bonds already made keep their names.</p>
      <div className="two">{box("First words", first, setFirst, a.length, problems[0])}{box("Second words", second, setSecond, b.length, problems[1])}</div>
      {!bad && <p className={css.wrapAny}>{names === 1 ? "1 possible name" : `${num(names)} possible names`}, such as <b>{a[0]} {b[0]}</b> with the ticker <b>{ticker(a[0], b[0])}</b>.</p>}
      <div className="row"><button className="btn glow" disabled={busy || bad || same}>Save words</button></div>
    </fieldset></form>
  );
}

// ---------------------------------------------------------------- creator role

const DEAD = "0x000000000000000000000000000000000000dead";
/** 7702 wallets carry this prefix as code. They are still ordinary wallets with a key. */
const DELEGATED = "0xef0100";

function RoleForm({ page, vault, busy, run }: { page: Owned; vault: Vault; busy: boolean; run: Run }) {
  const { client } = useWallet();
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [kind, setKind] = useState<{ of: string; is: "wallet" | "contract" | "unknown" } | null>(null);
  const [sure, setSure] = useState("");
  // An address in capitals only is fine. It carries no checksum, so there is nothing in it to be wrong.
  const typed = next.trim(), to = /^0x[0-9A-F]{40}$/.test(typed) ? typed.toLowerCase() : typed, low = to.toLowerCase();
  const own = [page.address, vault.address, ...page.bonds.map((b) => b.address)].some((a) => a.toLowerCase() === low);
  const problem = !to ? null
    : !isAddress(to) ? "That is not a valid address. Check every character."
    : to === ZERO || low === DEAD ? "Nobody controls that address"
    : low === vault.creator.toLowerCase() ? "This wallet already has the role"
    : own ? "That is one of this coin's own contracts, so the role would be lost"
    : null;
  const match = !!to && again.trim().toLowerCase() === low;
  const ready = readyFor(vault);
  const target = to && !problem ? low : null;
  useEffect(() => {
    if (!target) return;
    let on = true;
    client.getCode({ address: target as Address })
      .then((code) => (!code || code === "0x" || code.startsWith(DELEGATED) ? "wallet" as const : "contract" as const), () => "unknown" as const)
      .then((is) => { if (on) setKind({ of: target, is }); });
    return () => { on = false; };
  }, [client, target]);
  const is = target && kind?.of === target ? kind.is : null;
  const go = !!target && match && (is === "wallet" || (!!is && sure === target));
  return (
    <form className="card" onSubmit={(e) => {
      e.preventDefault();
      if (go) run({ to: vault.address, data: encodeFunctionData({ abi: vaultAbi, functionName: "setCreator", args: [to as Address] }) }, "Transfer role");
    }}><fieldset className={css.form} disabled={busy}>
      <h3>Transfer the creator role</h3>
      <p className="soft">The new wallet gets every later fee, control of these settings, and the right to withdraw top-ups. You cannot undo this. Only the new wallet could give the role back.</p>
      {(ready > 0n || vault.topUpBudget !== "0") && (
        <p>Still here and going with the role: {[ready > 0n && `${atMost(ready)} of your share`, vault.topUpBudget !== "0" && `${atMost(vault.topUpBudget)} in top-ups`].filter(Boolean).join(" and ")}. Take these out in Money first if you want them, along with any bond fees.</p>
      )}
      <label className="field" data-bad={!!problem}>
        <span>New creator&rsquo;s address</span>
        <input value={next} onChange={(e) => setNext(e.target.value)} aria-invalid={!!problem} placeholder="0x" autoComplete="off" spellCheck={false} />
        <small>{problem ?? "Use a wallet on Robinhood Chain that someone holds the keys to, not an exchange deposit address."}</small>
      </label>
      <label className="field" data-bad={!!again.trim() && !match}>
        <span>Type the same address again</span>
        <input value={again} onChange={(e) => setAgain(e.target.value)} aria-invalid={!!again.trim() && !match} autoComplete="off" spellCheck={false} />
        <small>{again.trim() && !match ? "The two addresses are different" : "This confirms you mean it."}</small>
      </label>
      {is && is !== "wallet" && (
        <label className={css.tick}>
          <input type="checkbox" checked={sure === target} onChange={(e) => setSure(e.target.checked ? target! : "")} />
          <span>{is === "contract" ? "This address is a contract, not a plain wallet. " : "The chain did not say whether this address is a wallet or a contract. "}
            If it cannot run a coin, the role and everything that goes with it are lost for good. Tick this if you checked that it can.</span>
        </label>
      )}
      <div className="row"><button className="btn" disabled={busy || !go}>Transfer role</button></div>
    </fieldset></form>
  );
}
