// Fills a LOCAL fork with a launch, trades and bonds, using the app's own code paths. Never touches a public network.
//   anvil --fork-url https://robinhood.drpc.org --chain-id 4663 --port 8546
//   npx tsx scripts/seed-fork.ts
import { createTestClient, createWalletClient, http, parseAbi, parseEther, publicActions, toHex, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bondAbi, factoryAbi, vaultAbi } from "../lib/abi";
import { FACTORY, PONS_ESCROW, PONS_FACTORY } from "../lib/addresses";
import { ponsAbi, robinhood, tokenAbi, ZERO } from "../lib/chain";
import { bondKey, coinKey } from "../lib/pool";
import { approvals, chainNow, hopFrom, quote, swapCall } from "../lib/trade";

const url = "http://127.0.0.1:8546";
const account = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"); // Anvil's public test key
const test = createTestClient({ chain: robinhood, mode: "anvil", transport: http(url, { timeout: 180_000 }) }).extend(publicActions);
const wallet = createWalletClient({ account, chain: robinhood, transport: http(url, { timeout: 180_000 }) });
const pub = test as any;
const send = async (tx: { to: Address; data?: `0x${string}`; value?: bigint }) => {
  const gas = await test.estimateGas({ account, ...tx }) * 13n / 10n; // the same margin the site adds
  const r = await test.waitForTransactionReceipt({ hash: await wallet.sendTransaction({ ...tx, gas }) });
  if (r.status !== "success") throw new Error("reverted");
  return r;
};
const wait = async (seconds: number) => { await test.increaseTime({ seconds }); await test.mine({ blocks: 1 }); };

const launchFee = await test.readContract({ address: PONS_FACTORY, abi: ponsAbi, functionName: "launchFee" });
const economics = await test.readContract({ address: PONS_FACTORY, abi: ponsAbi, functionName: "previewLaunchEconomics", args: [0n, ZERO] });
const made: Address[] = [];
for (const [name, symbol, mode, style, count] of [["Fork Lantern", "FLAN", 0, 0, 14], ["Fork Pebble", "FPEB", 3, 3, 5]] as const) {
  const devBuy = parseEther("0.02"), budget = parseEther("0.2");
  const hash = await wallet.writeContract({
    address: FACTORY, abi: factoryAbi, functionName: "launch", value: launchFee + devBuy + budget,
    args: [{
      name, symbol, logo: "", description: "Local fork test coin", socials: { twitter: "", telegram: "", discord: "", website: "", farcaster: "" },
      creatorTaxBps: 100, devBuy, minDevBuyOut: 1n, budget, shareBps: 5000,
      settings: { mode, paused: false, gap: 60, endGap: 10, quiet: 0, feeStep: 0n, tickStep: 0, spend: parseEther("0.002"), reserve: 0n, maxBonds: 0, dailyCap: 0, poolFee: 3000, styleId: style },
      first: ["Amber", "Quiet", "Copper", "Hollow", "Winter"], second: ["Lantern", "Heron", "Anchor", "Orchard", "Compass"],
      expectedEconomics: economics, salt: toHex(crypto.getRandomValues(new Uint8Array(32))),
    }],
  });
  if ((await test.waitForTransactionReceipt({ hash })).status !== "success") throw new Error("launch reverted");
  const n = await test.readContract({ address: FACTORY, abi: factoryAbi, functionName: "coinCount" });
  const coin = await test.readContract({ address: FACTORY, abi: factoryAbi, functionName: "coins", args: [n - 1n] });
  const vault = await test.readContract({ address: FACTORY, abi: factoryAbi, functionName: "vaultOf", args: [coin] });
  const launch = await test.readContract({ address: PONS_FACTORY, abi: ponsAbi, functionName: "getLaunchedToken", args: [coin] });
  const hook = await test.readContract({ address: PONS_FACTORY, abi: ponsAbi, functionName: "hookOf", args: [coin] });
  const key = coinKey(coin, launch.poolFee, launch.tickSpacing, hook);
  await wait(10);

  const buy = [hopFrom(ZERO, key)];
  const inEth = parseEther("0.5");
  const out = await quote(pub, buy, inEth);
  const before = await test.readContract({ address: coin, abi: tokenAbi, functionName: "balanceOf", args: [account.address] });
  await send(swapCall(buy, inEth, out * 99n / 100n, await chainNow(pub)));
  const got = (await test.readContract({ address: coin, abi: tokenAbi, functionName: "balanceOf", args: [account.address] })) - before;
  console.log(symbol, coin, "buy quote matches fill:", got === out);

  const sell = [hopFrom(coin, key)], amount = got / 5n;
  for (const step of await approvals(pub, account.address, coin, amount, await chainNow(pub))) await send(step);
  await send(swapCall(sell, amount, (await quote(pub, sell, amount)) * 99n / 100n, await chainNow(pub)));
  console.log(symbol, "sell ok");

  await test.impersonateAccount({ address: hook });
  await test.setBalance({ address: hook, value: parseEther("10") });
  const credit = await wallet.writeContract({ account: hook, address: PONS_ESCROW, abi: parseAbi(["function credit(address) payable"]), functionName: "credit", args: [vault], value: parseEther("0.05") });
  await test.waitForTransactionReceipt({ hash: credit });

  for (let i = 0; i < count; i++) {
    await wait(61);
    const call = { account, address: vault, abi: vaultAbi, functionName: "bond", args: [1n] } as const;
    // A fixed limit: a bond's address depends on the gas sent, so estimating on a fork fetches new state for every guess.
    const r = await test.waitForTransactionReceipt({ hash: await wallet.writeContract({ ...call, gas: 3_000_000n }) });
    if (r.status !== "success") throw new Error("bond reverted");
  }
  const bond = await test.readContract({ address: vault, abi: vaultAbi, functionName: "bonds", args: [0n] });
  const route = [hopFrom(ZERO, key), hopFrom(coin, bondKey(bond, coin, 3000))];
  const eth = parseEther("0.01"), want = await quote(pub, route, eth);
  await send(swapCall(route, eth, want * 99n / 100n, await chainNow(pub)));
  const held = await test.readContract({ address: bond, abi: bondAbi, functionName: "balanceOf", args: [account.address] });
  console.log(symbol, "ETH -> coin -> bond in one trade:", held === want, "| bonds:", await test.readContract({ address: vault, abi: vaultAbi, functionName: "bondCount" }));
  for (const step of await approvals(pub, account.address, bond, held, await chainNow(pub))) await send(step);
  const back = [hopFrom(bond, bondKey(bond, coin, 3000)), hopFrom(coin, key)];
  await send(swapCall(back, held, (await quote(pub, back, held)) * 99n / 100n, await chainNow(pub)));
  console.log(symbol, "bond -> coin -> ETH ok");
  made.push(coin);
}
console.log("coins", made.join(" "));
