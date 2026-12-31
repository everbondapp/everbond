"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BaseError, createPublicClient, createWalletClient, custom, decodeErrorResult, getAddress, HttpRequestError, isAddressEqual, isHex, parseAbi, TimeoutError, type Address, type EIP1193Provider, type Hex, type PublicClient } from "viem";
import { EXPLORER, reads, robinhood } from "@/lib/chain";
import { short } from "@/lib/format";

type Found = { info: { uuid: string; name: string; icon: string; rdns: string }; provider: EIP1193Provider };
export type Tx = { to: Address; data?: Hex; value?: bigint };
type Note = { text: string; kind: "busy" | "ok" | "bad"; hash?: Hex; stay?: boolean };
type Wallet = {
  address: Address | null; client: PublicClient; open: () => void; leave: () => void;
  /**
   * Changes the account without leaving the page. Connecting again would only bring the same account back, because the
   * wallet remembers it. With `want`, true means that account is the one in use now.
   */
  pick: (want?: Address) => Promise<boolean>;
  /**
   * Checks, signs and waits for one transaction. False means it is not confirmed; the reason is already on screen.
   * `room` turns the gas estimate into the gas limit, for calls whose work can grow before they land.
   */
  send: (tx: Tx, label: string, room?: (estimate: bigint) => bigint) => Promise<Hex | false>;
  /** True from the first check until the outcome is known. Only one transaction can be on its way at a time. */
  sending: boolean;
  say: (note: Note | null) => void;
};

const Ctx = createContext<Wallet | null>(null);
export const useWallet = () => useContext(Ctx)!;
const LAST = "everbond.wallet", ACCOUNT = "everbond.account";
const same = (a: Address | null | undefined, b: Address | null | undefined) => !!a && !!b && isAddressEqual(a, b);

/** What the contracts say when they refuse. A gas estimate only brings back the code of the error, not its name. */
const refusals = parseAbi(["error NothingDue()", "error NotCreator()", "error TransferFailed()", "error BadSettings()", "error BadWords()", "error BadStyle()", "error NotAuthor()", "error AlreadyCalled()", "error NotEthPair()", "error TooLong()", "error WrongValue(uint256)"]);
const WORDS: Record<string, string> = {
  NothingDue: "Nothing is ready to make any more. Someone else may have just made it",
  NotCreator: "This wallet does not run the coin any more",
  TransferFailed: "The receiving wallet did not accept the ETH, so nothing was sent",
  BadSettings: "The contract does not accept these settings",
  BadWords: "The contract does not accept these words",
  BadStyle: "The contract does not accept this style",
  NotAuthor: "Only the wallet that made this style can do that",
  AlreadyCalled: "This wallet already made a call on this coin",
  NotEthPair: "Calls only work on Pons coins that trade against ETH",
  TooLong: "That text is too long for the contract",
  WrongValue: "The launch fee changed a moment ago. Check it and try again",
  Panic: "The numbers changed a moment ago. Check them and try again",
};
/** Everything an error carries, through all its causes. Wallets send anything from an Error to a bare string, or nothing. */
function gather(e: unknown) {
  const texts: string[] = [], codes: unknown[] = [], data: Hex[] = [];
  let silent = false;
  const look = (x: unknown, depth: number) => {
    if (typeof x === "string") { if (isHex(x)) data.push(x); else texts.push(x); return; }
    if (!x || typeof x !== "object" || depth > 8) return;
    const o = x as Record<string, unknown>;
    codes.push(o.code);
    if (x instanceof HttpRequestError || x instanceof TimeoutError) silent = true;
    // viem's full message repeats the request, so its short parts are used instead.
    for (const k of x instanceof BaseError ? ["shortMessage", "details"] : ["message"]) if (typeof o[k] === "string") texts.push(o[k]);
    for (const k of ["cause", "data", "originalError", "error"]) look(o[k], depth + 1);
  };
  look(e, 0);
  return { texts, codes, data, silent };
}
const VAGUE = /unknown rpc error|internal error|invalid parameters|resource not available/i;

/** Why something did not go through, in one plain sentence. Must never throw itself. */
const reason = (e: unknown): string => {
  const { texts, codes, data, silent } = gather(e), all = texts.join(" ");
  if (codes.some((c) => c === 4001 || c === "ACTION_REJECTED") || /reject|denied|declined|cancell?ed/i.test(all)) return "You declined it in your wallet";
  if (codes.includes(-32002)) return "Your wallet already has a request open. Open it and answer there";
  if (/insufficient funds|exceeds the balance/i.test(all)) return "Not enough ETH on Robinhood Chain for this and its gas";
  for (const d of data) {
    try { const said = WORDS[decodeErrorResult({ abi: refusals, data: d }).errorName]; if (said) return said; } catch { /* not one of ours */ }
  }
  if (silent) return "The chain did not answer, so nothing was sent";
  return (texts.find((t) => t && !VAGUE.test(t)) ?? "Something went wrong in your wallet").split("\n")[0];
};

export function WalletProvider({ children }: { children: ReactNode }) {
  const [found, setFound] = useState<Found[]>([]);
  const [active, setActive] = useState<Found | null>(null);
  const [address, setAddress] = useState<Address | null>(null);
  const [note, say] = useState<Note | null>(null);
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<string | null>(null); // shown inside the wallet dialog, which covers the note
  const dialog = useRef<HTMLDialogElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  // The account just picked. A wallet that shares several may still list another one first, before or after it answers.
  const picked = useRef<Address | null>(null);
  const current = useRef<Found | null>(null); // the wallet in use right now, for work that was started before a disconnect
  const use = useCallback((w: Found | null, a: Address | null | undefined) => {
    current.current = w; setActive(w); setAddress(a ? getAddress(a) : null);
    if (w && a) { localStorage.setItem(LAST, w.info.rdns); localStorage.setItem(ACCOUNT, getAddress(a)); }
  }, []);
  const client = useMemo(() => createPublicClient({ chain: robinhood, transport: reads(process.env.NEXT_PUBLIC_RPC_URL) }) as PublicClient, []);

  useEffect(() => {
    const add = (e: Event) => {
      const d = (e as CustomEvent<Found>).detail;
      setFound((l) => (l.some((x) => x.info.uuid === d.info.uuid) ? l : [...l, d]));
    };
    window.addEventListener("eip6963:announceProvider", add);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    const old = setTimeout(() => {
      const provider = (window as { ethereum?: EIP1193Provider }).ethereum;
      if (provider) setFound((l) => (l.length ? l : [{ info: { uuid: "injected", name: "Browser wallet", icon: "", rdns: "injected" }, provider }]));
    }, 400);
    return () => { window.removeEventListener("eip6963:announceProvider", add); clearTimeout(old); };
  }, []);

  // Come back connected, without a prompt, if this wallet still allows it.
  useEffect(() => {
    if (active) return;
    const w = found.find((f) => f.info.rdns === localStorage.getItem(LAST));
    w?.provider.request({ method: "eth_accounts" }).then((a) => {
      if (a[0]) use(w, a.find((x) => getAddress(x) === localStorage.getItem(ACCOUNT)) ?? a[0]);
    }, () => {});
  }, [found, active, use]);

  useEffect(() => {
    if (!active) return;
    const changed = (a: Address[]) => current.current === active && use(active, a.find((x) => same(x, picked.current)) ?? a[0]);
    active.provider.on?.("accountsChanged", changed);
    return () => { active.provider.removeListener?.("accountsChanged", changed); };
  }, [active, use]);

  useEffect(() => {
    if (!note || note.kind === "busy" || note.stay) return;
    const t = setInterval(() => { if (!bar.current?.contains(document.activeElement)) say(null); }, 9000); // stays while someone is on its link
    return () => clearInterval(t);
  }, [note]);

  const connect = async (w: Found) => {
    setRefused(null);
    try {
      const a = await w.provider.request({ method: "eth_requestAccounts" });
      if (!a?.[0]) return setRefused("Your wallet did not share an account. Unlock it, or allow this site, and try again");
      use(w, a[0]); setRefused(null);
      dialog.current?.close();
    } catch (e) { setRefused(reason(e)); }
  };
  const open = useCallback(() => { setRefused(null); if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  const leave = useCallback(() => {
    // Without this the wallet remembers the site, and connecting again silently brings the same account back. Not every wallet can do it.
    current.current?.provider.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }).catch(() => {});
    localStorage.removeItem(LAST); localStorage.removeItem(ACCOUNT); use(null, null);
  }, [use]);

  // A transaction that was sent but never seen in a block. Asked about again before anything new goes out.
  const unsure = useRef<{ hash: Hex; label: string; from: Address; nonce?: number } | null>(null);
  const inFlight = useRef(false);
  const send = useCallback(async (tx: Tx, label: string, room = (estimate: bigint) => estimate * 13n / 10n) => {
    if (!active || !address) { open(); return false; }
    if (inFlight.current) { say({ kind: "busy", text: "Your wallet still has a request open. Answer it there first, or reload this page if your wallet shows nothing" }); return false; }
    inFlight.current = true; setSending(true);
    let hash: Hex | undefined;
    try {
      if (unsure.current) {
        const { hash: old, label: was, from, nonce } = unsure.current;
        say({ kind: "busy", text: `Checking your earlier transaction first`, hash: old });
        const found = await client.getTransactionReceipt({ hash: old }).catch(() => null);
        // A nonce that is used up without this hash means the wallet sent something else in its place, often the same thing with more gas.
        const replaced = !found && nonce !== undefined && (await client.getTransactionCount({ address: from }).catch(() => 0)) > nonce;
        unsure.current = null;
        if (!found || found.status === "success") {
          say({ kind: "bad", stay: true, hash: replaced ? undefined : old, text: found ? `${was} already went through a moment ago, so nothing new was sent.`
            : replaced ? `${was} was replaced in your wallet and may have gone through. Check your wallet's activity first, and only press again if you want to send another one.`
            : `${was} may still go through. Look at it first, and only press again if you want to send another one.` });
          return false;
        }
      }
      const wallet = createWalletClient({ account: address, chain: robinhood, transport: custom(active.provider) });
      if ((await wallet.getChainId()) !== robinhood.id) {
        say({ kind: "busy", text: "Switch to Robinhood Chain in your wallet" });
        await wallet.switchChain({ id: robinhood.id }).catch(async (e) => {
          if (/declined/.test(reason(e))) throw e;
          await wallet.addChain({ chain: robinhood });
          await wallet.switchChain({ id: robinhood.id });
        });
      }
      say({ kind: "busy", text: `${label}: checking` });
      // A bond's name depends on the block it lands in, so its gas can differ from the estimate.
      const gas = room(await client.estimateGas({ account: address, ...tx }));
      say({ kind: "busy", text: `${label}: confirm in your wallet` });
      hash = await wallet.sendTransaction({ ...tx, gas });
      say({ kind: "busy", text: `${label}: waiting for the chain`, hash });
      let gone = false; // cancelled, or swapped for something else. A plain speed-up still counts as this transaction.
      const watch = () => client.waitForTransactionReceipt({ hash: hash!, timeout: 60_000, onReplaced: (r) => { gone = r.reason !== "repriced"; } });
      let receipt = null;
      for (let i = 0; i < 4 && !receipt; i++) receipt = await watch().catch(() => new Promise<null>((r) => setTimeout(r, 2500, null)));
      if (!receipt) { // it is out there, so this must never read as a failure
        unsure.current = { hash, label, from: address, nonce: (await client.getTransaction({ hash }).catch(() => null))?.nonce };
        say({ kind: "bad", stay: true, hash, text: `${label}: sent, but not confirmed yet. Look at the transaction before you try again.` });
        return false;
      }
      hash = receipt.transactionHash;
      if (gone) { say({ kind: "bad", text: `${label}: cancelled or replaced in your wallet. The link shows what went out instead`, hash }); return false; }
      if (receipt.status !== "success") { say({ kind: "bad", text: `${label}: the transaction failed on-chain`, hash }); return false; }
      say({ kind: "ok", text: `${label}: done`, hash });
      return hash;
    } catch (e) {
      say({ kind: "bad", text: `${label}: ${reason(e)}`, hash });
      return false;
    } finally { inFlight.current = false; setSending(false); }
  }, [active, address, client, open]);

  const pick = useCallback(async (want?: Address) => {
    if (!active) { open(); return false; }
    if (inFlight.current) return false;
    inFlight.current = true; setSending(true);
    dialog.current?.close();
    const list = () => active.provider.request({ method: "eth_accounts" });
    // Someone can disconnect, or connect another wallet, while this one is still asking. Its answer no longer counts then.
    const gone = () => { if (current.current === active) return false; say(null); return true; };
    try {
      const had = await list();
      let now = had;
      if (!want || !had.some((x) => same(x, want))) {
        // Wallets preselect the account that is already connected. Naming the one we want makes MetaMask tick it as well,
        // or say straight away that it does not have it. Wallets that do not know this field leave it out.
        say({ kind: "busy", text: want ? `Confirm in your wallet, with ${short(want)} ticked in its account list. If your wallet shows nothing, reload this page`
          : "In your wallet, open the account list, tick the account you want and confirm. If your wallet shows nothing, reload this page" });
        await active.provider.request({ method: "wallet_requestPermissions", params: [{ eth_accounts: want ? { caveats: [{ type: "restrictReturnedAccounts", value: [want] }] } : {} }] });
        now = await list();
      }
      if (gone()) return false;
      const next = now.find((x) => same(x, want)) ?? now.find((x) => !had.some((y) => same(x, y))) ?? (want ? now.find((x) => same(x, address)) : now.find((x) => !same(x, address))) ?? now[0];
      if (!next) { use(active, null); say({ kind: "bad", text: "Your wallet did not share an account" }); return false; }
      picked.current = next; setTimeout(() => { picked.current = null; }, 2000);
      use(active, next);
      const name = short(getAddress(next));
      if (want && !same(next, want)) {
        say({ kind: "bad", stay: true, text: `Your wallet shares ${name}, not ${short(want)}. Try again and tick ${short(want)} in its account list, or change to it inside the wallet. If it is not in this wallet, open this page in the browser or wallet app that has it` });
        return false;
      }
      if (!want && same(next, address)) { say({ kind: "bad", text: `Still using ${name}. Try again and tick another account in your wallet's list` }); return false; }
      // The page sends from the picked account even when the wallet itself still has another one selected, and wallets point that out.
      say({ kind: "ok", text: same(now[0], next) ? `Using ${name} now` : `Using ${name} now. Your wallet may say that another account is selected. Check that each request shows ${name}` });
      return true;
    } catch (e) {
      if (gone()) return false;
      const { codes, texts } = gather(e);
      const all = texts.join(" ");
      if (want && /account value\(s\).*not supported by the wallet/i.test(all)) {
        say({ kind: "bad", stay: true, text: `${short(want)} is not in this wallet. Open this page in the browser or wallet app that has it` });
        return false;
      }
      const unable = !codes.includes(-32002) && (codes.some((c) => c === -32601 || c === 4200) || /not supported|unsupported|does not exist|not implemented/i.test(all));
      say({ kind: "bad", text: unable ? "This wallet cannot show its accounts from here. Change the account inside the wallet itself" : reason(e) });
      return false;
    } finally { inFlight.current = false; setSending(false); }
  }, [active, address, open, use]);

  const value = useMemo(() => ({ address, client, open, leave, pick, send, sending, say }), [address, client, open, leave, pick, send, sending]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <dialog ref={dialog} className="sheet" aria-labelledby="wallet-h" onClick={(e) => { if (e.target === dialog.current) dialog.current?.close(); }}>
        {address ? <div className="sheet-in">
          <h2 id="wallet-h">Your wallet</h2>
          <p style={{ overflowWrap: "anywhere" }}>{address}</p>
          <button className="btn" disabled={sending} onClick={() => pick()}>Use another account</button>
          <button className="btn quiet" onClick={() => { dialog.current?.close(); leave(); }}>Disconnect</button>
          <button className="btn quiet" onClick={() => dialog.current?.close()}>Close</button>
        </div> : <div className="sheet-in">
          <h2 id="wallet-h">Choose a wallet</h2>
          {found.map((w) => (
            <button key={w.info.uuid} className="wallet" onClick={() => connect(w)}>
              {w.info.icon.startsWith("data:image/") ? <img src={w.info.icon} alt="" width={28} height={28} /> : <span className="wallet-dot" />}
              {w.info.name}
            </button>
          ))}
          {!found.length && <p className="soft">No wallet found in this browser. Install one that supports Ethereum networks, or open this page in your wallet app&rsquo;s browser.</p>}
          <p className="bad" role="alert" hidden={!refused}>{refused}</p>
          <button className="btn quiet" onClick={() => dialog.current?.close()}>Close</button>
        </div>}
      </dialog>
      <div ref={bar} className={`note ${note?.kind ?? ""}`} role="status" data-on={!!note}>
        {note && <><span>{note.text}</span>{note.hash && <a href={`${EXPLORER}/tx/${note.hash}`} target="_blank" rel="noreferrer">View</a>}
          {note.kind !== "busy" && <button aria-label="Dismiss" onClick={() => say(null)}>×</button>}</>}
      </div>
    </Ctx.Provider>
  );
}

export function WalletButton() {
  const { address, open } = useWallet();
  return <button className={`btn small ${address ? "quiet" : ""}`} onClick={open} aria-label={address ? `Your wallet, ${short(address)}` : undefined}>{address ? short(address) : "Connect"}</button>;
}
