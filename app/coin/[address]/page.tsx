import type { Metadata } from "next";
import { CoinView } from "@/components/CoinView";
import { asAddress } from "@/lib/reply";
import { coinPage, parentOf } from "@/lib/server";

type Props = { params: Promise<{ address: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const address = asAddress((await params).address);
  if (!address) return { title: "Coin" };
  try {
    const parent = await parentOf(address);
    const page = await coinPage(parent ?? address);
    if (!page) return { title: "Coin", robots: { index: false } };
    const bond = parent && page.bonds.find((b) => b.address === address);
    if (parent && !bond) return { title: `Bond of ${page.name}` };
    return bond
      ? { title: `${bond.name} (${bond.symbol})`, description: `A bond of ${page.name} on Robinhood Chain, priced in ${page.symbol}. See its price and trade it with ETH.` }
      : { title: `${page.name} (${page.symbol})`, description: `Price, bonds and trading for ${page.name} on Robinhood Chain.` };
  } catch { return { title: "Coin" }; } // the page itself says what failed and offers a retry
}

export default async function Page({ params }: Props) {
  const { address } = await params;
  return <div className="wrap page"><CoinView key={address} address={address} /></div>;
}
