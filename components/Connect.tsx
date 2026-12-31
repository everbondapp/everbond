"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BaseError, ContractFunctionRevertedError, encodeFunctionData, formatEther, getAddress, getContractAddress, isAddress, isAddressEqual, parseEther, sliceHex, type Address, type Hex } from "viem";
import { adopterAbi, vaultAbi } from "@/lib/abi";
import { ADOPTER, CREATE2_DEPLOYER, PONS_ESCROW, PONS_FACTORY } from "@/lib/addresses";
import { escrowAbi, EXPLORER, ponsAbi, tokenAbi, ZERO } from "@/lib/chain";
import { eth, ethText, short } from "@/lib/format";
import { FIRST, SECOND } from "./Launch";
import { Empty, Oops, useApi } from "./ui";
import { useWallet } from "./wallet";
import s from "./Launch.module.css";

/** Everything but the share can be changed later under My coins. */
const TIMES = [
  { name: "Every 10 minutes", text: "A bond comes due every ten minutes, when the budget can pay for it.", mode: 0, gap: 600, feeStep: 0n },
  { name: "Every hour", text: "A bond comes due every hour, when the budget can pay for it.", mode: 0, gap: 3600, feeStep: 0n },
  { name: "With the trading", text: "A bond for every 0.005 ETH the coin earns in creator fees.", mode: 1, gap: 60, feeStep: parseEther("0.005") },
] as const;
const SPEND = parseEther("0.002");
const settingsFor = (t: (typeof TIMES)[number]) => ({
  mode: t.mode, paused: false, gap: t.gap, endGap: 0, quiet: 0, feeStep: t.feeStep, tickStep: 0, spend: SPEND, reserve: 0n, maxBonds: 0, dailyCap: 0, poolFee: 3000, styleId: 0,
});

type State = {
  symbol: string; known: boolean; recipient: Address; live: boolean; connected: boolean;
  /** Fees Pons already put aside for the wallet that gets them now. Null when the chain did not say. */
  waiting: bigint | null;
  /** A contract gets the fees, so no wallet can be switched to it. */
  byContract: boolean;
  vault: { address: Address; creator: Address; shareBps: number; ours: boolean } | null;
};
const abi = [...adopterAbi, ...vaultAbi.filter((x) => x.type === "error")] as const;
const Where = ({ address }: { address: Address }) => <a className={`link ${s.addr}`} href={`${EXPLORER}/address/${address}`} target="_blank" rel="noreferrer nofollow">{address}</a>;

/** 0xef0100 marks an ordinary wallet that borrows a contract's code. */
const isContract = (code: Hex | null | undefined) => !!code && code !== "0x" && !code.startsWith("0xef0100");

const why = (e: unknown) => {
  const revert = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null : null;
  if (revert?.data?.errorName === "NotFeeRecipient") return "this wallet does not receive the coin's creator fees. Nothing was sent.";
  if (revert) return `the chain would refuse this${revert.data ? ` (${revert.data.errorName})` : ""}. Nothing was sent.`;
  return "the chain did not answer. Nothing was sent. Try again in a moment.";
};

export function Connect({ coin }: { coin: Address | null }) {
  const { address, client, open, pick, send, sending, say } = useWallet();
  const [state, setState] = useState<State | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [share, setShare] = useState(50);
  const [time, setTime] = useState(0);
  const [sure, setSure] = useState(false);
  const [other, setOther] = useState("");
  const [mineToo, setMineToo] = useState(false);

  const read = useCallback(async (): Promise<State | null> => {
    if (!coin) return null;
    const a = { address: ADOPTER, abi: adopterAbi } as const;
    const [launch, code, symbol] = await Promise.all([
      client.readContract({ address: PONS_FACTORY, abi: ponsAbi, functionName: "getLaunchedToken", args: [coin] }),
      client.getCode({ address: ADOPTER }),
      client.readContract({ address: coin, abi: tokenAbi, functionName: "symbol" }).catch(() => ""),
    ]);
    const live = !!code && code !== "0x";
    const [at, waiting, held] = await Promise.all([
      live ? client.readContract({ ...a, functionName: "vaultOf", args: [coin] }) : ZERO,
      client.readContract({ address: PONS_ESCROW, abi: escrowAbi, functionName: "balanceOf", args: [launch.creatorFeeRecipient] }).catch(() => null),
      client.getCode({ address: launch.creatorFeeRecipient }).catch(() => null),
    ]);
    const base = { symbol: symbol.trim() || "this coin", known: launch.exists && launch.pairToken === ZERO, recipient: launch.creatorFeeRecipient, live, waiting, byContract: isContract(held) };
    if (at === ZERO) return { ...base, connected: false, vault: null };
    const v = { address: at, abi: vaultAbi } as const;
    const [creator, shareBps, factory, of] = await Promise.all([
      client.readContract({ ...v, functionName: "creator" }), client.readContract({ ...v, functionName: "shareBps" }),
      client.readContract({ ...v, functionName: "factory" }), client.readContract({ ...v, functionName: "coin" }),
    ]);
    return { ...base, connected: isAddressEqual(launch.creatorFeeRecipient, at), vault: { address: at, creator, shareBps, ours: isAddressEqual(factory, ADOPTER) && isAddressEqual(of, coin) } };
  }, [client, coin]);
  const check = useCallback(async () => {
    try { setState(await read()); setFailed(false); } catch { setFailed(true); }
  }, [read]);
  useEffect(() => { check(); }, [check]);

  const files = useApi<{ name: string; address: Address; data: Hex }[]>(state && !state.live ? "/deployment.json" : null);

  /** Runs one step: read the chain again, simulate, and only then ask the wallet. */
  const step = async (label: string, work: (now: State) => Promise<{ to: Address; data: Hex } | string>) => {
    if (!address) return open();
    setBusy(true);
    try {
      const now = await read();
      if (!now) return;
      setState(now);
      const tx = await work(now);
      if (typeof tx === "string") return say({ kind: "bad", text: `${label}: ${tx}` });
      if (await send(tx, label)) await check();
    } catch (e) { console.error(e); say({ kind: "bad", text: `${label}: ${why(e)}` }); } finally { setBusy(false); }
  };

  const deploy = () => step("Put the contract on-chain", async (now) => {
    if (now.live) return "it is already there.";
    const file = files.data?.find((f) => f.name === "EverbondAdopter");
    if (!file) return "the contract code has not loaded yet. Try again in a moment.";
    const at = getContractAddress({ opcode: "CREATE2", from: CREATE2_DEPLOYER, salt: sliceHex(file.data, 0, 32), bytecode: sliceHex(file.data, 32) });
    return isAddressEqual(at, ADOPTER) ? { to: CREATE2_DEPLOYER, data: file.data } : "the code does not match the fixed address, so nothing was sent.";
  });

  const make = () => step("Make the vault", async () => {
    const args = [coin!, share * 100, settingsFor(TIMES[time]), FIRST, SECOND] as const;
    await client.simulateContract({ account: address!, address: ADOPTER, abi, functionName: "adopt", args });
    return { to: ADOPTER, data: encodeFunctionData({ abi: adopterAbi, functionName: "adopt", args }) };
  });

  const hand = () => step("Send the fees to the vault", async (now) => {
    if (now.connected) return "they already go there.";
    if (!now.vault?.ours || !isAddressEqual(now.vault.creator, address!)) return "the vault does not belong to this wallet, so nothing was sent.";
    if (state?.vault && !isAddressEqual(state.vault.address, now.vault.address)) return "the vault changed since you read this page. Look at it again first.";
    const args = [coin!, now.vault.address] as const;
    await client.simulateContract({ account: address!, address: PONS_FACTORY, abi: ponsAbi, functionName: "transferCreatorFeeRecipient", args });
    return { to: PONS_FACTORY, data: encodeFunctionData({ abi: ponsAbi, functionName: "transferCreatorFeeRecipient", args }) };
  });

  const claim = () => step("Claim the earlier fees", async () => {
    await client.simulateContract({ account: address!, address: PONS_ESCROW, abi: escrowAbi, functionName: "claim" });
    return { to: PONS_ESCROW, data: encodeFunctionData({ abi: escrowAbi, functionName: "claim" }) };
  });

  // isAddress also checks the capital letters, which catches most slips in a copied address.
  const next = isAddress(other.trim()) ? getAddress(other.trim()) : null;
  const move = () => step("Change the fee wallet", async (now) => {
    if (!next) return "that is not a full address. Nothing was sent.";
    if (!isAddressEqual(now.recipient, address!)) return `only ${short(now.recipient)} can do this. Nothing was sent.`;
    if (isAddressEqual(next, now.recipient)) return "that wallet already gets the fees. Nothing was sent.";
    const code = await client.getCode({ address: next });
    if (next === ZERO || isContract(code)) return "that address is a contract or empty, and fees sent there could be stuck. Use an ordinary wallet. Nothing was sent.";
    const args = [coin!, next] as const;
    await client.simulateContract({ account: address!, address: PONS_FACTORY, abi: ponsAbi, functionName: "transferCreatorFeeRecipient", args });
    return { to: PONS_FACTORY, data: encodeFunctionData({ abi: ponsAbi, functionName: "transferCreatorFeeRecipient", args }) };
  });

  const head = (
    <header className="page-head">
      <h1>Give {state && state.known ? state.symbol : "a coin"} a vault</h1>
      <p>For a coin that was launched on Pons without Everbond. Its creator fees move to a vault, and a share of them keeps making bonds from then on.</p>
    </header>
  );
  if (!coin) return <>{head}<Empty title="No coin picked">Open this page from the coin you launched.</Empty></>;
  if (!state) return <>{head}{failed ? <Oops text="Robinhood Chain did not answer." retry={check} /> : <div className="wait" aria-busy="true" aria-label="Loading" />}</>;
  if (!state.known) return <>{head}<Empty title="Not a coin this works for">Pons does not know a coin at this address that is paired with ETH.</Empty></>;

  const { vault, live, connected, symbol, waiting } = state;
  const mine = !!address && isAddressEqual(state.recipient, address);
  const off = busy || sending;
  const connectFirst = !address;
  const wrong = !!address && !mine;
  /** Takes the place of a button this wallet cannot use. It goes away once the switch worked, so the heading gets the focus. */
  const swap = (look: "glow" | "quiet", heading: string) => state.byContract ? <p className="soft">A contract gets these fees, so this has to be sent from that contract.</p>
    : <button className={`btn small ${look}`} disabled={off} onClick={async () => { if (await pick(state.recipient)) document.getElementById(heading)?.focus({ preventScroll: true }); }}>Switch to {short(state.recipient)}</button>;

  return (
    <>
      {head}
      <div className="split">
        <div className={s.chain}>
          <section className={s.part} data-done={live}>
            <h2>The contract</h2>
            <p className="soft">It makes vaults for coins that already exist. It has no owner and takes no fee. Any wallet can put it on-chain, once, for everyone.</p>
            <p><Where address={ADOPTER} /></p>
            {live ? <p className="good" role="status">On-chain</p>
              : <div><button className="btn small glow" disabled={off} onClick={deploy}>{connectFirst ? "Connect wallet" : "Put it on-chain"}</button></div>}
          </section>

          <section className={s.part} data-done={!!vault}>
            <h2 id="vault-h" tabIndex={-1}>The vault</h2>
            {connected ? <p className="soft">{vault!.shareBps / 100}% of the creator fees make bonds. The rest goes to the creator.</p> : (
              <>
                <div className="field">
                  <span><label htmlFor="share">Share of creator fees that makes bonds: {share}%</label></span>
                  <input id="share" type="range" min={10} max={100} step={5} value={share} onChange={(e) => setShare(Number(e.target.value))} />
                  <small>{share === 100 ? "All creator fees go to bonds. You keep none." : `The other ${100 - share}% stays yours, and the vault pays it out to your wallet.`} The share can never be changed once the vault is connected.</small>
                </div>
                <div className="pick" role="group" aria-label="When a bond is due">
                  {TIMES.map((t, i) => <button type="button" key={t.name} aria-pressed={i === time} onClick={() => setTime(i)}><b>{t.name}</b><small>{t.text}</small></button>)}
                </div>
                <p className="soft">Each bond can use up to {formatEther(SPEND)} ETH, and at most half of that buys {symbol}. You can change the timing, the spend, the names and the style later under <Link className="link" href="/mine">My coins</Link>.</p>
                {vault && <p>A vault with a {vault.shareBps / 100}% share is ready: <Where address={vault.address} />. Until it is connected you can replace it.</p>}
                {wrong && <p className="bad">Only {short(state.recipient)} can make the vault, because it gets the creator fees now. You are connected as {short(address)}.</p>}
                <div>{wrong ? swap("glow", "vault-h") : <button className={`btn small ${vault ? "quiet" : "glow"}`} disabled={off || !live} onClick={make}>{connectFirst ? "Connect wallet" : vault ? "Make another instead" : "Make the vault"}</button>}</div>
              </>
            )}
          </section>

          <section className={s.part} data-done={connected}>
            <h2>The fees</h2>
            {connected ? <><p className="good" role="status">Creator fees of {symbol} go to its vault.</p><div><Link className="btn glow" href={`/coin/${coin}`}>Open {symbol}</Link></div></> : (
              <>
                <p className="soft">This tells Pons to pay the coin&rsquo;s creator fees to the vault. Fees that Pons already put aside for your wallet stay yours to claim there.</p>
                <label className={s.check}>
                  <input type="checkbox" checked={sure} disabled={!vault} onChange={(e) => setSure(e.target.checked)} />
                  <span><b>I know this cannot be undone</b><small>{vault ? `${vault.shareBps / 100}% of all future creator fees will go to bonds for good. Neither I nor Everbond can take the fees back out of the vault or fix its code.` : "Make the vault first."}</small></span>
                </label>
                <div><button className="btn small glow" disabled={off || !vault || (!!address && (!mine || !sure))} onClick={hand}>{connectFirst ? "Connect wallet" : "Send the fees to the vault"}</button></div>
              </>
            )}
          </section>
        </div>

        <aside className="card sticky stack" aria-label="Status">
          <h3 id="status-h" tabIndex={-1}>{connected ? "Connected" : "Not connected yet"}</h3>
          <dl className="dl">
            <div><dt>Coin</dt><dd>{symbol}</dd></div>
            <div><dt>Gets the creator fees now</dt><dd><a className="link" href={`${EXPLORER}/address/${state.recipient}`} target="_blank" rel="noreferrer nofollow">{short(state.recipient)}</a></dd></div>
          </dl>
          {!connected && wrong && (
            <>
              <p className="bad" role="status">Your wallet is {short(address)}. Only {short(state.recipient)} can do the last two steps.</p>
              <div>{swap("quiet", "status-h")}</div>
              {!state.byContract && <p className="soft">In your wallet, open the account list and tick {short(state.recipient)}. If it is not there, open this page in the browser or wallet app that has it.</p>}
            </>
          )}
          <p className="soft">Nobody outside the project has audited these contracts. Read <Link className="link" href="/risks">what can go wrong</Link> first.</p>
          <button className="btn small quiet" onClick={check}>Check again</button>
        </aside>
      </div>

      {!connected && (
        <section className={`stack ${s.after} ${s.other}`} id="wallet">
          <h2 id="other-h" tabIndex={-1}>Use another wallet instead</h2>
          <p className="soft">{short(state.recipient)} gets the creator fees of {symbol} now. It can hand them to another wallet, and that wallet can then make the vault. This works at once. After that, only the new wallet or Pons can change it again.</p>
          {!!waiting && (
            <>
              <p>{ethText(eth(waiting))} of earlier fees is waiting for {short(state.recipient)} on Pons. It does not move along, so claim it first.</p>
              <div><button className="btn small quiet" disabled={off || (!!address && !mine)} onClick={claim}>{connectFirst ? "Connect wallet" : "Claim the earlier fees"}</button></div>
            </>
          )}
          <label className="field" data-bad={!!other.trim() && !next}>
            <span>New wallet for the fees</span>
            <input value={other} onChange={(e) => { setOther(e.target.value); setMineToo(false); }} placeholder="0x…" autoComplete="off" autoCapitalize="none" spellCheck={false} />
            <small>{other.trim() && !next ? "This is not a full address. Copy it from the wallet itself." : "Paste the whole address. An ordinary wallet, not a contract or an exchange."}</small>
          </label>
          {next && (
            <label className={s.check}>
              <input type="checkbox" checked={mineToo} onChange={(e) => setMineToo(e.target.checked)} />
              <span><b>I can sign with this wallet</b><small className={s.addr}>{next} gets all creator fees from now on. If nobody can sign with it, they are lost.</small></span>
            </label>
          )}
          {wrong && !state.byContract && <p className="soft">Your wallet is {short(address)}. Switch to {short(state.recipient)} to do this.</p>}
          <div>{wrong ? swap("quiet", "other-h") : <button className="btn small glow" disabled={off || (!!address && (!next || !mineToo))} onClick={move}>{connectFirst ? "Connect wallet" : "Change the fee wallet"}</button>}</div>
        </section>
      )}
    </>
  );
}
