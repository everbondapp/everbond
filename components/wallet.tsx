"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BaseError, createPublicClient, createWalletClient, custom, decodeErrorResult, getAddress, HttpRequestError, isHex, parseAbi, TimeoutError, type Address, type EIP1193Provider, type Hex, type PublicClient } from "viem";
import { EXPLORER, reads, robinhood } from "@/lib/chain";
import { short } from "@/lib/format";

type Found = { info: { uuid: string; name: string; icon: string; rdns: string }; provider: EIP1193Provider };
export type Tx = { to: Address; data?: Hex; value?: bigint };
type Note = { text: string; kind: "busy" | "ok" | "bad"; hash?: Hex; stay?: boolean };
type Wallet = {
  address: Address | null; client: PublicClient; open: () => void; leave: () => void;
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
const LAST = "everbond.wallet";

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
  if (codes.includes(-32002) && /already|pending/i.test(all)) return "Your wallet already has a request open. Open it and answer there";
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
    w?.provider.request({ method: "eth_accounts" }).then((a) => { if (a[0]) { setActive(w); setAddress(getAddress(a[0])); } }, () => {});
  }, [found, active]);

  useEffect(() => {
    if (!active) return;
    const changed = (a: Address[]) => setAddress(a[0] ? getAddress(a[0]) : null);
    active.provider.on?.("accountsChanged", changed);
    return () => { active.provider.removeListener?.("accountsChanged", changed); };
  }, [active]);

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
      setActive(w); setAddress(getAddress(a[0])); setRefused(null);
      localStorage.setItem(LAST, w.info.rdns);
      dialog.current?.close();
    } catch (e) { setRefused(reason(e)); }
  };
  const open = useCallback(() => { setRefused(null); if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  const leave = useCallback(() => { localStorage.removeItem(LAST); setActive(null); setAddress(null); }, []);

  // A transaction that was sent but never seen in a block. Asked about again before anything new goes out.
  const unsure = useRef<{ hash: Hex; label: string; from: Address; nonce?: number } | null>(null);
  const inFlight = useRef(false);
  const send = useCallback(async (tx: Tx, label: string, room = (estimate: bigint) => estimate * 13n / 10n) => {
    if (!active || !address) { open(); return false; }
    if (inFlight.current) { say({ kind: "busy", text: "Another transaction is still open. Answer it in your wallet first, or reload this page if your wallet shows nothing" }); return false; }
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

  const value = useMemo(() => ({ address, client, open, leave, send, sending, say }), [address, client, open, leave, send, sending]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <dialog ref={dialog} className="sheet" aria-labelledby="wallet-h" onClick={(e) => { if (e.target === dialog.current) dialog.current?.close(); }}>
        {address ? <div className="sheet-in">
          <h2 id="wallet-h">Your wallet</h2>
          <p style={{ overflowWrap: "anywhere" }}>{address}</p>
          <button className="btn" onClick={() => { dialog.current?.close(); leave(); }}>Disconnect</button>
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
