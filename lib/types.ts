import type { Address, Hex } from "viem";

export const MODES = ["steady", "volume", "highs", "snowball", "winddown"] as const;
export type Mode = (typeof MODES)[number];

export type Settings = {
  mode: number; paused: boolean; gap: number; endGap: number; quiet: number; feeStep: string; tickStep: number;
  spend: string; reserve: string; maxBonds: number; dailyCap: number; poolFee: number; styleId: number;
};
export type Style = { id: number; author: Address; palette: Hex; form: number; hidden: boolean; name: string };
export type Bond = {
  address: Address; coin: Address; name: string; symbol: string; seed: Hex; styleId: number; fee: number; index: number;
  /** when it was made, in chain seconds */ at: number;
  /** main coins per bond token */ priceInCoin: number; mcapEth: number;
};
export type Vault = {
  address: Address; creator: Address; shareBps: number; settings: Settings; feeBudget: string; topUpBudget: string;
  creatorOwed: string; totalFees: string; lastBondAt: number; lastBuyAt: number; gap: number; due: number; bondCount: number; inEscrow: string;
};
export type Coin = {
  address: Address; name: string; symbol: string; logo: string; priceEth: number; mcapEth: number;
  poolFee: number; tickSpacing: number; hook: Address; vault: Vault | null;
};
export type CoinPage = Coin & {
  description: string; deployer: Address; launchedAt: number; creatorTaxBps: number; pendingInHook: string | null;
  words: [string[], string[]] | null; bonds: Bond[]; ethUsd: number;
};
export type Home = { open: boolean; missing: string[]; ethUsd: number; coins: Coin[]; coinCount: number; bonds: Bond[]; block: number };
export type MarketRow = {
  address: Address; name: string; symbol: string; image: string | null; priceUsd: number; fdvUsd: number | null;
  volume24h: number | null; change24h: number | null; createdAt: string | null;
};
export type Call = { who: Address; coin: Address; symbol: string; logo: string; reason: number; at: number; times: number };
