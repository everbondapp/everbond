import type { Metadata } from "next";
import Link from "next/link";
import { Prose, type Section } from "@/components/Prose";

export const metadata: Metadata = {
  title: "Risks",
  description: "What can go wrong with coins and bonds on Everbond, who controls what, and what nobody can undo.",
  alternates: { canonical: "/risks" },
};

const SECTIONS: Section[] = [
  {
    id: "zero", title: "Coins and bonds can go to zero",
    body: <>
      <p>A new coin can lose all of its value within minutes. Nothing backs its price except the people willing to buy it.</p>
      <p>A bond is priced in its main coin, so its value falls when either of them falls. Its pool can only pay sellers with the main coins that buyers have put in. If few people have bought, you may not be able to sell for anything close to the price you see.</p>
      <p>Market caps on this site are the price multiplied by the full supply. They are not money that anyone could take out.</p>
    </>,
  },
  {
    id: "name", title: "A bond is not a debt",
    body: <p>We call these tokens bonds because they are tied to a main coin. They pay no interest, have no maturity date and give no claim on Everbond, the creator, Pons or anyone else.</p>,
  },
  {
    id: "audit", title: "The contracts have no outside audit",
    body: <>
      <p>We tested the Everbond contracts ourselves against a copy of the live chain. No outside firm has reviewed them. They may contain mistakes that cost you money.</p>
      <p>Nobody can upgrade or switch off the vault of a coin that has launched. That protects you from a change of rules. It also means a mistake in the code could not be fixed for that coin.</p>
    </>,
  },
  {
    id: "pons", title: "Pons controls part of the path",
    body: <>
      <p>Main coins are launched and traded through contracts that Pons runs. Everbond has no say over them.</p>
      <ul>
        <li><strong>Sweeping.</strong> Creator fees wait in the Pons hook until Pons sweeps them. For coins launched here only Pons can do it, whenever it chooses. If it stops, the vault receives nothing.</li>
        <li><strong>Who gets the fees.</strong> The owner of the Pons contracts can change a coin&rsquo;s fee recipient after launch. That sends future fees, and any not yet swept, somewhere other than the vault, and bonds would stop once the budget ran out. The owner has to wait a set time after launch. On 30 December 2026 that was one hour, but the owner can shorten it to nothing without notice, so do not count on it.</li>
        <li><strong>New launches.</strong> Pons can stop launches, change the launch fee and change the terms for new coins at any time.</li>
        <li><strong>Upgrades.</strong> The owner can replace the code of the Pons factory, after giving at least 8 hours&rsquo; notice on-chain.</li>
      </ul>
      <p>Money that has already reached a vault is out of Pons&rsquo;s hands.</p>
    </>,
  },
  {
    id: "front", title: "Budget buys can be front-run",
    body: <>
      <p>When a bond is made, the vault buys the main coin at whatever the price is at that moment, with no price limit. Someone who sees it coming can buy just before and sell just after, so the vault gets fewer coins for its money.</p>
      <p>Each of these buys is small, at most 0.025 ETH, and one transaction makes 10 bonds at most. There is also a ceiling: one transaction spends no more than a quarter of a percent of the ETH depth of its coin&rsquo;s pool. The ceiling takes ten minutes to refill after a buy, so within any ten minutes a vault can spend almost twice that. In our own tests, buying just before one of these transactions and selling just after lost money at every size we tried. We cannot promise that it holds in every market.</p>
      <p><strong>Holding through many of them is different.</strong> A vault&rsquo;s buys push the price up, and whoever already holds the coin can sell into that. In one of our tests, holding a large position through about twenty buys did make a profit. The creator can do this too, and can speed the buys up by changing the schedule. The ceiling slows it down. It does not prevent it.</p>
      <p>Someone can also push the price up for a moment to set off the Highs schedule, so the vault buys while the price is raised.</p>
    </>,
  },
  {
    id: "stop", title: "New bonds can stop",
    body: <>
      <p>Bonds are paid for by trading fees. When trading stops, the budget runs out and so do new bonds. The buys that bonds make pay fees too, but those bring back only a small part of what was spent.</p>
      <p>The creator can also pause bonding or change the schedule at any time. The locked budget cannot be withdrawn, but it can sit unused for good.</p>
    </>,
  },
  {
    id: "creators", title: "Nobody checks creators",
    body: <>
      <p>Anyone can launch. Names, pictures, descriptions, links and profiles are written by the people who post them, and Everbond does not review them. A coin can copy the name and picture of another coin or of a real company. Check the address.</p>
      <p>A creator may hold a large part of the supply and can sell it at any time. A call shows that a wallet picked a coin. It is not a recommendation, and the caller may hold the coin.</p>
    </>,
  },
  {
    id: "data", title: "What you see here can be late or missing",
    body: <>
      <p>This site reads the chain through a public RPC server and gets some market data from GeckoTerminal. Either can be slow, limit requests, go down or be wrong. When a read fails the page says so, but a number can still be out of date by the time you act on it. Check the amounts in your wallet before you sign.</p>
      <p>Coin pictures load straight from wherever their creators host them, so those servers can see your IP address.</p>
    </>,
  },
  {
    id: "wallet", title: "Transactions cannot be undone",
    body: <>
      <p>Once a transaction is confirmed, nobody can reverse it or give the money back. That includes a launch with a typing mistake and tokens sent to the wrong address. You pay gas even when a transaction fails.</p>
      <p>This site only asks your wallet to connect and to sign transactions. Never type your recovery phrase into any website, including this one.</p>
    </>,
  },
  {
    id: "advice", title: "This is not advice",
    body: <>
      <p>Nothing on this site is financial, legal or tax advice, or an offer to buy or sell anything. Rules on tokens differ from place to place, and following the ones that apply to you is up to you. Only use money you can afford to lose.</p>
      <p>Everbond is operated by Evergreen Currency Labs LLC. It is not affiliated with, endorsed by or sponsored by Robinhood Markets, Inc. or Pons Labs, LLC.</p>
      <p>The <Link href="/docs">docs</Link> explain how each part works.</p>
    </>,
  },
];

export default function Page() {
  return <Prose title="Risks" lead="Read this before you launch, buy or call a coin. You can lose everything you put in." sections={SECTIONS} />;
}
