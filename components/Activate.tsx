"use client";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { formatEther, getContractAddress, isAddressEqual, sliceHex, type Address, type Hex } from "viem";
import { BOARD, CREATE2_DEPLOYER, FACTORY, POOL_MANAGER, PONS_ESCROW, PONS_FACTORY, STYLES } from "@/lib/addresses";
import { EXPLORER } from "@/lib/chain";
import { ethText, usd } from "@/lib/format";
import type { Home } from "@/lib/types";
import { Oops, useApi } from "./ui";
import { useWallet } from "./wallet";
import s from "./Launch.module.css";

/** In the order they have to go on-chain. `file` is the name in /deployment.json. */
const PARTS = [
  { file: "EverbondStyles", title: "Styles", address: STYLES, text: "Holds the styles bonds are drawn in, and draws every bond's picture on-chain. Anyone can add a style." },
  { file: "EverbondFactory", title: "Factory", address: FACTORY, text: "Launches a coin through Pons and gives it a vault of its own. The vault receives the coin's creator fees and makes its bonds. The factory takes no fee." },
  { file: "EverbondBoard", title: "Board", address: BOARD, text: "Keeps profiles, follows and calls. A call stores the coin's pool price at that moment and can never be edited." },
] as const;
const RELIES_ON = [["Pons factory", PONS_FACTORY], ["Pons fee escrow", PONS_ESCROW], ["Uniswap v4 pool manager", POOL_MANAGER], ["CREATE2 deployer", CREATE2_DEPLOYER]] as const;

type File = { name: string; address: Address; data: Hex };
type Live = Partial<Record<Address, boolean>>;

/** The address the deployer will give this code. The first 32 bytes are the salt, the rest is the contract. */
const landsAt = (data: Hex) => getContractAddress({ opcode: "CREATE2", from: CREATE2_DEPLOYER, salt: sliceHex(data, 0, 32), bytecode: sliceHex(data, 32) });
const onChain = (code: Hex | undefined) => !!code && code !== "0x";

const Where = ({ address }: { address: Address }) => <a className={`link ${s.addr}`} href={`${EXPLORER}/address/${address}`} target="_blank" rel="noreferrer nofollow">{address}</a>;
const Code = ({ address, children }: { address: Address; children: ReactNode }) => <a className="link" href={`${EXPLORER}/address/${address}?tab=contract`} target="_blank" rel="noreferrer nofollow">{children}</a>;
/** The factory creates this one contract in its constructor, and every vault points to it. */
const VAULT_CODE = getContractAddress({ from: FACTORY, nonce: 1n });

export function Activate() {
  const { address, client, open, send, say } = useWallet();
  const home = useApi<Home>("/api/home");
  const [live, setLive] = useState<Live | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<Address | null>(null);
  const [cost, setCost] = useState<Partial<Record<Address, bigint | "unknown">>>({});

  const check = useCallback(async () => {
    try {
      const code = await Promise.all(PARTS.map((p) => client.getCode({ address: p.address })));
      setLive(Object.fromEntries(PARTS.map((p, i) => [p.address, onChain(code[i])])));
      setFailed(false);
    } catch { setFailed(true); }
  }, [client]);
  useEffect(() => { check(); }, [check]);

  // One node can be behind, so a contract is missing only when the site's own check agrees.
  const there = (p: (typeof PARTS)[number]) => live?.[p.address] || (home.data ? !home.data.missing.includes(p.title.toLowerCase()) : live?.[p.address]);
  const missing = live ? PARTS.filter((p) => !there(p)) : [];
  const next = missing[0];
  const files = useApi<File[]>(missing.length ? "/deployment.json" : null);

  // What each missing contract would cost to send right now.
  const plan = files.data;
  useEffect(() => {
    if (!plan || !live) return;
    let gone = false;
    (async () => {
      const price = await client.getGasPrice().catch(() => null);
      for (const part of PARTS.filter((p) => !live[p.address])) {
        const file = plan.find((x) => x.name === part.file);
        const gas = file && price !== null ? await client.estimateGas({ to: CREATE2_DEPLOYER, data: file.data }).catch(() => null) : null;
        if (gone) return;
        setCost((old) => ({ ...old, [part.address]: gas !== null && price !== null ? gas * price : "unknown" }));
      }
    })();
    return () => { gone = true; };
  }, [plan, live, client]);

  const deploy = async (part: (typeof PARTS)[number]) => {
    if (!address) { open(); return; }
    const label = `Deploy ${part.title.toLowerCase()}`;
    const stop = (text: string) => say({ kind: "bad", text: `${label}: ${text}` });
    setBusy(part.address);
    try {
      const file = plan?.find((x) => x.name === part.file);
      if (!file) return stop("the contract code has not loaded yet. Try again in a moment.");
      if (!isAddressEqual(landsAt(file.data), part.address)) return stop("the code does not match the fixed address, so nothing was sent.");
      const [there, deployer] = await Promise.all([client.getCode({ address: part.address }), client.getCode({ address: CREATE2_DEPLOYER })]);
      if (onChain(there)) { say({ kind: "ok", text: `${part.title} is already on-chain` }); await check(); return; }
      if (!onChain(deployer)) return stop("the CREATE2 deployer is not on this network, so nothing was sent.");
      if (await send({ to: CREATE2_DEPLOYER, data: file.data }, label)) { await check(); home.reload(); }
    } catch (e) {
      console.error(e);
      stop("the chain did not answer. Nothing was sent. Try again in a moment.");
    } finally { setBusy(null); }
  };

  const price = (part: Address) => {
    const c = cost[part];
    if (c === undefined) return "Estimating the gas cost";
    if (c === "unknown") return "The gas cost could not be estimated. Your wallet will show it before you confirm.";
    const eth = Number(formatEther(c));
    return `Gas is about ${ethText(eth)}${home.data ? ` (${usd(eth * home.data.ethUsd)})` : ""} at the current price.`;
  };

  return (
    <>
      <header className="page-head">
        <h1>Contracts</h1>
        <p>Everbond is three contracts on Robinhood Chain. Each has one fixed address, worked out from its own code, so different code could never sit there.</p>
      </header>

      <div className="split">
        {failed && !live
          ? <Oops text="Robinhood Chain did not answer, so their status is not known." retry={check} />
          : (
            <div className={s.chain}>
              {PARTS.map((part) => {
                const up = there(part);
                return (
                  <section key={part.file} className={s.part} data-done={up === true}>
                    <div className={s.title}><h2>{part.title}</h2><span className={up ? "good" : "soft"} role="status">{up === undefined ? "Checking" : up ? "On-chain" : "Not on-chain yet"}</span></div>
                    <p className="soft">{part.text}</p>
                    <p><Where address={part.address} /></p>
                    {up && <p><Code address={part.address}>Read its code</Code></p>}
                    {up === false && (
                      <div className="stack" style={{ justifyItems: "start" }}>
                        <p className="soft">{price(part.address)}</p>
                        {part === next
                          ? <button className="btn small glow" disabled={!!busy || (!!address && !plan)} onClick={() => deploy(part)}>{busy === part.address ? "Deploying" : address ? `Deploy ${part.title.toLowerCase()}` : "Connect wallet"}</button>
                          : <p className="soft">Deploy {next.title.toLowerCase()} first.</p>}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}

        <aside className="card sticky stack" aria-label="Status">
          {live
            ? <h3>{missing.length ? `${PARTS.length - missing.length} of ${PARTS.length} on-chain` : "All three are on-chain"}</h3>
            : <h3>{failed ? "Status not known" : "Checking the chain"}</h3>}
          {files.error && <p className="bad" role="status">The contract code did not load. <button className="link" onClick={files.reload}>Try again</button></p>}
          {live && !missing.length
            ? <><p className="soft">Launching is open to everyone.</p><Link className="btn glow wide" href="/launch">Launch a coin</Link></>
            : live && <p className="soft">Any wallet can deploy the missing ones, in order. It pays the gas and gets no special rights.</p>}
          {live && <button className="btn small quiet" onClick={check}>Check again</button>}
        </aside>
      </div>

      <div className={`prose ${s.after}`}>
        <h2>Who controls them</h2>
        <p>Nobody. They have no owner, no admin key, no pause switch and no upgrade path. The wallet that deployed them has no rights over them. A coin&rsquo;s creator controls the settings of that coin&rsquo;s vault, but cannot withdraw the budget that came from fees or move the liquidity locked in bonds.</p>
        <h2>Read the code</h2>
        <p>The source of all three is published on Blockscout, and so is <Code address={VAULT_CODE}>the vault code</Code> that every coin&rsquo;s vault runs. Compiled with the settings shown there, it gives the same code that is on-chain.</p>
        <h2>No outside audit</h2>
        <p>Nobody outside the project has audited these contracts. A mistake in them could lose money, and nobody could patch it. Only use what you can afford to lose.</p>
        {missing.length > 0
          ? <><h2>How deploying works</h2><p>The code goes to a public deployer contract that puts it at an address calculated from the code itself. Before asking your wallet, this page repeats that calculation and stops if the result is not the address shown above.</p></>
          : <><h2>How they were deployed</h2><p>The code went to a public deployer contract, which put it at an address calculated from the code itself. Anyone can repeat that calculation to check that an address belongs to the code.</p></>}
        <h2>What they rely on</h2>
        <p>Everbond did not make the contracts below and does not control them. The owner of Pons can change who receives a coin&rsquo;s creator fees after launch.</p>
        <ul>{RELIES_ON.map(([name, at]) => <li key={at}>{name}: <Where address={at} /></li>)}</ul>
      </div>
    </>
  );
}
