import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { getContractAddress, type Address } from "viem";
import { Code, Prose, Rows, type Section } from "@/components/Prose";
import { ADOPTER, BOARD, FACTORY, PONS_ESCROW, PONS_FACTORY, POOL_MANAGER, STYLES } from "@/lib/addresses";
import { EXPLORER } from "@/lib/chain";

export const metadata: Metadata = {
  title: "Docs",
  description: "How a launch works on Everbond, what sets off a bond, where every fee goes, and what can change after launch.",
  alternates: { canonical: "/docs" },
};

/** The factory creates this one contract in its constructor; every coin's vault is a small copy that points to it. */
const VAULT_CODE = getContractAddress({ from: FACTORY, nonce: 1n });

const contract = (address: Address, text: ReactNode) =>
  <>{text}<br /><a href={`${EXPLORER}/address/${address}`} target="_blank" rel="noreferrer nofollow">{address}</a></>;

const BOT = `import { createPublicClient, createWalletClient, http, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const transport = http(process.env.RPC_URL);
const account = privateKeyToAccount(process.env.BOT_KEY as \`0x\${string}\`);
const chain = createPublicClient({ transport });
const wallet = createWalletClient({ account, transport });

const factory = "${FACTORY}";
const abi = parseAbi([
  "function coinCount() view returns (uint256)",
  "function coins(uint256) view returns (address)",
  "function vaultOf(address) view returns (address)",
  "function due() view returns (uint256)",
  "function bond(uint256 max) returns (uint256 made)",
]);

const count = await chain.readContract({ address: factory, abi, functionName: "coinCount" });
for (let i = 0n; i < count; i++) {
  const coin = await chain.readContract({ address: factory, abi, functionName: "coins", args: [i] });
  const vault = await chain.readContract({ address: factory, abi, functionName: "vaultOf", args: [coin] });
  const due = await chain.readContract({ address: vault, abi, functionName: "due" });
  if (due === 0n) continue;
  try {
    const call = { account, address: vault, abi, functionName: "bond", args: [10n] } as const;
    const gas = await chain.estimateContractGas(call);
    const most = due + 2n > 10n ? 10n : due + 2n; // two more can come due before it lands
    const hash = await wallet.writeContract({ ...call, chain: null, gas: (gas * most * 13n) / (due * 10n) });
    const receipt = await chain.waitForTransactionReceipt({ hash });
    console.log(coin, receipt.status, hash);
  } catch (error) {
    console.error(coin, error);
  }
}`;

const SECTIONS: Section[] = [
  {
    id: "short", title: "The short version",
    body: <>
      <p>You launch a main coin on Pons through Everbond. People trade it, and the creator fees from those trades go to a vault made for that one coin. A share you fix at launch becomes budget for bonds. The rest is yours.</p>
      <p>Each bond is a new token, priced in your coin. Up to half of what a bond spends goes to buying your coin.</p>
      <p><strong>A bond here is a token, not a loan.</strong> It pays no interest, it never matures, and nobody owes its holder anything. Read the <Link href="/risks">risks</Link> before you put money in.</p>
    </>,
  },
  {
    id: "launch", title: "How a launch works",
    body: <>
      <ol>
        <li>You choose the coin&rsquo;s name, ticker and picture, a creator tax if you want one (Pons allows up to 10%), the share of creator fees that makes bonds (10% to 100%), a schedule, and two word lists that name the bonds.</li>
        <li>You send one transaction. It pays the launch fee that Pons sets, plus your first buy and a starting budget if you add them. Everbond adds no fee of its own.</li>
        <li>The Everbond factory creates a vault for the coin and launches the coin on Pons with that vault as the creator fee recipient.</li>
        <li>The coins from your first buy go to your wallet. The starting budget goes to the vault as a top-up.</li>
      </ol>
      <p>If any step fails, all of it is undone and you only lose the gas. The first wait in the schedule starts at the moment of launch.</p>
      <p>Pons records the Everbond factory as the address that launched the coin. The vault records your wallet as its creator.</p>
    </>,
  },
  {
    id: "existing", title: "A coin that already trades",
    body: <>
      <p>A coin that was launched on Pons without Everbond can get a vault later. Only the wallet that receives its creator fees can do it, on the <Link href="/connect">vault page</Link>, in two transactions.</p>
      <ul>
        <li><strong>Make the vault.</strong> The wallet picks the share that makes bonds, from 10% to 100%, and a schedule. Nothing changes for the coin yet, and the vault can still be replaced.</li>
        <li><strong>Send the fees to it.</strong> The wallet tells Pons to pay the coin&rsquo;s creator fees to the vault. It cannot take that back. From then on the share is fixed and the vault works like that of any coin launched here.</li>
      </ul>
      <p>The vault runs the same code with one addition: it is told the price the coin opened at, because the limit on its buys depends on that. Fees that Pons put aside for the old wallet before the switch stay with that wallet.</p>
      <p>To run the vault from another wallet, the one that gets the fees now can hand them over first, at the bottom of the same page.</p>
      <p>These vaults come from a contract of their own, listed by <code>coins</code> and <code>vaultOf</code> like the factory&rsquo;s. The vault page shows whether it is on-chain. To cover these coins with the caller bot below, run it a second time with this address as <code>factory</code>:</p>
      <Rows label="For existing coins" rows={[["Adopter", contract(ADOPTER, "Makes vaults for coins that already exist. No owner, no fee, no outside audit.")]]} />
    </>,
  },
  {
    id: "schedule", title: "What sets off a bond",
    body: <>
      <p>A contract cannot act on its own. The schedule decides how many bonds are allowed right now, and someone has to send the transaction that makes them. Anyone can, and the budget refunds their gas up to a limit. If nobody sends it, no bond is made.</p>
      <p>Every schedule has a wait: the shortest time between bonds, counted from the last time any were made, or from launch before the first one.</p>
      <h3>Steady</h3>
      <p>One bond for each full wait that has passed. With a wait of 10 minutes and 35 minutes gone, 3 bonds are due. Making them moves the clock forward by 30 minutes, so the 5 minutes left over still count. A vault never owes more than 10.</p>
      <h3>Volume</h3>
      <p>One bond for each set amount of creator fees that reaches the vault, counted before the split with the creator. Several can be due at once, and what is left over counts toward the next one. The wait must have passed too. Top-ups do not count, and neither do fees that arrived while another schedule was set.</p>
      <h3>Highs</h3>
      <p>One bond when the coin&rsquo;s price is above its best recorded price by the step you set. The wait must have passed too. The best price starts as the price right after launch. It moves up when a bond is made under this schedule, and it starts again from the current price when the creator saves new settings. A peak that came and went without a bond is not remembered, and the vault&rsquo;s own buys never count as a new high.</p>
      <h3>Snowball</h3>
      <p>One bond at a time, faster and faster. The wait halves after each bond until it reaches the shortest one you set. Starting at 800 seconds with a shortest wait of 100, the waits are 800, 400, 200, then 100 every time.</p>
      <h3>Wind down</h3>
      <p>One bond at a time, slower and slower. The wait doubles after each bond until it reaches the longest one you set. Starting at 10 seconds with a longest wait of 40, the waits are 10, 20, then 40 every time.</p>
      <h3>The quiet limit</h3>
      <p>Volume and Highs can also have a quiet limit. When that much time has passed since the last bond and nothing has set one off, one bond is allowed anyway. Under Volume, that bond uses up the fees counted so far, and 0 turns the limit off. Highs always has one, of 30 days at most, so a single spike in the price cannot stop bonds for good.</p>
      <h3>Limits on every schedule</h3>
      <ul>
        <li>One transaction makes 10 bonds at most.</li>
        <li>The budget has to cover them. The vault takes the budget, subtracts the reserve, and divides by the spend per bond.</li>
        <li>A total limit, if set, counts every bond the vault has ever made.</li>
        <li>A daily limit, if set, starts again at 00:00 UTC.</li>
        <li>While the creator has bonding paused, nothing is due.</li>
      </ul>
      <p>For Snowball and Wind down, the halving or doubling starts over only when the creator switches to a different schedule. Changing the wait alone does not restart it.</p>
    </>,
  },
  {
    id: "bond", title: "What a bond is",
    body: <>
      <Rows label="Every bond is made to the same pattern" rows={[
        ["Supply", "1 billion tokens, fixed. No more can ever be made."],
        ["Opening price", "About 0.1 main coin each. Main coins also have a supply of 1 billion, so on paper a bond opens at about a tenth of its main coin’s value."],
        ["Liquidity", "The whole supply goes into one Uniswap v4 pool, paired with the main coin. The vault has no function that takes it out. Rounding leaves a tiny fraction of one token stuck in the vault."],
        ["Trading fee", "0.3% to 1% of each trade in that pool. The creator sets it for new bonds, and it goes to the creator."],
        ["Owner", "None. The token cannot be paused, minted or taxed on transfer."],
        ["Name", "One word from each of the creator’s two lists. The ticker is up to 4 characters of the first word and 5 of the second. Names can repeat, so check the address."],
        ["Picture", <>Drawn by the contract from a number fixed when the bond is made, in one of the shared <Link href="/styles">styles</Link>.</>],
      ]} />
      <p>A new pool holds only bond tokens. Main coins get there when people buy, starting with the vault&rsquo;s own purchase. Anyone who sells the bond is paid from those main coins and nothing else.</p>
    </>,
  },
  {
    id: "spend", title: "What happens to each bond’s spend",
    body: <>
      <p>The creator sets a spend per bond, from 0.0001 to 0.05 ETH. For each bond:</p>
      <ol>
        <li>Up to half of it buys the main coin on Pons. This is an ordinary trade and pays the ordinary fees.</li>
        <li>All of the coins it bought go into the new bond&rsquo;s pool as the first trade there.</li>
        <li>The bond tokens that come out go to a dead address, where nobody can use them.</li>
        <li>Whoever sent the transaction is paid from the other half: their gas at the network&rsquo;s base fee plus 10%, and a tip of up to 0.00001 ETH for each bond. They can never be paid more than step 1 spent. What is not needed stays in the budget.</li>
      </ol>
      <p>There is a ceiling on step 1. After ten minutes without a buy, one transaction can spend up to a quarter of a percent of the ETH depth of its coin&rsquo;s pool. On a new coin that is about 0.012 ETH. After a shorter wait it can spend proportionally less, so a full buy and the ones right after it can add up to almost twice that within ten minutes. Without the ceiling, someone could buy just before a large bond and sell just after, and take part of the budget. When bonds come quickly, each one gets a smaller buy. What the ceiling holds back stays in the budget for later bonds.</p>
      <p>The main coins from step 2 are not burned. They stay in the bond&rsquo;s pool, and people who sell that bond later can receive them.</p>
      <p>Budget that came from fees is spent before top-ups.</p>
    </>,
  },
  {
    id: "earn", title: "Who earns what",
    body: <>
      <Rows label="On each trade of the main coin" rows={[
        ["Pons hook fee", "1% of the ETH side. Pons keeps 30% of it and the vault gets 70%."],
        ["Creator tax", "Whatever was set at launch, from 0 to 10%. All of it goes to the vault."],
        ["Early buys", "Pons adds a steep extra tax on buys in the first seconds after a launch, currently 3 seconds. It is split 30 to 70 like the hook fee. The creator’s first buy, made inside the launch, does not pay these fees."],
      ]} />
      <Rows label="When the money reaches the vault" rows={[
        ["Bond budget", "The share fixed at launch. It can only be spent on bonds and the gas to make them."],
        ["Creator", "The rest. Anyone can trigger the payout, and it only ever goes to the creator."],
      ]} />
      <Rows label="Everything else" rows={[
        ["Fees from bond pools", "All to the creator, in main coins and bond tokens, whenever someone collects them."],
        ["Whoever makes a bond", "Their gas back and a small tip, within the limit above."],
        ["Everbond", "Nothing. The contracts take no cut at any step."],
      ]} />
      <h3>A worked example</h3>
      <p>Say people trade 100 ETH of a coin with a 1% creator tax and a 50% share. This is arithmetic, not a forecast.</p>
      <ul>
        <li>The hook fee is 1 ETH. Pons keeps 0.3 ETH and 0.7 ETH goes to the vault.</li>
        <li>The creator tax adds 1 ETH, so the vault receives 1.7 ETH.</li>
        <li>0.85 ETH becomes bond budget and 0.85 ETH belongs to the creator.</li>
        <li>At 0.002 ETH per bond, that budget covers 425 bonds, which spend 0.425 ETH on the main coin. Unused gas money can pay for more.</li>
      </ul>
      <p>You can try other numbers on the <Link href="/wheel">economy wheel</Link>.</p>
    </>,
  },
  {
    id: "change", title: "What can change after launch",
    body: <>
      <h3>Nobody can change</h3>
      <ul>
        <li>The share of creator fees that makes bonds.</li>
        <li>The creator tax and the Pons fee rates, which are fixed for each coin when it launches.</li>
        <li>The vault&rsquo;s code. It has no owner and cannot be upgraded.</li>
        <li>Where the fee budget goes. There is no function that withdraws it.</li>
        <li>Bonds that already exist: their supply, pool, trading fee, name and style.</li>
      </ul>
      <h3>The creator can</h3>
      <ul>
        <li>Switch schedule, and change the wait, spend, reserve and limits.</li>
        <li>Choose the trading fee, style and words for new bonds.</li>
        <li>Pause bonding and start it again.</li>
        <li>Take back top-ups that have not been spent. Anyone can add a top-up, and only the creator can withdraw it.</li>
        <li>Hand the creator role to another wallet. From then on that wallet gets the creator&rsquo;s money and the controls.</li>
      </ul>
      <p>So a creator can stop new bonds by pausing, or by setting a reserve larger than the budget. The locked budget then sits in the vault. The creator still cannot take it.</p>
      <h3>Pons can</h3>
      <p>The owner of the Pons contracts can send a coin&rsquo;s future creator fees to a different address, and can stop new launches. The <Link href="/risks#pons">risks page</Link> has the details.</p>
    </>,
  },
  {
    id: "calls", title: "Calls and profiles",
    body: <>
      <p>A call is a public note that a wallet picked a coin at a certain price. The board contract stores the wallet, the coin, the price in its pool, a reason and the time.</p>
      <ul>
        <li>One call per wallet for each coin. It can never be edited or deleted, not even by the wallet that made it.</li>
        <li>The price is the one in the pool at that moment. A large holder can push it down, make a call and push it back, so a high multiple alone proves nothing.</li>
        <li>It works for any Pons v3 coin paired with ETH, including coins launched elsewhere. It does not work for bonds.</li>
        <li>The multiple next to a call compares the price now with the price then. It does not mean the caller bought anything.</li>
      </ul>
      <p>A profile is a name, a link and a picture style that a wallet writes about itself. Nobody checks them, and two wallets can use the same name, so go by the address. Profiles and follows are public, and old versions stay in the chain&rsquo;s history.</p>
    </>,
  },
  {
    id: "addresses", title: "Contract addresses",
    body: <>
      <p>Everything runs on Robinhood Chain, chain id 4663, and all of the Everbond contracts below are live there. Their addresses were worked out from the code itself, so different code could not sit at them. The <Link href="/activate">contracts page</Link> checks the factory, styles and board each time you open it. The source code of all four is published on Blockscout: open an address below and choose Contract.</p>
      <Rows label="Everbond" rows={[
        ["Factory", contract(FACTORY, "Launches coins and lists every coin with its vault.")],
        ["Vault code", contract(VAULT_CODE, "The code every vault runs. Each coin’s own vault has its own address, which the factory returns from vaultOf(coin).")],
        ["Styles", contract(STYLES, "Shared looks for bond pictures.")],
        ["Board", contract(BOARD, "Calls, follows and profiles.")],
      ]} />
      <Rows label="Contracts run by others" rows={[
        ["Pons factory", contract(PONS_FACTORY, "Creates main coins.")],
        ["Pons fee escrow", contract(PONS_ESCROW, "Holds creator fees after a sweep until the vault claims them.")],
        ["Uniswap v4 pool manager", contract(POOL_MANAGER, "Holds every pool.")],
      ]} />
    </>,
  },
  {
    id: "bot", title: "Run a caller bot",
    body: <>
      <p>A caller bot asks each vault how many bonds are due and makes them. <code>due()</code> gives the number allowed right now. <code>bond(max)</code> makes up to that many and pays the caller back from the budget.</p>
      <Code label="Example caller bot">{BOT}</Code>
      <p>Save it as <code>bot.mts</code>, run <code>npm install viem tsx</code>, set <code>RPC_URL</code> and <code>BOT_KEY</code> in the environment, then run <code>npx tsx bot.mts</code> as often as you like. Use a separate wallet that holds only gas money.</p>
      <ul>
        <li><strong>Pass 10.</strong> A vault takes one call per wait, or one a minute if the wait is longer. A smaller number leaves the rest owed until the next call.</li>
        <li><strong>Leave room for gas.</strong> Another bond can come due before your transaction lands. Set the limit for two more bonds than you simulated.</li>
        <li><strong>due() only sees money already in the vault.</strong> <code>bond()</code> first claims fees waiting in the Pons escrow, so it can succeed while <code>due()</code> still says 0. Simulate <code>bond(10)</code> if you want to catch that.</li>
        <li><strong>You can end up paying.</strong> The refund is the gas measured inside the call plus 60,000, at the base fee plus 10%, plus a tip for each bond: 0.00001 ETH, or a twentieth of the bond&rsquo;s buy if that is less. All of it together stops at what the bonds spend on the main coin, which the ten-minute ceiling can make very small. A priority fee is not refunded.</li>
        <li><strong>Someone can be faster.</strong> If they are, your call fails with <code>NothingDue</code> and you pay for its gas.</li>
        <li>If the caller is a contract, it has to be able to receive ETH.</li>
      </ul>
    </>,
  },
  {
    id: "stuck", title: "When nothing is happening",
    body: <>
      <p>Go down this list in order. The first one that fits is usually the reason.</p>
      <Rows label="Why a coin has no new bonds" rows={[
        ["Nobody is trading", "No trades means no fees and no budget. A top-up pays for bonds without any trading."],
        ["Fees are still at Pons", "Fees wait in the Pons hook until Pons sweeps them. Only Pons can do that for these coins, and it picks the time. Neither you nor Everbond can speed it up."],
        ["Fees are in the escrow", "They have been swept but not claimed. Anyone can claim them for the vault, and making a bond claims them first."],
        ["The budget is too small", "It has to cover the reserve and one full spend. The creator can lower either one, or anyone can add ETH on the coin’s page."],
        ["The schedule is waiting", "The wait is not over, not enough fees have come in, or the price has not made a new high."],
        ["A limit is on", "Bonding is paused, the total limit is reached, or the daily limit is used up until 00:00 UTC."],
        ["Nobody has sent it", "Bonds are due and waiting for a transaction. Press Make a bond on the coin’s page."],
      ]} />
      <p>If launching itself is closed, Pons is not taking new launches. The <Link href="/launch">launch page</Link> says so when that happens. Everbond&rsquo;s own contracts are on-chain and have no switch that closes launching.</p>
    </>,
  },
];

export default function Page() {
  return <Prose title="How Everbond works" lead="What the contracts do, in plain words. If this page and the contracts ever disagree, the contracts are right." sections={SECTIONS} />;
}
