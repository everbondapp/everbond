import { concatHex, encodeAbiParameters, encodeFunctionData, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { PERMIT2, QUOTER, ROUTER, tokenAbi, ZERO } from "./chain";
import type { PoolKey } from "./pool";

const quoterAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct QuoteExactSingleParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }",
  "function quoteExactInputSingle(QuoteExactSingleParams params) returns (uint256 amountOut, uint256 gasEstimate)",
]);
const routerAbi = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);
const permit2Abi = parseAbi([
  "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
]);


/** One step of a trade: a pool and which way through it. */
export type Hop = { key: PoolKey; zeroForOne: boolean };
export const hopFrom = (tokenIn: Address, key: PoolKey): Hop => ({ key, zeroForOne: key.currency0.toLowerCase() === tokenIn.toLowerCase() });
const ends = ({ key, zeroForOne }: Hop) => (zeroForOne ? [key.currency0, key.currency1] : [key.currency1, key.currency0]) as [Address, Address];

/** Simulated against the live pools, so the hook's fees and any snipe tax are already in it. */
export async function quote(client: PublicClient, hops: Hop[], amountIn: bigint): Promise<bigint> {
  let amount = amountIn;
  for (const { key, zeroForOne } of hops) {
    const { result } = await client.simulateContract({
      address: QUOTER, abi: quoterAbi, functionName: "quoteExactInputSingle",
      args: [{ poolKey: key, zeroForOne, exactAmount: amount, hookData: "0x" }],
    });
    amount = result[0];
  }
  return amount;
}

const SWAP_EXACT_IN = "0x07", SETTLE_ALL = "0x0c", TAKE_ALL = "0x0f";

/** The chain's clock, so a wrong device clock cannot expire a trade. */
export const chainNow = async (client: PublicClient) => Number((await client.getBlock()).timestamp);

/** Universal Router call. This chain's router takes a per-hop price limit, left at 0 because `minOut` guards the whole trade. */
export function swapCall(hops: Hop[], amountIn: bigint, minOut: bigint, now: number): { to: Address; data: Hex; value: bigint } {
  const [tokenIn] = ends(hops[0]);
  const tokenOut = ends(hops[hops.length - 1])[1];
  const path = hops.map((h) => ({ intermediateCurrency: ends(h)[1], fee: h.key.fee, tickSpacing: h.key.tickSpacing, hooks: h.key.hooks, hookData: "0x" as Hex }));
  const swap = encodeAbiParameters([{
    type: "tuple", components: [
      { name: "currencyIn", type: "address" },
      { name: "path", type: "tuple[]", components: [
        { name: "intermediateCurrency", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" },
        { name: "hooks", type: "address" }, { name: "hookData", type: "bytes" },
      ] },
      { name: "minHopPriceX36", type: "uint256[]" }, { name: "amountIn", type: "uint128" }, { name: "amountOutMinimum", type: "uint128" },
    ],
  }], [{ currencyIn: tokenIn, path, minHopPriceX36: hops.map(() => 0n), amountIn, amountOutMinimum: minOut }]);
  const pair = [{ type: "address" }, { type: "uint256" }] as const;
  const input = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [
    concatHex([SWAP_EXACT_IN, SETTLE_ALL, TAKE_ALL]),
    [swap, encodeAbiParameters(pair, [tokenIn, amountIn]), encodeAbiParameters(pair, [tokenOut, minOut])],
  ]);
  const deadline = BigInt(now + 600);
  return { to: ROUTER, data: encodeFunctionData({ abi: routerAbi, functionName: "execute", args: ["0x10", [input], deadline] }), value: tokenIn === ZERO ? amountIn : 0n };
}

/** Approvals a sale still needs: the token to Permit2, then Permit2 to the router, both for this amount only. */
export async function approvals(client: PublicClient, owner: Address, token: Address, amount: bigint, now: number) {
  if (token === ZERO) return [];
  const [toPermit2, [toRouter, expires]] = await Promise.all([
    client.readContract({ address: token, abi: tokenAbi, functionName: "allowance", args: [owner, PERMIT2] }),
    client.readContract({ address: PERMIT2, abi: permit2Abi, functionName: "allowance", args: [owner, token, ROUTER] }),
  ]);
  const steps: { to: Address; data: Hex; label: string }[] = [];
  if (toPermit2 < amount) steps.push({ to: token, data: encodeFunctionData({ abi: tokenAbi, functionName: "approve", args: [PERMIT2, amount] }), label: "Allow the token" });
  if (toRouter < amount || expires <= now + 60) {
    steps.push({ to: PERMIT2, data: encodeFunctionData({ abi: permit2Abi, functionName: "approve", args: [token, ROUTER, amount, now + 1800] }), label: "Allow the router for 30 minutes" });
  }
  return steps;
}
