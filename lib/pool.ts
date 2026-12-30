import { encodeAbiParameters, keccak256, type Address, type Hex } from "viem";
import { USDG, ZERO } from "./chain";

export type PoolKey = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };

export const poolId = (k: PoolKey): Hex =>
  keccak256(encodeAbiParameters(
    [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
    [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks],
  ));

/** A main coin's Pons pool. Native ETH is the zero address, so it always sorts first. */
export const coinKey = (coin: Address, fee: number, tickSpacing: number, hooks: Address): PoolKey =>
  ({ currency0: ZERO, currency1: coin, fee, tickSpacing, hooks });

export const bondKey = (bond: Address, coin: Address, fee: number): PoolKey => {
  const first = BigInt(bond) < BigInt(coin);
  return { currency0: first ? bond : coin, currency1: first ? coin : bond, fee, tickSpacing: 200, hooks: ZERO };
};

export const ETH_USDG: PoolKey = { currency0: ZERO, currency1: USDG, fee: 100, tickSpacing: 1, hooks: ZERO };

/** Price of `token` in the pool's other currency, both with 18 decimals. */
export const priceOf = (token: Address, key: PoolKey, sqrtPriceX96: bigint) => {
  const r = Number(sqrtPriceX96) / 2 ** 96;
  const oneInZero = r * r;
  if (!oneInZero) return 0;
  return token.toLowerCase() === key.currency0.toLowerCase() ? oneInZero : 1 / oneInZero;
};

export const SUPPLY = 1e9;
