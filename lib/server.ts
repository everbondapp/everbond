import "server-only";
import { BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError, createPublicClient, getAddress, http, multicall3Abi, numberToHex, type Address, type Hex } from "viem";
import { adopterAbi, bondAbi, boardAbi, factoryAbi, stylesAbi, vaultAbi } from "./abi";
import { ADOPTER, BOARD, FACTORY, PONS_ESCROW, PONS_FACTORY, STYLES } from "./addresses";
import { escrowAbi, hookAbi, ponsAbi, PUBLIC_RPCS, reads, robinhood, STATE_VIEW, stateViewAbi, tokenAbi, ZERO } from "./chain";
import { bondKey, coinKey, ETH_USDG, poolId, priceOf, SUPPLY } from "./pool";
import type { Bond, Call, Coin, CoinPage, Home, MarketRow, Settings, Style, Vault } from "./types";

export const client = createPublicClient({
  chain: robinhood,
  transport: reads(process.env.RPC_URL),
  batch: { multicall: { batchSize: 24_000, wait: 4 } },
});

const memo = new Map<string, { at: number; value: Promise<unknown> }>();
/** Shares one chain read between requests that land on the same instance. */
export function cached<T>(key: string, seconds: number, load: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < seconds * 1000) return hit.value as Promise<T>;
  const value = load();
  memo.set(key, { at: Date.now(), value });
  // Failures and "not found" are never kept: a new coin may be there a second later.
  value.then((v) => { if (v === null) memo.delete(key); }, () => memo.delete(key));
  if (memo.size > 500) memo.delete(memo.keys().next().value!);
  return value;
}

/** Each public endpoint by itself. Your own endpoint may be a fork, so it is never checked against these. */
const each = process.env.RPC_URL ? [] : PUBLIC_RPCS.map((url) => createPublicClient({ chain: robinhood, transport: http(url, { timeout: 6_000, retryCount: 0 }) }));
/** A node that is behind says a contract is not there, so "no" only counts when none of the others says yes. */
const isThere = async (address: Address) => !!await client.getCode({ address })
  || (await Promise.all(each.map((c) => c.getCode({ address }).catch(() => undefined)))).some(Boolean);

let all = false; // the contracts cannot be removed, so once seen they are never looked for again
export async function deployment() {
  if (all) return { open: true, missing: [] as string[] };
  return cached("deployment", 15, async () => {
    const parts = [["styles", STYLES], ["factory", FACTORY], ["board", BOARD]] as const;
    const there = await Promise.all(parts.map(([, address]) => isThere(address)));
    const missing = parts.filter((_, i) => !there[i]).map(([name]) => name as string);
    all = !missing.length;
    return { open: !missing.includes("styles") && !missing.includes("factory"), missing };
  });
}

export const ethUsd = () => cached("ethUsd", 30, async () => {
  const [sqrt] = await client.readContract({ address: STATE_VIEW, abi: stateViewAbi, functionName: "getSlot0", args: [poolId(ETH_USDG)] });
  const r = Number(sqrt) / 2 ** 96;
  return r * r * 1e12; // USDG has 6 decimals
});

const text = (p: Promise<string>) => p.then((s) => s.trim(), () => "");

const plainSettings = (s: {
  mode: number; paused: boolean; gap: number; endGap: number; quiet: number; feeStep: bigint; tickStep: number;
  spend: bigint; reserve: bigint; maxBonds: number; dailyCap: number; poolFee: number; styleId: number;
}): Settings => ({ ...s, feeStep: s.feeStep.toString(), spend: s.spend.toString(), reserve: s.reserve.toString() });

async function readVault(address: Address): Promise<Vault> {
  const v = { address, abi: vaultAbi } as const;
  const [creator, shareBps, settings, feeBudget, topUpBudget, creatorOwed, totalFees, lastBondAt, lastBuyAt, gap, due, bondCount, inEscrow] = await Promise.all([
    client.readContract({ ...v, functionName: "creator" }), client.readContract({ ...v, functionName: "shareBps" }),
    client.readContract({ ...v, functionName: "settings" }), client.readContract({ ...v, functionName: "feeBudget" }),
    client.readContract({ ...v, functionName: "topUpBudget" }), client.readContract({ ...v, functionName: "creatorOwed" }),
    client.readContract({ ...v, functionName: "totalFees" }), client.readContract({ ...v, functionName: "lastBondAt" }),
    client.readContract({ ...v, functionName: "lastBuyAt" }),
    client.readContract({ ...v, functionName: "currentGap" }), client.readContract({ ...v, functionName: "due" }),
    client.readContract({ ...v, functionName: "bondCount" }),
    client.readContract({ address: PONS_ESCROW, abi: escrowAbi, functionName: "balanceOf", args: [address] }),
  ]);
  return {
    address, creator, shareBps, settings: plainSettings(settings), feeBudget: `${feeBudget}`, topUpBudget: `${topUpBudget}`,
    creatorOwed: `${creatorOwed}`, totalFees: `${totalFees}`, lastBondAt: Number(lastBondAt), lastBuyAt: Number(lastBuyAt), gap: Number(gap), due: Number(due),
    bondCount: Number(bondCount), inEscrow: `${inEscrow}`,
  };
}

let adopting = false; // like the others, it cannot be removed once it is there
const adopterLive = async () => adopting ||= await cached("adopter", 15, () => isThere(ADOPTER));

/** The vault that gets this coin's creator fees, or zero. A coin launched without Everbond has one only once Pons pays its fees there. */
async function vaultFor(coin: Address): Promise<Address> {
  const vault = await client.readContract({ address: FACTORY, abi: factoryAbi, functionName: "vaultOf", args: [coin] })
    .catch(async (e) => { if ((await deployment()).missing.includes("factory")) return ZERO; throw e; });
  if (vault !== ZERO || !(await adopterLive())) return vault;
  const a = { address: ADOPTER, abi: adopterAbi, args: [coin] } as const;
  const [adopted, connected] = await Promise.all([client.readContract({ ...a, functionName: "vaultOf" }), client.readContract({ ...a, functionName: "connected" })]);
  return connected ? adopted : ZERO;
}

async function readCoin(address: Address): Promise<(Coin & { launch: { deployer: Address; at: number; tax: number } }) | null> {
  const launch = await client.readContract({ address: PONS_FACTORY, abi: ponsAbi, functionName: "getLaunchedToken", args: [address] });
  if (!launch.exists || launch.pairToken !== ZERO) return null;
  const t = { address, abi: tokenAbi } as const;
  const [hook, name, symbol, logo, vaultAddress] = await Promise.all([
    client.readContract({ address: PONS_FACTORY, abi: ponsAbi, functionName: "hookOf", args: [address] }),
    text(client.readContract({ ...t, functionName: "name" })), text(client.readContract({ ...t, functionName: "symbol" })),
    text(client.readContract({ ...t, functionName: "logo" })),
    vaultFor(address),
  ]);
  const key = coinKey(address, launch.poolFee, launch.tickSpacing, hook);
  const [[sqrt], vault] = await Promise.all([
    client.readContract({ address: STATE_VIEW, abi: stateViewAbi, functionName: "getSlot0", args: [poolId(key)] }),
    vaultAddress === ZERO ? null : readVault(vaultAddress),
  ]);
  const priceEth = priceOf(address, key, sqrt);
  return {
    address, name, symbol, logo, priceEth, mcapEth: priceEth * SUPPLY, poolFee: launch.poolFee, tickSpacing: launch.tickSpacing, hook, vault,
    launch: { deployer: launch.deployer, at: Number(launch.sweptAt), tax: launch.creatorTaxBps },
  };
}

/** Newest first. */
async function readBonds(coin: Coin, max: number): Promise<Bond[]> {
  const vault = coin.vault;
  if (!vault || !vault.bondCount) return [];
  const indexes = Array.from({ length: Math.min(max, vault.bondCount) }, (_, i) => vault.bondCount - 1 - i);
  return Promise.all(indexes.map(async (index) => {
    const address = await client.readContract({ address: vault.address, abi: vaultAbi, functionName: "bonds", args: [BigInt(index)] });
    const b = { address, abi: bondAbi } as const;
    const [name, symbol, seed, styleId, at, fee] = await Promise.all([
      client.readContract({ ...b, functionName: "name" }), client.readContract({ ...b, functionName: "symbol" }),
      client.readContract({ ...b, functionName: "seed" }), client.readContract({ ...b, functionName: "styleId" }),
      client.readContract({ ...b, functionName: "createdAt" }),
      client.readContract({ address: vault.address, abi: vaultAbi, functionName: "feeOf", args: [address] }),
    ]);
    const key = bondKey(address, coin.address, fee);
    const [sqrt] = await client.readContract({ address: STATE_VIEW, abi: stateViewAbi, functionName: "getSlot0", args: [poolId(key)] });
    const priceInCoin = priceOf(address, key, sqrt);
    return { address, coin: coin.address, name, symbol, seed, styleId, fee, index, at: Number(at), priceInCoin, mcapEth: priceInCoin * coin.priceEth * SUPPLY };
  }));
}

/** Coins that got their vault after launch, newest first. */
const adoptedCoins = () => cached("adopted", 6, async () => {
  if (!(await adopterLive())) return [];
  const a = { address: ADOPTER, abi: adopterAbi } as const;
  const count = Number(await client.readContract({ ...a, functionName: "coinCount" })), n = Math.min(count, 50);
  const list = await Promise.all(Array.from({ length: n }, (_, i) => client.readContract({ ...a, functionName: "coins", args: [BigInt(count - 1 - i)] }).then(readCoin)));
  return list.flatMap((c) => { if (!c?.vault) return []; const { launch: _, ...coin } = c; return [coin]; });
});

export const allCoins = async (): Promise<Coin[]> => (await Promise.all([adoptedCoins(), launchedCoins()])).flat();

let last = { count: 0, coins: [] as Coin[] }; // coins are never removed, so a shorter list comes from a node that is behind
const launchedCoins = () => cached("coins", 6, async (): Promise<Coin[]> => {
  if (!(await deployment()).open) return [];
  const [coinCount, clock] = await client.multicall({ allowFailure: false, contracts: [
    { address: FACTORY, abi: factoryAbi, functionName: "coinCount" },
    { address: robinhood.contracts.multicall3.address, abi: multicall3Abi, functionName: "getCurrentBlockTimestamp" },
  ] });
  const count = Number(coinCount);
  const late = !process.env.RPC_URL && Date.now() / 1000 - Number(clock) > 30; // a fork's clock may stand still
  if (count < last.count || (late && !count)) {
    if (last.count) return last.coins;
    throw new Error("The node that answered is behind the chain");
  }
  const from = Math.max(0, count - 200);
  const list = await Promise.all(Array.from({ length: count - from }, (_, i) =>
    client.readContract({ address: FACTORY, abi: factoryAbi, functionName: "coins", args: [BigInt(count - 1 - i)] }).then(readCoin)));
  if (list.some((c) => !c)) {
    if (last.count) return last.coins;
    throw new Error("A node that is behind did not know a listed coin");
  }
  last = { count, coins: list.flatMap((c) => { if (!c) return []; const { launch: _, ...coin } = c; return [coin]; }) };
  return last.coins;
});

/** The picture link a coin was launched with, or null when Pons does not know the coin. */
export const logoOf = (address: Address) => cached(`logo:${address}`, 600, async () => {
  const launch = await client.readContract({ address: PONS_FACTORY, abi: ponsAbi, functionName: "getLaunchedToken", args: [address] });
  return launch.exists ? (await client.readContract({ address, abi: tokenAbi, functionName: "logo" })).trim() : null;
});

export const allBonds = (perCoin: number) => cached(`bonds:${perCoin}`, 6, async () =>
  (await Promise.all((await allCoins()).map((c) => readBonds(c, perCoin)))).flat());

export async function home(): Promise<Home> {
  const [d, usd, coins, bonds, block] = await Promise.all([deployment(), ethUsd(), allCoins(), allBonds(24), client.getBlockNumber()]);
  const coinCount = d.open ? Number(await cached("coinCount", 6, () => client.readContract({ address: FACTORY, abi: factoryAbi, functionName: "coinCount" }))) : 0;
  return { ...d, ethUsd: usd, coins, coinCount, bonds, block: Number(block) };
}

export const coinPage = (address: Address) => cached(`coin:${address}`, 4, async (): Promise<CoinPage | null> => {
  const [c, usd] = await Promise.all([readCoin(address), ethUsd()]);
  if (!c) return null;
  const id = poolId(coinKey(address, c.poolFee, c.tickSpacing, c.hook));
  const [description, fees, tax, words, bonds] = await Promise.all([
    text(client.readContract({ address, abi: tokenAbi, functionName: "description" })),
    client.readContract({ address: c.hook, abi: hookAbi, functionName: "pendingFees", args: [id, ZERO] }).catch(() => null),
    client.readContract({ address: c.hook, abi: hookAbi, functionName: "pendingCreatorTax", args: [id, ZERO] }).catch(() => null),
    c.vault ? client.readContract({ address: c.vault.address, abi: vaultAbi, functionName: "words" }) : null,
    readBonds(c, 300),
  ]);
  const { launch, ...coin } = c;
  return {
    ...coin, description, deployer: launch.deployer, launchedAt: launch.at, creatorTaxBps: launch.tax, pendingInHook: fees === null || tax === null ? null : `${fees + tax}`,
    words: words && [[...words[0]], [...words[1]]], bonds, ethUsd: usd,
  };
});

/** If `address` is a bond, the main coin it belongs to. */
export async function parentOf(address: Address): Promise<Address | null> {
  try {
    const coin = await client.readContract({ address, abi: bondAbi, functionName: "coin" });
    const vault = await vaultFor(coin);
    if (vault === ZERO) return null;
    const fee = await client.readContract({ address: vault, abi: vaultAbi, functionName: "feeOf", args: [address] });
    return fee ? coin : null;
  } catch (e) {
    // Only an answer from the contract means "not a bond". A chain that did not answer means nothing.
    const said = e instanceof BaseError && e.walk((x) => x instanceof ContractFunctionRevertedError || x instanceof ContractFunctionZeroDataError);
    if (said) return null;
    throw e;
  }
}

const RANGES = { "1h": 3600, "1d": 86_400, "7d": 604_800 } as const;
export type Range = keyof typeof RANGES;
export const isRange = (r: string): r is Range => r in RANGES;

/** Price history read from the pool itself at past blocks. */
export const chart = (address: Address, range: Range) => cached(`chart:${address}:${range}`, 60, async () => {
  const c = await readCoin(address);
  if (!c) return null;
  const id = poolId(coinKey(address, c.poolFee, c.tickSpacing, c.hook));
  const head = await client.getBlock();
  const far = await client.getBlock({ blockNumber: head.number > 100_000n ? head.number - 100_000n : 0n });
  const perBlock = Number(head.timestamp - far.timestamp) / Number(head.number - far.number);
  const seconds = Math.min(RANGES[range], Math.max(60, Number(head.timestamp) - c.launch.at - 2));
  const n = 30; // each point is its own historical read, so fewer points load much faster
  const points = await Promise.all(Array.from({ length: n + 1 }, async (_, i) => {
    const age = seconds * (1 - i / n);
    const blockNumber = head.number - BigInt(Math.min(Number(head.number) - 1, Math.round(age / perBlock)));
    try {
      const [sqrt] = await client.readContract({ address: STATE_VIEW, abi: stateViewAbi, functionName: "getSlot0", args: [id], blockNumber });
      return sqrt ? { t: Math.round(Number(head.timestamp) - age), p: 2 ** 192 / Number(sqrt) ** 2 } : undefined; // there was no pool yet, so no price is missing
    } catch { return null; }
  }));
  const asked = points.filter((p) => p !== undefined);
  return { points: asked.filter((p) => p !== null), asked: asked.length };
});

export const styles = () => cached("styles", 15, async (): Promise<Style[]> => {
  if ((await deployment()).missing.includes("styles")) return [];
  const list = await client.readContract({ address: STYLES, abi: stylesAbi, functionName: "page", args: [0n, 500n] });
  return list.map((s, id) => ({ id, author: s.author, palette: numberToHex(s.palette, { size: 12 }), form: s.form, hidden: s.hidden, name: s.name }));
});

export const calls = () => cached("calls", 8, async (): Promise<Call[]> => {
  if ((await deployment()).missing.includes("board")) return [];
  const list = await client.readContract({ address: BOARD, abi: boardAbi, functionName: "latest", args: [0n, 100n] });
  const coins = new Map(await Promise.all([...new Set(list.map((c) => c.coin))].map(async (a) => [a, await readCoin(a)] as const)));
  return list.flatMap((c) => {
    const coin = coins.get(c.coin);
    if (!coin) return [];
    const then = 1.0001 ** -c.tick;
    return [{ who: c.who, coin: c.coin, symbol: coin.symbol, logo: coin.logo, reason: c.reason, at: c.at, times: coin.priceEth / then }];
  });
});

export async function profile(who: Address) {
  if ((await deployment()).missing.includes("board")) return { name: "", link: "", styleId: 0 };
  const [name, link, styleId] = await client.readContract({ address: BOARD, abi: boardAbi, functionName: "profiles", args: [who] });
  return { name, link, styleId };
}

/** Live Pons v3 launches as GeckoTerminal indexes them. */
const given = (x: unknown) => (x === null || x === undefined || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));
export const market = () => cached("market", 60, async (): Promise<MarketRow[]> => {
  const r = await fetch("https://api.geckoterminal.com/api/v2/networks/robinhood/dexes/pons-v3/pools?sort=h24_volume_usd_desc&include=base_token", {
    headers: { accept: "application/json" }, signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`GeckoTerminal answered ${r.status}`);
  const body = await r.json() as {
    data: { attributes: Record<string, any>; relationships: { base_token: { data: { id: string } } } }[];
    included?: { id: string; attributes: Record<string, any> }[];
  };
  const tokens = new Map(body.included?.map((t) => [t.id, t.attributes]));
  const seen = new Set<string>();
  const rows = body.data.flatMap(({ attributes: a, relationships }) => {
    const id = relationships.base_token.data.id;
    const t = tokens.get(id);
    const address = id.split("_").pop() as Hex;
    if (seen.has(address) || !/^0x[0-9a-fA-F]{40}$/.test(address)) return [];
    seen.add(address);
    return [{
      address: getAddress(address), name: t?.name ?? a.name, symbol: t?.symbol ?? "", image: t?.image_url?.startsWith("https://") ? t.image_url : null,
      priceUsd: Number(a.base_token_price_usd) || 0, fdvUsd: given(a.fdv_usd), volume24h: given(a.volume_usd?.h24),
      change24h: given(a.price_change_percentage?.h24), createdAt: a.pool_created_at ?? null,
    }];
  });
  // The price service has no picture for most coins. The coin itself does.
  return Promise.all(rows.map(async (row) => ({ ...row, image: await text(client.readContract({ address: row.address, abi: tokenAbi, functionName: "logo" })) || row.image })));
});
