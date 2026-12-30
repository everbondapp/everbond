"use client";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { BaseError, ContractFunctionRevertedError, formatUnits, parseEther, parseUnits, type PublicClient } from "viem";
import { STATE_VIEW, stateViewAbi, tokenAbi, ZERO } from "@/lib/chain";
import { amountText, dotted } from "@/lib/format";
import { bondKey, coinKey, poolId, priceOf } from "@/lib/pool";
import { approvals, chainNow, hopFrom, quote, swapCall, type Hop } from "@/lib/trade";
import type { Bond, Coin } from "@/lib/types";
import { useWallet } from "./wallet";
import css from "./CoinView.module.css";

const GAS_LEFT = parseEther("0.0005");
const MOST = 2n ** 128n - 1n; // the router and the quoter take uint128 amounts
const LIMITS = [["100", "1%"], ["300", "3%"], ["500", "5%"], ["own", "Other"]] as const;

/** Reads a typed amount with 18 decimals. Null means it is not a plain positive number. */
export function parseAmount(text: string): bigint | null {
  const s = dotted(text);
  if (!/^(\d{1,30}(\.\d{0,18})?|\.\d{1,18})$/.test(s)) return null;
  const n = parseUnits(s, 18);
  return n > 0n && n <= MOST ? n : null;
}
/** Shortens a name someone else chose, and drops invisible characters that could reorder the text around it. */
export const clip = (s: string, max = 12) => {
  const seen = [...s.replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")];
  return seen.length > max ? `${seen.slice(0, max - 1).join("")}…` : seen.join("");
};

/** Output at the pools' current price, before fees and before this trade moves it. */
async function atSpot(client: PublicClient, hops: Hop[], amountIn: bigint) {
  const slots = await Promise.all(hops.map(({ key }) => client.readContract({ address: STATE_VIEW, abi: stateViewAbi, functionName: "getSlot0", args: [poolId(key)] })));
  return hops.reduce((n, { key, zeroForOne }, i) => n * priceOf(zeroForOne ? key.currency0 : key.currency1, key, slots[i][0]), Number(amountIn));
}

const refused = (e: unknown) => e instanceof BaseError && !!e.walk((x) => x instanceof ContractFunctionRevertedError);
const whyNot = (e: unknown) => refused(e) ? "The pools cannot fill this amount right now. Try a smaller one." : "The chain did not answer. Trying again in a few seconds.";

type Quoted = { key: string } & ({ out: bigint; lost: number | null } | { error: string });
type Funds = { key: string; eth: bigint; token: bigint };

export function Trade({ coin, bond, onDone }: { coin: Coin; bond?: Bond | null; onDone: () => void }) {
  const { address, client, open, send, say } = useWallet();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [text, setText] = useState("");
  const [limit, setLimit] = useState<(typeof LIMITS)[number][0]>("300");
  const [own, setOwn] = useState("");
  const [stage, setStage] = useState<string | null>(null);
  const [quoted, setQuoted] = useState<Quoted | null>(null);
  const [funds, setFunds] = useState<Funds | null>(null);
  const [fundsFailed, setFundsFailed] = useState(false);
  const turn = useRef(0);
  const busy = useRef(false);
  const id = useId();

  const token = bond?.address ?? coin.address, symbol = clip((bond ?? coin).symbol) || "coin";
  const { address: main, poolFee, tickSpacing, hook } = coin;
  const bondFee = bond?.fee;
  const hops = useMemo(() => {
    const first = coinKey(main, poolFee, tickSpacing, hook);
    const second = bondFee === undefined ? null : bondKey(token, main, bondFee);
    if (side === "buy") return second ? [hopFrom(ZERO, first), hopFrom(main, second)] : [hopFrom(ZERO, first)];
    return second ? [hopFrom(token, second), hopFrom(main, first)] : [hopFrom(main, first)];
  }, [side, token, main, poolFee, tickSpacing, hook, bondFee]);

  const [payUnit, getUnit] = side === "buy" ? ["ETH", symbol] : [symbol, "ETH"];
  const amount = parseAmount(text);
  const badText = text.trim() !== "" && amount === null;
  const key = amount === null ? null : `${side}:${token}:${amount}`;
  const now = quoted && quoted.key === key ? quoted : null;
  const deal = now && "out" in now ? now : null;

  const price = useCallback(async () => {
    if (amount === null || key === null) return;
    const mine = ++turn.current;
    try {
      const [out, spot] = await Promise.all([quote(client, hops, amount), atSpot(client, hops, amount)]);
      if (mine === turn.current) setQuoted({ key, out, lost: spot > 0 && Number.isFinite(spot) ? Math.max(0, 1 - Number(out) / spot) : null });
    } catch (e) { if (mine === turn.current) setQuoted({ key, error: whyNot(e) }); }
    // `key` covers the amount, the side and the token.
  }, [client, hops, key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!key) return;
    const soon = setTimeout(price, 350);
    const again = setInterval(() => { if (!document.hidden && !busy.current) price(); }, 10_000);
    return () => { clearTimeout(soon); clearInterval(again); turn.current++; };
  }, [key, price]);

  const fundsKey = address && `${address}:${token}`;
  const count = useCallback(async () => {
    if (!address || !fundsKey) return;
    try {
      const [eth, held] = await Promise.all([
        client.getBalance({ address }), client.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [address] }),
      ]);
      setFunds({ key: fundsKey, eth, token: held }); setFundsFailed(false);
    } catch { setFundsFailed(true); }
  }, [address, client, token, fundsKey]);
  useEffect(() => {
    count();
    const t = setInterval(() => { if (!document.hidden) count(); }, 15_000);
    return () => clearInterval(t);
  }, [count]);

  const mine = funds && funds.key === fundsKey ? funds : null;
  const have = mine && (side === "buy" ? mine.eth : mine.token);
  const max = have === null ? null : side === "sell" ? have : have > GAS_LEFT ? have - GAS_LEFT : 0n;
  const short = amount !== null && have !== null && amount > have;

  const ownText = own.trim().replace(",", ".");
  const ownBps = /^\d{1,2}(\.\d{0,2})?$/.test(ownText) ? Math.round(Number(ownText) * 100) : 0;
  const bps = limit === "own" ? (ownBps >= 1 && ownBps <= 5000 ? ownBps : null) : Number(limit);
  const least = (out: bigint, slip: number) => (out * BigInt(10_000 - slip)) / 10_000n;
  const verb = side === "buy" ? "Buy" : "Sell";

  const go = async () => {
    if (!address) return open();
    if (busy.current || amount === null || bps === null || !deal || !key) return;
    const promised = least(deal.out, bps);
    busy.current = true;
    try {
      setStage(side === "sell" ? "Checking what is already allowed" : "Checking the price again");
      if (side === "sell") {
        const steps = await approvals(client, address, token, amount, await chainNow(client));
        for (const [i, step] of steps.entries()) {
          setStage(`Step ${i + 1} of ${steps.length + 1}: ${step.label.toLowerCase()}`);
          if (!(await send({ to: step.to, data: step.data }, step.label))) return;
        }
        // Another node may answer next, so give the approvals a moment to show everywhere.
        for (let i = 0; steps.length && i < 8 && (await approvals(client, address, token, amount, await chainNow(client))).length; i++) await new Promise((r) => setTimeout(r, 700));
        if (steps.length) setStage(`Step ${steps.length + 1} of ${steps.length + 1}: sell`);
      }
      const out = await quote(client, hops, amount);
      turn.current++;
      setQuoted({ key, out, lost: deal.lost === null ? null : Math.max(0, 1 - (1 - deal.lost) * (Number(out) / Number(deal.out))) });
      if (out === 0n || out < promised) {
        say({ kind: "bad", text: "The price moved past your limit, so the trade was not sent. Check the new figures and try again." });
        return;
      }
      // Never below the minimum that was on screen when the button was pressed.
      const floor = least(out, bps) > promised ? least(out, bps) : promised;
      if (await send(swapCall(hops, amount, floor, await chainNow(client)), `${verb} ${symbol}`)) { setText(""); onDone(); }
    } catch (e) {
      say({ kind: "bad", text: refused(e) ? "The pools can no longer fill this amount, so the trade was not sent." : "The chain did not answer, so the trade was not sent. Try again in a moment." });
    }
    finally { busy.current = false; setStage(null); count(); }
  };

  const block = badText ? "Type a plain number, like 0.05"
    : short ? `You have ${amountText(have!)} ${payUnit}`
    : now && "error" in now ? now.error
    : deal?.out === 0n ? "That is too small to get anything back"
    : null;
  const ready = amount !== null && !!deal && deal.out > 0n && bps !== null && !short;
  const lost = deal?.lost ?? null;

  return (
    <section className={`card stack ${css.trade}`} aria-labelledby={`${id}-h`}>
      <div className="row between">
        <h2 id={`${id}-h`} className={css.h}>Trade {symbol}</h2>
        <div className="tabs" role="group" aria-label="Buy or sell">
          {(["buy", "sell"] as const).map((s) => <button key={s} aria-pressed={side === s} disabled={!!stage} onClick={() => { setSide(s); setText(""); }}>{s === "buy" ? "Buy" : "Sell"}</button>)}
        </div>
      </div>

      <div>
        <label className="field" data-bad={!!block}>
          <span>{side === "buy" ? "You pay" : "You sell"}</span>
          <span className={css.unit}>
            <input inputMode="decimal" autoComplete="off" spellCheck={false} placeholder="0.0" value={text} disabled={!!stage} onChange={(e) => setText(e.target.value)} aria-invalid={badText || short} aria-describedby={`${id}-n`} />
            <b>{payUnit}</b>
          </span>
        </label>
        <div className={css.under}>
          <small id={`${id}-n`} role="status" className={block ? "bad" : "soft"}>
            {block ?? (!address ? "Prices work without a wallet" : have !== null ? `Balance ${amountText(have)} ${payUnit}` : fundsFailed ? "Your balance did not load" : "Loading your balance")}
          </small>
          {address && <button className={css.mini} disabled={!max || !!stage} onClick={() => max && setText(formatUnits(max, 18))}>Max</button>}
        </div>
      </div>

      <div aria-live="polite">
        <span className={css.label}>You get about</span>
        <p className={`figure num ${css.out}`} data-off={!deal}>{deal ? amountText(deal.out) : key && !now ? "Getting a price" : "–"} {deal && <small>{getUnit}</small>}</p>
      </div>

      <fieldset className={css.limits} disabled={!!stage}>
        <legend>Slippage limit</legend>
        <div className="tabs">
          {LIMITS.map(([value, label]) => <button key={value} type="button" aria-pressed={limit === value} onClick={() => setLimit(value)}>{label}</button>)}
        </div>
        {limit === "own" && (
          <label className="field" data-bad={own !== "" && bps === null}>
            <span className={css.unit}><input inputMode="decimal" autoComplete="off" placeholder="2.5" value={own} onChange={(e) => setOwn(e.target.value)} aria-label="Slippage limit in percent" /><b>%</b></span>
            <small>From 0.01 to 50. A wide limit lets others profit from moving the price against you.</small>
          </label>
        )}
        <small className="soft">If the price moves further than this before the trade lands, it is cancelled and you only lose the gas.</small>
      </fieldset>

      <dl className="dl">
        <div><dt>You get at least</dt><dd>{deal && bps !== null ? `${amountText(least(deal.out, bps))} ${getUnit}` : "–"}</dd></div>
        <div><dt>Price impact and fees</dt><dd className={lost !== null && lost > 0.1 ? "bad" : undefined}>{lost === null ? "–" : lost < 0.0001 ? "under 0.01%" : `${(lost * 100).toFixed(2)}%`}</dd></div>
      </dl>
      {deal && lost !== null && lost > 0.1 && (
        <p className={css.warn} role="alert"><b>This trade loses {(lost * 100).toFixed(1)}% against the current price.</b> The amount is large for the pool, or its fees are high right now. A smaller trade usually loses less.</p>
      )}

      <button className="btn glow wide" disabled={!!stage || (!!address && !ready)} onClick={go}>{address ? `${verb} ${symbol}` : "Connect wallet"}</button>
      <p className={`soft ${css.small}`} role="status">
        {stage ?? (side === "sell"
          ? "A sale can ask for up to three confirmations: two to allow this amount, then the sale."
          : bond ? `Your ETH buys ${clip(coin.symbol)} first, then ${symbol}, in one transaction.` : "Pons fees and any creator tax are already in these figures.")}
      </p>
    </section>
  );
}
