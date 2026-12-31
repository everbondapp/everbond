import { defineChain, fallback, http, parseAbi } from "viem";

/** Free public endpoints. Each limits how much one caller may ask, so the next one takes over when one refuses. The first keeps old state, the last is sometimes minutes behind. */
export const PUBLIC_RPCS = ["https://robinhood.drpc.org", "https://4663.rpc.thirdweb.com", "https://robinhood.rpc.blxrbdn.com"] as const;
/**
 * Reads go to your own endpoint when one is set, and only there: it may be a fork, and the two must never mix.
 * Otherwise a browser asks this site's own /api/rpc first, which works on every network, and then the public ones directly.
 */
export const reads = (own?: string) => own
  ? http(own, { timeout: 12_000, retryCount: 2 })
  : fallback([
      ...(typeof window === "undefined" ? [] : [http(`${location.origin}/api/rpc`, { timeout: 13_000, retryCount: 1 })]),
      ...PUBLIC_RPCS.map((url) => http(url, { timeout: 6_000, retryCount: 0 })),
    ], { retryCount: 1 });
export const EXPLORER = "https://robinhoodchain.blockscout.com";

export const robinhood = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: PUBLIC_RPCS } },
  blockExplorers: { default: { name: "Blockscout", url: EXPLORER } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
});

export const ZERO = "0x0000000000000000000000000000000000000000" as const;
export const STATE_VIEW = "0xF3334192D15450CdD385c8B70e03f9A6bD9E673b" as const;
export const QUOTER = "0xe202BB8dd524eE9C5E679e5B5809f7A373a982Ef" as const;
export const ROUTER = "0x8876789976dEcBfCbBbe364623C63652db8C0904" as const;
export const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3" as const;
export const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168" as const;

export const ponsAbi = parseAbi([
  "struct LaunchedToken { address token; address curve; address deployer; address creatorFeeRecipient; address pairToken; uint256 graduationThreshold; uint24 poolFee; int24 tickSpacing; uint16 creatorTaxBps; bool buybackEnabled; uint8 phase; uint256 sweptQuote; uint256 sweptTokens; uint256 sweptAt; bool exists; }",
  "function getLaunchedToken(address token) view returns (LaunchedToken)",
  "function hookOf(address token) view returns (address)",
  "function transferCreatorFeeRecipient(address token, address next)",
  "function launchFee() view returns (uint256)",
  "function canLaunch(address launcher) view returns (bool)",
  "function previewLaunchEconomics(uint256 launchConfigId, address pairToken) view returns (bytes32)",
]);
export const hookAbi = parseAbi([
  "function pendingFees(bytes32 poolId, address currency) view returns (uint256)",
  "function pendingCreatorTax(bytes32 poolId, address currency) view returns (uint256)",
]);
export const escrowAbi = parseAbi(["function balanceOf(address recipient) view returns (uint256)", "function claim()"]);
export const stateViewAbi = parseAbi([
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
  "function getLiquidity(bytes32 poolId) view returns (uint128)",
]);
export const tokenAbi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function logo() view returns (string)",
  "function description() view returns (string)",
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);
