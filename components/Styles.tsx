"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { encodeFunctionData, keccak256, numberToHex, stringToHex, type Address, type Hex, type PublicClient } from "viem";
import { stylesAbi } from "@/lib/abi";
import { CREATE2_DEPLOYER, STYLES } from "@/lib/addresses";
import { BUILT_IN } from "@/lib/art";
import { short } from "@/lib/format";
import type { Home, Style } from "@/lib/types";
import { Art, Empty, NotOpen, Oops, useApi } from "./ui";
import { useWallet, type Tx } from "./wallet";
import css from "./People.module.css";

const FORMS = ["Links", "Rings", "Petals", "Orbits"] as const;
const INKS = ["Ground", "First ink", "Second ink", "Third ink"] as const;
/** The same seeds for every style, so only the style differs between cards. */
const look = (i: number): Hex => keccak256(stringToHex(`everbond look ${i}`));
const LOOKS = [0, 1, 2, 3].map(look);
/** /api/home lists this many coins at most. */
const COIN_WINDOW = 200;

type Api<T> = { data: T | null; error: string | null; reload: () => void };

export function StylePick({ styles, value, onPick, seed }: { styles: Api<Style[]>; value: number; onPick: (id: number) => void; seed: Hex }) {
  const { address } = useWallet();
  if (!styles.data) return styles.error ? <Oops text={styles.error} retry={styles.reload} /> : <div className="wait" />;
  const list = styles.data.filter((s) => !s.hidden || s.id === value || s.author === address);
  return (
    <div className={`pick looks ${css.looks}`} role="group" aria-label="Style">
      {list.map((s) => (
        <button key={s.id} type="button" aria-pressed={s.id === value} onClick={() => onPick(s.id)}>
          <Art seed={seed} styleId={s.id} styles={styles.data} size={120} />
          <small className={css.clip}><bdi>{s.name}</bdi></small>
        </button>
      ))}
    </div>
  );
}

async function readStyles(client: PublicClient): Promise<Style[]> {
  const list = await client.readContract({ address: STYLES, abi: stylesAbi, functionName: "page", args: [0n, 500n] });
  return list.map((s, id) => ({ id, author: s.author, palette: numberToHex(s.palette, { size: 12 }), form: s.form, hidden: s.hidden, name: s.name }));
}

/** API answers can be a minute old. After a write, show a direct chain read until the caches have caught up. */
function useStyles() {
  const { client } = useWallet();
  const api = useApi<Style[]>("/api/styles", 30);
  const [own, setOwn] = useState<Style[] | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const refresh = useCallback(async () => {
    timers.current.forEach(clearTimeout);
    const load = () => readStyles(client).then(setOwn, () => {});
    // The second read covers a node that had not seen the new block yet.
    timers.current = [setTimeout(load, 4000), setTimeout(() => setOwn(null), 150_000)];
    await load();
  }, [client]);
  return { styles: own ?? api.data, error: api.error, reload: api.reload, refresh };
}

export function Styles() {
  const { address, send } = useWallet();
  const home = useApi<Home>("/api/home", 30);
  const { styles, error, reload, refresh } = useStyles();
  const [busy, setBusy] = useState(false);
  const run = async (tx: Tx, label: string) => {
    setBusy(true);
    const ok = await send(tx, label);
    setBusy(false);
    if (ok) await refresh();
    return !!ok;
  };
  const shown = styles?.filter((s) => !s.hidden || s.author === address).reverse();
  const used = (id: number) => {
    if (!home.data) return home.error ? "Use count did not load" : "Counting coins";
    const n = home.data.coins.filter((c) => c.vault?.settings.styleId === id).length;
    const of = home.data.coins.length >= COIN_WINDOW ? ` of the newest ${COIN_WINDOW}` : "";
    return n === 1 && !of ? "Used by 1 coin" : `Used by ${n}${of} coins`;
  };

  return (
    <div className="wrap page">
      <div className="page-head">
        <h1>Styles</h1>
        <p>A style is four colours and a shape. Every bond draws its own picture from its coin&rsquo;s style. Pick one for your coin, or publish your own for anyone to use.</p>
        <div className="row"><a className="btn small" href="#publish">Publish a style</a></div>
      </div>
      {home.data && !home.data.open ? <NotOpen /> : (
        <div className="split">
          <div>
            {!shown ? (error ? <Oops text={error} retry={reload} /> : <div className="wait" />)
              : !shown.length ? <Empty title="No styles to show">Publish the first one with the form on this page.</Empty>
              : (
                <div className={css.gallery}>
                  {shown.map((s) => (
                    <article key={s.id} className={`card ${css.style}`}>
                      <div className={css.four}>{LOOKS.map((seed, i) => <Art key={seed} seed={seed} styleId={s.id} styles={styles} label={i ? "" : `Bonds drawn in ${s.name}`} />)}</div>
                      <div className={css.meta}>
                        <div>
                          <h3><bdi>{s.name}</bdi></h3>
                          <small className="soft">{FORMS[s.form]} by {s.author === CREATE2_DEPLOYER ? "Everbond" : <Link className="link" href={`/u/${s.author}`}>{s.author === address ? "you" : short(s.author)}</Link>}</small>
                        </div>
                        <span className={css.inks} aria-hidden="true">{[0, 1, 2, 3].map((i) => <i key={i} style={{ background: `#${s.palette.slice(2 + i * 6, 8 + i * 6)}` }} />)}</span>
                      </div>
                      <p className="soft">{used(s.id)}{s.hidden && ". Hidden from everyone but you"}</p>
                      <div className="row">
                        <Link className="btn small quiet" href={`/launch?style=${s.id}`}>Use this style</Link>
                        {s.author === address && (
                          <button className="btn small quiet" disabled={busy} onClick={() => run({ to: STYLES, data: encodeFunctionData({ abi: stylesAbi, functionName: "setHidden", args: [BigInt(s.id), !s.hidden] }) }, s.hidden ? "Show style" : "Hide style")}>
                            {s.hidden ? "Show" : "Hide"}
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
          </div>
          <Publish busy={busy} run={run} me={address} />
        </div>
      )}
    </div>
  );
}

const hex = (s: string) => (/^#?[0-9a-fA-F]{6}$/.test(s.trim()) ? s.trim().replace("#", "").toLowerCase() : null);

function Publish({ busy, run, me }: { busy: boolean; run: (tx: Tx, label: string) => Promise<boolean>; me: Address | null }) {
  const [name, setName] = useState("");
  const [inks, setInks] = useState(() => [0, 1, 2, 3].map((i) => `#${BUILT_IN[0].palette.slice(2 + i * 6, 8 + i * 6)}`));
  const [form, setForm] = useState(0);
  const [from, setFrom] = useState(4);
  const { open } = useWallet();

  // The contract's own rules: 1 to 32 bytes, no quotes, backslashes or control characters.
  const text = name.trim(), size = new TextEncoder().encode(text).length;
  const nameProblem = !text ? null : size > 32 ? `That is ${size - 32} too long` : /["\\\u0000-\u001f]/.test(text) ? "Leave out quotes and backslashes" : null;
  const colours = inks.map(hex);
  const palette = `0x${colours.map((c) => c ?? "000000").join("")}` as Hex;
  const lost = colours.slice(1).some((c) => c && c === colours[0]);
  const ready = !!text && !nameProblem && colours.every(Boolean);
  const preview = (f: number): Style[] => [{ id: 0, author: STYLES, palette, form: f, hidden: false, name: text }];
  const ink = (i: number, value: string) => setInks((l) => l.map((c, k) => (k === i ? value : c)));

  return (
    <form id="publish" className="card stack" style={{ gap: 20 }} onSubmit={async (e) => {
      e.preventDefault();
      if (!me) return open();
      if (ready && await run({ to: STYLES, data: encodeFunctionData({ abi: stylesAbi, functionName: "publish", args: [text, BigInt(palette), form] }) }, "Publish style")) setName("");
    }}>
      <h2 style={{ fontSize: "1.5rem" }}>Publish a style</h2>
      <div className={css.four}>{[0, 1, 2, 3].map((i) => <Art key={i} seed={look(from + i)} styleId={0} styles={preview(form)} label={i ? "" : "Preview of bonds in this style"} />)}</div>
      <button type="button" className="btn small quiet" onClick={() => setFrom(from + 4)}>Draw four more</button>
      <label className="field" data-bad={!!nameProblem}>
        <span>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!nameProblem} autoComplete="off" />
        <small>{nameProblem ?? "Up to 32 letters. Accents and symbols count as more than one."}</small>
      </label>
      <div className="two">
        {INKS.map((label, i) => (
          <div key={label} className="field" role="group" aria-label={label} data-bad={!colours[i]}>
            <span>{label}</span>
            <div className={css.colour}>
              <input type="color" aria-label={`${label}, colour picker`} value={`#${colours[i] ?? "000000"}`} onChange={(e) => ink(i, e.target.value)} />
              <input aria-label={`${label}, colour code`} value={inks[i]} onChange={(e) => ink(i, e.target.value)} aria-invalid={!colours[i]} spellCheck={false} autoComplete="off" />
            </div>
            {!colours[i] && <small>Use six digits, like #86a8ff</small>}
          </div>
        ))}
      </div>
      {lost && <p className="bad">An ink matches the ground, so those lines will not show.</p>}
      <div className="field" role="group" aria-label="Shape">
        <span>Shape</span>
        <div className="pick looks">
          {FORMS.map((label, f) => (
            <button key={label} type="button" aria-pressed={form === f} onClick={() => setForm(f)}><Art seed={look(from)} styleId={0} styles={preview(f)} size={110} />{label}</button>
          ))}
        </div>
      </div>
      <p className="soft">A published style cannot be edited or deleted. You can hide it later, and coins that use it keep it. You pay only the network&rsquo;s gas.</p>
      <button className="btn glow wide" disabled={!!me && (busy || !ready)}>{me ? "Publish style" : "Connect wallet"}</button>
    </form>
  );
}
