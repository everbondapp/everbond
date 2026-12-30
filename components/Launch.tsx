"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { BaseError, ContractFunctionRevertedError, encodeFunctionData, formatEther, isAddressEqual, parseEther, parseEventLogs, toHex, type Hex } from "viem";
import { factoryAbi, vaultAbi } from "@/lib/abi";
import { FACTORY, PONS_FACTORY } from "@/lib/addresses";
import { BUILT_IN } from "@/lib/art";
import { ponsAbi, ZERO } from "@/lib/chain";
import { ethText, logoUrls, num, usd } from "@/lib/format";
import type { Home, Style } from "@/lib/types";
import { Art, Face, LAUNCHED, NotOpen, Oops, useApi } from "./ui";
import { useWallet } from "./wallet";
import { turn } from "./Wheel";
import s from "./Launch.module.css";

// ------------------------------------------------------------------ what the form holds

type Wait = { n: string; unit: number };
type Form = {
  name: string; symbol: string; description: string; twitter: string; telegram: string; discord: string; website: string; farcaster: string;
  picture: "draw" | "link"; logo: string; seed: Hex; styleId: number;
  mode: number; gap: Wait; endGap: Wait; quiet: Wait; feeStep: string; rise: string;
  share: number; taxBps: number; devBuy: string; budget: string; spend: string; reserve: string; poolFee: number;
  maxBonds: string; dailyCap: string; paused: boolean; first: string; second: string;
};
type Key = "name" | "symbol" | "description" | "twitter" | "telegram" | "discord" | "website" | "farcaster" | "logo"
  | "gap" | "endGap" | "quiet" | "feeStep" | "rise" | "devBuy" | "budget" | "spend" | "reserve" | "maxBonds" | "dailyCap" | "first" | "second";

const SOCIALS = [["website", "Website"], ["twitter", "X"], ["telegram", "Telegram"], ["discord", "Discord"], ["farcaster", "Farcaster"]] as const;
const UNITS = [[1, "seconds"], [60, "minutes"], [3600, "hours"], [86_400, "days"]] as const;
/** Fields in page order, so the first problem is the one that gets focus. The second list only shows in Full control. */
const QUICK_KEYS: Key[] = ["name", "symbol", "description", "website", "twitter", "telegram", "discord", "farcaster", "logo", "devBuy", "budget"];
const FULL_KEYS: Key[] = ["gap", "endGap", "feeStep", "rise", "quiet", "spend", "reserve", "first", "second", "maxBonds", "dailyCap"];

const asWait = (seconds: number): Wait => {
  const unit = seconds ? [86_400, 3600, 60, 1].find((u) => seconds % u === 0)! : 60;
  return { n: String(seconds / unit), unit };
};
const waitText = (seconds: number) => {
  const { n, unit } = asWait(seconds);
  const name = UNITS.find(([u]) => u === unit)![1];
  return `${n} ${n === "1" ? name.slice(0, -1) : name}`;
};

const PRESETS = [
  { id: "clock", name: "Steady clock", text: "A bond comes due every minute.", mode: 0, gap: 60 },
  { id: "every", name: "Every fee to bonds", text: "The same clock, with all creator fees going to bonds. You keep none.", mode: 0, gap: 60, share: 100 },
  { id: "trades", name: "With the trading", text: "A bond for every 0.005 ETH the coin earns in creator fees.", mode: 1, gap: 10, feeStep: "0.005" },
  { id: "highs", name: "On new highs", text: "A bond each time the price beats its best by 10%, or after an hour without one.", mode: 2, gap: 60, rise: "10", quiet: 3600 },
  { id: "pace", name: "Gathering pace", text: "The first wait is an hour. Each bond halves the next one, down to 30 seconds.", mode: 3, gap: 3600, endGap: 30 },
  { id: "rest", name: "Wind down", text: "The first wait is a minute. Each bond doubles the next one, up to a day.", mode: 4, gap: 60, endGap: 86_400, full: true },
] as { id: string; name: string; text: string; mode: number; gap: number; endGap?: number; quiet?: number; feeStep?: string; rise?: string; share?: number; full?: boolean }[];

export const FIRST = ["Amber", "Copper", "Quiet", "Hollow", "Winter", "Cinder", "Velvet", "Salt", "Marble", "Harbor", "Iron", "Saffron", "Thistle", "Juniper", "Paper", "Low Tide"];
export const SECOND = ["Lantern", "Heron", "Anchor", "Orchard", "Compass", "Kettle", "Bridge", "Willow", "Thimble", "Beacon", "Otter", "Loom", "Pebble", "Ferry", "Gate", "Bell"];

const random32 = () => toHex(crypto.getRandomValues(new Uint8Array(32)));
const START = (): Form => ({
  name: "", symbol: "", description: "", twitter: "", telegram: "", discord: "", website: "", farcaster: "",
  picture: "draw", logo: "", seed: random32(), styleId: 0,
  mode: 0, gap: asWait(60), endGap: asWait(30), quiet: asWait(0), feeStep: "0.005", rise: "10",
  share: 50, taxBps: 0, devBuy: "", budget: "", spend: "0.002", reserve: "", poolFee: 3000,
  maxBonds: "", dailyCap: "", paused: false, first: FIRST.join("\n"), second: SECOND.join("\n"),
});

// ------------------------------------------------------------------ rules, matched to the contracts

const U96 = 2n ** 96n - 1n, U32 = 4_294_967_295, U16 = 65_535;
const MIN_SPEND = parseEther("0.0001"), MAX_SPEND = parseEther("0.05");
const bytes = (text: string) => new TextEncoder().encode(text).length;

/** ETH typed by hand, in wei. Empty is zero; null means it is not a plain amount. */
const wei = (text: string) => {
  const t = text.trim();
  if (!t) return 0n;
  return /^(\d{1,20}\.?\d{0,18}|\.\d{1,18})$/.test(t) ? parseEther(t) : null;
};
const webLink = (text: string) => {
  if (!/^https?:\/\/[^\s"'<>]+$/i.test(text)) return false;
  try { return new URL(text).hostname.includes("."); } catch { return false; }
};
/** _checkWord in EverbondVault: 1 to 20 bytes, only A-Z, a-z, 0-9, and spaces that are neither first nor last. */
const goodWord = (w: string) => /^[A-Za-z0-9](?:[A-Za-z0-9 ]{0,18}[A-Za-z0-9])?$/.test(w);
const wordsOf = (text: string) => text.split(/[\n,]/).map((w) => w.trim()).filter(Boolean);
/** A price rise in percent as pool ticks: each tick is 0.01%. */
const ticks = (percent: number) => Math.round(Math.log(1 + percent / 100) / Math.log(1.0001));

function check(f: Form) {
  const errors: Partial<Record<Key, string>> = {};
  const size = (key: Key, value: string, limit: number) => {
    const over = bytes(value) - limit;
    if (over > 0) errors[key] = `Too long by ${over}. Accents and emoji count for more than one.`;
  };
  const eth = (key: "devBuy" | "budget" | "spend" | "reserve" | "feeStep") => {
    const v = wei(f[key]);
    if (v === null) errors[key] = "Use a plain number, like 0.05";
    else if (v > U96) errors[key] = "That is more than the contract can hold";
    return v ?? 0n;
  };
  const time = (key: "gap" | "endGap" | "quiet", least: number) => {
    const t = f[key].n.trim(), v = Math.round(Number(t) * f[key].unit);
    if (!/^\d+(\.\d+)?$/.test(t)) errors[key] = "Use a plain number";
    else if (v < least) errors[key] = "It has to be at least 1 second";
    else if (v > U32) errors[key] = "That is longer than the contract can hold";
    else if (key === "quiet" && f.mode === 2 && v > 2_592_000) errors[key] = "Use 30 days or less";
    else return v;
    return 0;
  };
  const whole = (key: "maxBonds" | "dailyCap", limit: number) => {
    const t = f[key].trim();
    if (!t) return 0;
    if (!/^\d+$/.test(t)) errors[key] = "Use a whole number";
    else if (Number(t) > limit) errors[key] = `The most it can be is ${limit.toLocaleString("en-US")}`;
    else return Number(t);
    return 0;
  };
  const words = (key: "first" | "second") => {
    const list = wordsOf(f[key]);
    const wrong = list.find((w) => !goodWord(w));
    if (!list.length) errors[key] = "Add at least one word";
    else if (list.length > 32) errors[key] = `32 words at most. This has ${list.length}.`;
    else if (wrong) errors[key] = `"${wrong.slice(0, 40)}" will not work. Use up to 20 plain letters, digits and spaces.`;
    return list;
  };

  const name = f.name.trim(), symbol = f.symbol.trim(), description = f.description.trim();
  if (name) size("name", name, 64); else errors.name = "Give the coin a name";
  if (symbol) size("symbol", symbol, 16); else errors.symbol = "Give the coin a ticker";
  size("description", description, 2048);
  const socials = { twitter: "", telegram: "", discord: "", website: "", farcaster: "" };
  for (const [key] of SOCIALS) {
    socials[key] = f[key].trim();
    if (!socials[key]) continue;
    if (!webLink(socials[key])) errors[key] = "Use the full link, starting with https://";
    size(key, socials[key], 256);
  }
  const logo = f.picture === "draw" ? `https://everbond.app/api/art?seed=${f.seed}&style=${f.styleId}` : f.logo.trim();
  if (f.picture === "link" && logo) {
    if (!/^https:\/\/[^\s"'<>]+\.[^\s"'<>]+$/.test(logo) && !/^ipfs:\/\/[A-Za-z0-9][^\s"'<>]*$/.test(logo)) errors.logo = "Use a link that starts with https:// or ipfs://";
    size("logo", logo, 512);
  }

  // The same checks as _setSettings. Fields the chosen timing does not read are sent as zero.
  const gap = time("gap", 1);
  const endGap = f.mode > 2 ? time("endGap", 1) : 0;
  if (f.mode === 3 && !errors.gap && !errors.endGap && endGap > gap) errors.endGap = "The shortest wait cannot be longer than the first";
  if (f.mode === 4 && !errors.gap && !errors.endGap && endGap < gap) errors.endGap = "The longest wait cannot be shorter than the first";
  const quiet = f.mode === 1 || f.mode === 2 ? time("quiet", f.mode === 2 ? 1 : 0) : 0;
  const feeStep = f.mode === 1 ? eth("feeStep") : 0n;
  if (f.mode === 1 && !errors.feeStep && !feeStep) errors.feeStep = "It has to be more than 0";
  const rise = Number(f.rise);
  if (f.mode === 2 && !(/^\d+(\.\d+)?$/.test(f.rise.trim()) && ticks(rise) >= 200 && rise <= 10_000)) errors.rise = "Use a rise between 2.1% and 10,000%";
  const spend = eth("spend");
  if (!errors.spend && (spend < MIN_SPEND || spend > MAX_SPEND)) errors.spend = "It has to be between 0.0001 and 0.05 ETH";

  const devBuy = eth("devBuy"), budget = eth("budget"), reserve = eth("reserve");
  const settings = {
    mode: f.mode, paused: f.paused, gap, endGap, quiet, feeStep, tickStep: f.mode === 2 && !errors.rise ? ticks(rise) : 0, spend, reserve,
    maxBonds: whole("maxBonds", U32), dailyCap: whole("dailyCap", U16), poolFee: f.poolFee, styleId: f.styleId,
  };
  return { errors, name, symbol, description, socials, logo, devBuy, budget, settings, first: words("first"), second: words("second") };
}
type Checked = ReturnType<typeof check>;

const timing = ({ settings: t }: Checked, rise: string) => {
  const quiet = t.quiet ? `, or after ${waitText(t.quiet)} without one` : "";
  if (t.mode === 0) return `Every ${waitText(t.gap).replace(/^1 /, "")}`;
  if (t.mode === 1) return `Every ${formatEther(t.feeStep)} ETH of creator fees${quiet}`;
  if (t.mode === 2) return `When the price beats its best by ${rise}%${quiet}`;
  return t.mode === 3
    ? `After ${waitText(t.gap)}, then half as long each time, down to ${waitText(t.endGap)}`
    : `After ${waitText(t.gap)}, then twice as long each time, up to ${waitText(t.endGap)}`;
};

/** _nameFor in EverbondVault, so the previews are named exactly as the contract would name them. */
function nameFor(seed: Hex, first: string[], second: string[]) {
  const pick = (list: string[], at: number) => list[Number(BigInt(`0x${seed.slice(at, at + 16)}`) % BigInt(list.length))];
  const a = pick(first, 2), b = pick(second, 18);
  const upper = (w: string, max: number) => w.replace(/[^A-Za-z0-9]/g, "").slice(0, max).toUpperCase();
  return { name: `${a} ${b}`, symbol: upper(a, 4) + upper(b, 5) };
}

// ------------------------------------------------------------------ sending it

// The vault's errors come up through the factory, so both sets are needed to read a refusal.
const launchAbi = [...factoryAbi, ...vaultAbi.filter((x) => x.type === "error")] as const;

const why = (e: unknown) => {
  if (!(e instanceof BaseError)) return "Something went wrong. Nothing was sent.";
  const revert = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
  if (revert?.signature === "0xecb27319") return "Pons changed its launch terms a moment ago. Try again.";
  switch (revert?.data?.errorName) {
    case "WrongValue": return "Pons changed its launch fee a moment ago. Check the total and try again.";
    case "BadSettings": return "The vault does not accept these settings. Check the timing and the spend per bond.";
    case "CloneFailed": return "This form already launched a coin from your wallet. Look under My coins, or reload the page to launch another.";
    case "BadWords": return "The vault does not accept these word lists.";
  }
  if (revert) return `The launch would fail on-chain${revert.signature ? ` (${revert.signature})` : ""}. Nothing was sent.`;
  return "The chain did not answer. Nothing was sent. Try again in a moment.";
};

// ------------------------------------------------------------------ page

export function Launch() {
  const home = useApi<Home>("/api/home", 60);
  return (
    <>
      <header className="page-head">
        <h1>Launch a coin</h1>
        <p>It starts trading on Pons straight away. A share of its creator fees keeps making bonds: new tokens priced in your coin, each with its whole supply locked in a pool.</p>
      </header>
      {home.data ? (home.data.open ? <LaunchForm ethUsd={home.data.ethUsd} /> : <NotOpen />)
        : home.error ? <Oops text={home.error} retry={home.reload} />
        : <div className="split" aria-busy="true" aria-label="Loading"><div className="stack"><div className="wait" /><div className="wait" /></div><div className="wait" /></div>}
    </>
  );
}

const Field = ({ id, label, hint, error, children }: { id: string; label: string; hint?: ReactNode; error?: string; children: ReactNode }) => (
  <div className={`field ${s.field}`} data-bad={!!error}>
    <span><label htmlFor={`launch-${id}`}>{label}</label></span>
    {children}
    {(error || hint) && <small id={`launch-${id}-note`}>{error || hint}</small>}
  </div>
);

const Part = ({ title, about, done, children }: { title: string; about?: ReactNode; done: boolean; children: ReactNode }) => (
  <section className={s.part} data-done={done}>
    <h2>{title}</h2>
    {about && <p className="soft">{about}</p>}
    {children}
  </section>
);

function LaunchForm({ ethUsd }: { ethUsd: number }) {
  const { address, client, open, send, say } = useWallet();
  const router = useRouter();
  const styles = useApi<Style[]>("/api/styles");
  const [f, setForm] = useState(START);
  const [full, setFull] = useState(false);
  const [touched, setTouched] = useState<Partial<Record<Key, boolean>>>({});
  const [tried, setTried] = useState(false);
  const [links, setLinks] = useState(false);
  const [allLooks, setAllLooks] = useState(false);
  const [goTo, setGoTo] = useState<Key | null>(null);
  const [samples, setSamples] = useState(() => [random32(), random32(), random32()]);
  const [busy, setBusy] = useState(false);
  const [pons, setPons] = useState<{ fee: bigint | null; open: boolean; failed: boolean }>({ fee: null, open: true, failed: false });

  const readPons = useCallback(async () => {
    try {
      const [fee, canLaunch] = await Promise.all([
        client.readContract({ address: PONS_FACTORY, abi: ponsAbi, functionName: "launchFee" }),
        client.readContract({ address: PONS_FACTORY, abi: ponsAbi, functionName: "canLaunch", args: [FACTORY] }),
      ]);
      setPons({ fee, open: canLaunch, failed: false });
    } catch { setPons((p) => ({ ...p, failed: true })); }
  }, [client]);
  useEffect(() => { readPons(); }, [readPons]);

  // Wait for the hidden field to be on the page before moving to it.
  useEffect(() => {
    if (!goTo) return;
    document.getElementById(`launch-${goTo}`)?.focus();
    setGoTo(null);
  }, [goTo]);

  const c = check(f);
  const { errors, settings } = c;
  const set = (change: Partial<Form>) => setForm((old) => ({ ...old, ...change }));
  const empty = (key: Key) => { const v = f[key]; return !(typeof v === "string" ? v : v.n).trim(); };
  /** An empty required field only complains once it has been visited, or after a launch was tried. */
  const seen = (key: Key) => (tried || touched[key] || !empty(key) ? errors[key] : undefined);
  const clean = (...keys: Key[]) => keys.every((k) => !errors[k]);
  const describe = (key: Key, hint: boolean) => ({
    id: `launch-${key}`, "aria-invalid": !!seen(key), "aria-describedby": hint || seen(key) ? `launch-${key}-note` : undefined,
    onBlur: () => setTouched((t) => (t[key] ? t : { ...t, [key]: true })),
  });

  type TextKey = Exclude<Key, "gap" | "endGap" | "quiet">;
  const line = (key: TextKey, label: string, hint?: ReactNode, more: { unit?: string; placeholder?: string; inputMode?: "decimal" | "numeric" | "url" } = {}) => {
    const { unit, ...rest } = more;
    const input = <input {...describe(key, !!hint)} type="text" value={f[key]} autoComplete="off" spellCheck={false} {...rest} onChange={(e) => set({ [key]: e.target.value })} />;
    return <Field id={key} label={label} hint={hint} error={seen(key)}>{unit ? <div className={s.unit}>{input}<i>{unit}</i></div> : input}</Field>;
  };
  const wait = (key: "gap" | "endGap" | "quiet", label: string, hint?: string) => (
    <Field id={key} label={label} hint={hint} error={seen(key)}>
      <div className={s.pair}>
        <input {...describe(key, !!hint)} type="text" inputMode="decimal" autoComplete="off" value={f[key].n} onChange={(e) => set({ [key]: { ...f[key], n: e.target.value } })} />
        <select aria-label={`${label}, unit`} value={f[key].unit} onChange={(e) => set({ [key]: { ...f[key], unit: Number(e.target.value) } })}>
          {UNITS.map(([unit, name]) => <option key={unit} value={unit}>{name}</option>)}
        </select>
      </div>
    </Field>
  );
  const slider = (key: "share" | "taxBps" | "poolFee", label: string, hint: string, min: number, max: number, step: number) => (
    <Field id={key} label={label} hint={hint}>
      <input id={`launch-${key}`} aria-describedby={`launch-${key}-note`} aria-valuetext={label} type="range" min={min} max={max} step={step} value={f[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} />
    </Field>
  );
  const words = (key: "first" | "second", label: string) => (
    <Field id={key} label={label} hint={`${c[key].length} of up to 32 words`} error={seen(key)}>
      <textarea {...describe(key, true)} rows={8} value={f[key]} spellCheck={false} onChange={(e) => set({ [key]: e.target.value })} />
    </Field>
  );
  const dollars = (amount: bigint) => (amount ? `About ${usd(Number(formatEther(amount)) * ethUsd)}. ` : "");

  const applyPreset = (p: (typeof PRESETS)[number]) => set({
    mode: p.mode, gap: asWait(p.gap), endGap: asWait(p.endGap ?? 30), quiet: asWait(p.quiet ?? 0), feeStep: p.feeStep ?? "0.005", rise: p.rise ?? "10",
    share: p.share ?? (f.share === 100 ? 50 : f.share),
  });
  const chosen = PRESETS.find((p) => p.mode === f.mode && (f.mode !== 0 || (p.share === 100) === (f.share === 100)))!;

  // The contract ships with the built-in styles, so they are right even when the list does not load.
  const looks = styles.data?.length
    ? styles.data.filter((x) => !x.hidden || x.id === f.styleId)
    : BUILT_IN.map((x, id) => ({ ...x, id }));
  const shownLooks = allLooks ? looks : looks.filter((x, i) => i < 12 || x.id === f.styleId);

  const spendable = c.budget > settings.reserve ? c.budget - settings.reserve : 0n;
  const affordable = clean("budget", "reserve", "spend") ? Number(spendable / settings.spend) : null;
  const bonds = affordable !== null && settings.maxBonds ? Math.min(affordable, settings.maxBonds) : affordable;
  const total = pons.fee !== null && clean("devBuy", "budget") ? pons.fee + c.devBuy + c.budget : null;
  const problems = [...QUICK_KEYS, ...FULL_KEYS].filter((k) => errors[k]);
  const stepBudget = settings.feeStep * BigInt(f.share) / 100n;
  const example = clean("first", "second");

  const fixFirst = () => {
    const key = problems[0];
    setTried(true);
    if (FULL_KEYS.includes(key)) setFull(true);
    if (SOCIALS.some(([k]) => k === key)) setLinks(true);
    setGoTo(key);
  };

  // One salt per form: if a launch went out but could not be confirmed, sending it again reverts instead of paying twice.
  const salt = useRef(random32());
  // "Use this style" on /styles leads here with ?style=7.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !styles.data) return;
    asked.current = true;
    const id = Number(new URLSearchParams(location.search).get("style") ?? "");
    if (Number.isInteger(id) && id > 0 && styles.data[id]) set({ styleId: id });
  }); // runs until the styles have loaded, then once
  const launch = async () => {
    if (!address) { open(); return; }
    if (problems.length) { fixFirst(); return; }
    const label = "Launch coin";
    const stop = (text: string) => say({ kind: "bad", text });
    setBusy(true);
    try {
      say({ kind: "busy", text: `${label}: checking with Pons` });
      const from = { address: PONS_FACTORY, abi: ponsAbi } as const;
      const [fee, expectedEconomics, canLaunch, balance] = await Promise.all([
        client.readContract({ ...from, functionName: "launchFee" }),
        client.readContract({ ...from, functionName: "previewLaunchEconomics", args: [0n, ZERO] }),
        client.readContract({ ...from, functionName: "canLaunch", args: [FACTORY] }),
        client.getBalance({ address }),
      ]);
      setPons({ fee, open: canLaunch, failed: false });
      if (!canLaunch) return stop("Pons is not taking launches from Everbond right now. Nothing was sent.");
      if (fee !== pons.fee) return stop(`Pons changed its launch fee to ${formatEther(fee)} ETH. Check the new total, then launch again.`);
      const value = fee + c.devBuy + c.budget;
      if (balance <= value) return stop(`This needs ${formatEther(value)} ETH and a little for gas. Your wallet has ${ethText(Number(formatEther(balance)))} on Robinhood Chain.`);

      const args = [{
        name: c.name, symbol: c.symbol, logo: c.logo, description: c.description, socials: c.socials,
        creatorTaxBps: f.taxBps, devBuy: c.devBuy,
        // A floor of 1 is safe here and nowhere else: the pool is created in this same transaction, so nobody
        // can trade ahead of the dev buy, and expectedEconomics pins the opening terms, so Pons reverts if they changed.
        minDevBuyOut: c.devBuy > 0n ? 1n : 0n,
        budget: c.budget, shareBps: f.share * 100, settings, first: c.first, second: c.second, expectedEconomics, salt: salt.current,
      }] as const;
      await client.simulateContract({ account: address, address: FACTORY, abi: launchAbi, functionName: "launch", args, value });
      const hash = await send({ to: FACTORY, data: encodeFunctionData({ abi: factoryAbi, functionName: "launch", args }), value }, label);
      if (!hash) return;

      // From here the coin exists, so a failed read must not look like a failed launch.
      try {
        const receipt = await client.waitForTransactionReceipt({ hash, timeout: 30_000 });
        const event = parseEventLogs({ abi: factoryAbi, eventName: "Launched", logs: receipt.logs }).find((log) => isAddressEqual(log.address, FACTORY));
        if (event) {
          try { sessionStorage.setItem(LAUNCHED, JSON.stringify({ coin: event.args.coin, at: Date.now() })); } catch { /* storage is off */ }
          router.push(`/coin/${event.args.coin}`);
          return;
        }
      } catch { /* told below */ }
      say({ kind: "ok", text: "Your coin is launched, but this page could not read its address. It is listed under My coins.", hash });
    } catch (e) {
      console.error(e);
      stop(`${label}: ${why(e)}`);
    } finally { setBusy(false); }
  };

  return (
    <>
      <div className="tabs" role="group" aria-label="How much to set" style={{ marginBottom: 30 }}>
        <button type="button" aria-pressed={!full} onClick={() => setFull(false)}>Quick mode</button>
        <button type="button" aria-pressed={full} onClick={() => setFull(true)}>Full control</button>
      </div>
      <div className="split">
        <div className={s.chain}>
          <Part title="The coin" done={clean("name", "symbol", "description", "website", "twitter", "telegram", "discord", "farcaster")}>
            <div className="two">
              {line("name", "Name", "Up to 64 characters")}
              {line("symbol", "Ticker", "The short name people trade by. Up to 16 characters.")}
            </div>
            <Field id="description" label="Description" hint="Optional" error={seen("description")}>
              <textarea {...describe("description", true)} rows={3} value={f.description} onChange={(e) => set({ description: e.target.value })} />
            </Field>
            <details className={s.links} open={links} onToggle={(e) => setLinks(e.currentTarget.open)}>
              <summary>Links</summary>
              <div className="two">{SOCIALS.map(([key, label]) => <div key={key}>{line(key, label, undefined, { placeholder: "https://", inputMode: "url" })}</div>)}</div>
            </details>
          </Part>

          <Part title="Picture and style" done={clean("logo")} about="Every bond is drawn on-chain in the style you pick, each one different.">
            <div className="tabs" role="group" aria-label="Coin picture" style={{ justifySelf: "start" }}>
              <button type="button" aria-pressed={f.picture === "draw"} onClick={() => set({ picture: "draw" })}>Draw one for me</button>
              <button type="button" aria-pressed={f.picture === "link"} onClick={() => set({ picture: "link" })}>Use a link</button>
            </div>
            {f.picture === "draw" ? (
              <div className={s.draw}>
                <Art seed={f.seed} styleId={f.styleId} styles={styles.data} size={132} label="The coin picture" />
                <div className="stack" style={{ justifyItems: "start" }}>
                  <p className="soft">The coin&rsquo;s own picture, in the same style as its bonds.</p>
                  <button type="button" className="btn small quiet" onClick={() => set({ seed: random32() })}>Draw another</button>
                </div>
              </div>
            ) : <Linked logo={errors.logo ? "" : c.logo}>{line("logo", "Picture link", "An https:// or ipfs:// link. Leave it empty for no picture.", { placeholder: "https://", inputMode: "url" })}</Linked>}
            <div className={`pick looks ${s.looks}`} role="group" aria-label="Style">
              {shownLooks.map((x) => (
                <button type="button" key={x.id} aria-pressed={x.id === f.styleId} onClick={() => set({ styleId: x.id })}>
                  <Art seed={f.seed} styleId={x.id} styles={styles.data} size={116} /><span title={x.name}>{x.name}</span>
                </button>
              ))}
            </div>
            {shownLooks.length < looks.length && <button type="button" className="btn small quiet" style={{ justifySelf: "start" }} onClick={() => setAllLooks(true)}>Show all {looks.length} styles</button>}
            {styles.error && <p className="soft">Only the built-in styles are shown because the full list did not load. <button type="button" className="link" onClick={styles.reload}>Try again</button></p>}
          </Part>

          <Part title="When a bond is due" done={clean("gap", "endGap", "quiet", "feeStep", "rise")}
            about="Once a bond is due and the budget can pay, anyone can make it with one transaction. The budget refunds their gas, up to what the bond spends on your coin.">
            <div className="pick" role="group" aria-label="Timing">
              {PRESETS.filter((p) => full || !p.full || p === chosen).map((p) => (
                <button type="button" key={p.id} aria-pressed={p === chosen} onClick={() => applyPreset(p)}><b>{p.name}</b><small>{p.text}</small></button>
              ))}
            </div>
            {full && f.mode === 0 && <div className="two">{wait("gap", "Time between bonds")}</div>}
            {full && f.mode === 1 && (
              <div className="two">
                {line("feeStep", "Creator fees per bond", errors.feeStep ? undefined : `About ${ethText(Number(formatEther(settings.feeStep)) / turn({ volume: 1, taxBps: f.taxBps, shareBps: 10_000, spend: 1 }).toVault)} of trading`, { unit: "ETH", inputMode: "decimal" })}
                {wait("gap", "Shortest time between bonds")}
                {wait("quiet", "Make one anyway after", "0 means never")}
              </div>
            )}
            {full && f.mode === 2 && (
              <div className="two">
                {line("rise", "Rise above the best price", "Counted from the highest price at an earlier bond, or at launch", { unit: "%", inputMode: "decimal" })}
                {wait("gap", "Shortest time between bonds")}
                {wait("quiet", "Make one anyway after", "From 1 second to 30 days")}
              </div>
            )}
            {full && f.mode > 2 && <div className="two">{wait("gap", "First wait")}{wait("endGap", f.mode === 3 ? "Shortest wait" : "Longest wait")}</div>}
            {f.mode === 1 && clean("feeStep", "spend") && stepBudget < settings.spend && (
              <p className="soft">Each step brings {formatEther(stepBudget)} ETH into the budget, but a bond can use {formatEther(settings.spend)} ETH. Fees alone will not pay for every bond.</p>
            )}
          </Part>

          <Part title="Money" done={clean("devBuy", "budget", "spend", "reserve")}>
            {slider("share", `Share of creator fees that makes bonds: ${f.share}%`, f.share === 100 ? "Fixed forever at launch. You keep none of the creator fees." : `Fixed forever at launch. The other ${100 - f.share}% is yours.`, 10, 100, 1)}
            {full && slider("taxBps", `Creator tax: ${f.taxBps / 100}%`, "Added to every trade of the coin, on top of the Pons fee. It is split the same way as the other creator fees.", 0, 1000, 10)}
            <div className="two">
              {line("devBuy", "Dev buy", `${dollars(c.devBuy)}Optional. Buys your coin as it launches and sends it to your wallet.`, { unit: "ETH", inputMode: "decimal", placeholder: "0" })}
              {line("budget", "Starting budget", `${dollars(c.budget)}Optional. Pays for bonds before fees arrive. You can take back what is not spent.`, { unit: "ETH", inputMode: "decimal", placeholder: "0" })}
              {full && line("spend", "Spend per bond", "From 0.0001 to 0.05 ETH. Up to half buys your coin for the new pool. The gas refund can never be more than that buy.", { unit: "ETH", inputMode: "decimal" })}
              {full && line("reserve", "Reserve", "Always left in the budget. Bonds stop before touching it.", { unit: "ETH", inputMode: "decimal", placeholder: "0" })}
            </div>
            {full && slider("poolFee", `Bond pool fee: ${f.poolFee / 10_000}%`, "Charged on trades of new bonds. It can be collected at any time and goes to you.", 3000, 10_000, 100)}
          </Part>

          {full && (
            <Part title="Bond names" done={example} about="Each bond takes one word from each list. Put one word on each line. Only plain letters, digits and spaces work.">
              <div className="two">{words("first", "First words")}{words("second", "Second words")}</div>
              {example && <p className="soft">{num(c.first.length * c.second.length)} possible pairs. Two bonds can end up with the same name.</p>}
            </Part>
          )}

          {full && (
            <Part title="Limits" done={clean("maxBonds", "dailyCap")}>
              <div className="two">
                {line("maxBonds", "Most bonds ever", "Leave it empty for no limit", { inputMode: "numeric", placeholder: "No limit" })}
                {line("dailyCap", "Most bonds a day", "Leave it empty for no limit. A day starts at 00:00 UTC.", { inputMode: "numeric", placeholder: "No limit" })}
              </div>
              <label className={s.check}>
                <input type="checkbox" checked={f.paused} onChange={(e) => set({ paused: e.target.checked })} />
                <span><b>Start paused</b><small>The coin trades, but no bonds are made until you turn them on.</small></span>
              </label>
            </Part>
          )}
        </div>

        <aside className={`card sticky ${s.sum}`} aria-label="Summary">
          <div className={s.coin}>
            {f.picture === "draw" ? <Art seed={f.seed} styleId={f.styleId} styles={styles.data} size={64} /> : <Face key={c.logo} logo={errors.logo ? null : c.logo} symbol={c.symbol} size={64} round={14} />}
            <div><b className={c.name ? undefined : "dim"}>{c.name || "No name yet"}</b><small>{c.symbol || "No ticker yet"}</small></div>
          </div>
          {example && (
            <div className="stack" style={{ gap: 10 }}>
              <div className="row between"><span className="soft">Bonds it could make</span><button type="button" className="link" onClick={() => setSamples([random32(), random32(), random32()])}>Show others</button></div>
              <div className={s.made}>
                {samples.map((seed) => { const bond = nameFor(seed, c.first, c.second); return <div key={seed}><Art seed={seed} styleId={f.styleId} styles={styles.data} size={96} /><small>{bond.name}</small></div>; })}
              </div>
            </div>
          )}
          <dl className="dl">
            <div><dt>Bond due</dt><dd>{clean("gap", "endGap", "quiet", "feeStep", "rise") ? `${timing(c, f.rise.trim())}${f.paused ? ". Starts paused" : ""}` : "Check the timing"}</dd></div>
            <div><dt>Share to bonds</dt><dd>{f.share}%</dd></div>
            <div><dt>Creator tax</dt><dd>{f.taxBps ? `${f.taxBps / 100}%` : "None"}</dd></div>
            <div><dt>Pons launch fee</dt><dd>{pons.fee !== null ? `${formatEther(pons.fee)} ETH` : pons.failed ? <button type="button" className="link" onClick={readPons}>Did not load. Try again</button> : "Loading"}</dd></div>
            <div><dt>Dev buy</dt><dd>{errors.devBuy ? "Check the amount" : `${formatEther(c.devBuy)} ETH`}</dd></div>
            <div><dt>Starting budget</dt><dd>{errors.budget ? "Check the amount" : `${formatEther(c.budget)} ETH`}</dd></div>
            <div><dt>Budget pays for</dt><dd>{bonds === null ? "Check the amounts" : bonds ? `About ${bonds.toLocaleString("en-US")} ${bonds === 1 ? "bond" : "bonds"}` : c.budget ? "Less than one bond" : "Nothing until fees arrive"}</dd></div>
            <div className={s.total}><dt>Total</dt><dd>{total === null ? "Not known yet" : <>{formatEther(total)} ETH<small>{usd(Number(formatEther(total)) * ethUsd)}, plus gas</small></>}</dd></div>
          </dl>
          {!pons.open && <p className="bad" role="status">Pons is not taking launches from Everbond right now.</p>}
          <button type="button" className="btn glow wide" onClick={launch} disabled={busy || (!!address && (pons.fee === null || !pons.open))}>
            {busy ? "Launching" : address ? "Launch coin" : "Connect wallet"}
          </button>
          {tried && problems.length > 0 && <p className="bad" role="status">{problems.length === 1 ? "One field needs" : `${problems.length} fields need`} fixing. <button type="button" className="link" onClick={fixFirst}>{problems.length === 1 ? "Go to it" : "Go to the first"}</button></p>}
          <div className={s.notes}>
            <p>The {f.share}% share is fixed forever. You can change the timing, spend, limits, style and names of new bonds later.</p>
            <p>The owner of Pons can change who receives a coin&rsquo;s creator fees after launch. If that happened, new fees would stop reaching the vault. Everbond cannot prevent it.</p>
            <p>New coins can lose all of their value. <Link className="link" href="/risks">Read the risks</Link></p>
          </div>
        </aside>
      </div>
    </>
  );
}

/** Shows the linked picture as people will see it, and says so when it does not load. */
function Linked({ logo, children }: { logo: string; children: ReactNode }) {
  const [state, setState] = useState({ logo, tried: 0 });
  const tried = state.logo === logo ? state.tried : 0;
  const urls = logoUrls(logo), url = urls[tried];
  return (
    <div className={s.draw}>
      {url
        ? <img key={url} className="face" src={url} alt="The coin picture" width={132} height={132} referrerPolicy="no-referrer" onError={() => setState({ logo, tried: tried + 1 })} />
        : <span className="face blank" aria-hidden="true" />}
      <div className="stack">
        {children}
        {urls.length > 0 && !url && <p className="bad" role="status">This picture did not load. Check that the link opens a picture.</p>}
      </div>
    </div>
  );
}
