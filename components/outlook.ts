"use client";
import { useEffect, useState } from "react";
import { parseAbi } from "viem";
import { vaultAbi } from "@/lib/abi";
import { STATE_VIEW, stateViewAbi } from "@/lib/chain";
import { amountText, num, span } from "@/lib/format";
import { coinKey, poolId } from "@/lib/pool";
import type { CoinPage, Vault } from "@/lib/types";
import { useWallet } from "./wallet";

export const pct = (n: number) => `${num(n, 2)}%`;

const clockAbi = parseAbi(["function getCurrentBlockTimestamp() view returns (uint256)"]);
const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;
export type Live = { today: number; todayCount: number; fees: bigint; best: number; tick: number; skew: number };

/** The parts of the schedule that are not in the page data, read from the chain itself. */
export function useLive(page: CoinPage, vault: Vault) {
  const { client } = useWallet();
  const [live, setLive] = useState<Live | "failed" | null>(null);
  const { address, poolFee, tickSpacing, hook } = page;
  useEffect(() => {
    let on = true;
    const v = { address: vault.address, abi: vaultAbi } as const;
    const load = async () => {
      try {
        const [today, count, fees, best, slot, clock] = await client.multicall({
          allowFailure: false,
          contracts: [
            { ...v, functionName: "today" }, { ...v, functionName: "todayCount" }, { ...v, functionName: "feesSinceBond" }, { ...v, functionName: "bestTick" },
            { address: STATE_VIEW, abi: stateViewAbi, functionName: "getSlot0", args: [poolId(coinKey(address, poolFee, tickSpacing, hook))] },
            { address: MULTICALL, abi: clockAbi, functionName: "getCurrentBlockTimestamp" },
          ],
        });
        const skew = Number(clock) - Date.now() / 1000;
        // A few seconds is block spacing. More than that means this device's clock is off.
        if (on) setLive({ today: Number(today), todayCount: Number(count), fees, best, tick: slot[1], skew: Math.abs(skew) > 20 ? skew : 0 });
      } catch { if (on) setLive("failed"); }
    };
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 12_000);
    return () => { on = false; clearInterval(t); };
  }, [client, vault.address, vault.bondCount, address, poolFee, tickSpacing, hook]);
  return live;
}

type Outlook = { ready: number; title: string; text: string };

/** Follows EverbondVault.due(), counting what is waiting in escrow because bond() claims it first. */
export function outlook(v: Vault, read: Live | "failed" | null, clock: number): Outlook {
  const s = v.settings, live = read === "failed" ? null : read;
  const off = (title: string, text: string): Outlook => ({ ready: 0, title, text });
  const unread = () => (read ? off("Not known right now", "The chain did not answer. Trying again in a few seconds.") : off("Checking", "Reading the coin's latest activity from the chain."));
  const now = clock + (live?.skew ?? 0);
  const waiting = BigInt(v.inEscrow);
  const budget = BigInt(v.feeBudget) + BigInt(v.topUpBudget) + (waiting * BigInt(v.shareBps)) / 10_000n;
  const spend = BigInt(s.spend), reserve = BigInt(s.reserve);
  const yes = (n: number): Outlook => ({ ready: n, title: n === 1 ? "1 bond is ready" : `${n} bonds are ready`, text: "Anyone can make it happen now, with any wallet." });
  if (v.due > 0) return yes(v.due);
  if (s.paused) return off("Paused", "The creator has paused new bonds.");
  if (s.maxBonds && v.bondCount >= s.maxBonds) return off("Finished", `This coin stops at ${s.maxBonds.toLocaleString("en-US")} bonds, and all of them exist.`);
  const enough = budget > reserve ? (budget - reserve) / spend : 0n;
  if (!enough) return off("Waiting for budget", `The next bond needs ${amountText(reserve + spend - budget)} ETH more. It can come from trading fees or a top-up.`);

  let most = Number(enough > 10n ? 10n : enough);
  if (s.maxBonds) most = Math.min(most, s.maxBonds - v.bondCount);
  if (s.dailyCap) {
    if (!live) return unread();
    const day = Math.floor(now / 86_400), left = s.dailyCap - (live.today === day ? live.todayCount : 0);
    if (left <= 0) return off(`Opens again in ${span((day + 1) * 86_400 - now)}`, `Today's limit of ${s.dailyCap} is used up. Days turn over at midnight UTC.`);
    most = Math.min(most, left);
  }

  const elapsed = now - v.lastBondAt, wait = v.gap - elapsed;
  if (s.mode === 0) {
    const hold = v.lastBuyAt + Math.min(s.gap, 60) - now; // one call per wait, a minute at most
    if (hold > 0) return off(span(Math.max(hold, wait)), "until the next bond");
    const n = Math.floor(elapsed / s.gap);
    return n > 0 ? yes(Math.min(n, most)) : off(span(wait), "until the next bond");
  }
  if (s.mode >= 3) return wait <= 0 ? yes(1) : off(span(wait), "until the next bond");

  if (wait > 0) return off(span(wait), "until the next bond is allowed. After that it depends on trading.");
  if (s.quiet && elapsed >= s.quiet) return yes(1);
  if (!live) return unread();
  const quiet = s.quiet ? ` If that does not happen, one is made anyway in ${span(s.quiet - elapsed)}.` : "";
  if (s.mode === 1) {
    const step = BigInt(s.feeStep), have = live.fees + waiting;
    return have >= step ? yes(Math.min(Number(have / step), most)) : off("Waiting for trades", `${amountText(step - have)} ETH more in creator fees sets off the next bond.${quiet}`);
  }
  const rise = live.best - live.tick; // lower tick means a dearer coin
  return rise >= s.tickStep ? yes(1) : off("Waiting for a new high", `The price has to rise another ${pct((1.0001 ** (s.tickStep - rise) - 1) * 100)} from here.${quiet}`);
}
