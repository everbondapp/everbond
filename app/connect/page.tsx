import type { Metadata } from "next";
import { getAddress, isAddress } from "viem";
import { Connect } from "@/components/Connect";
import { TOKEN } from "@/lib/site";

export const metadata: Metadata = {
  title: "Give a coin a vault",
  description: "For a coin that was launched on Pons without Everbond: make it a vault, then send its creator fees there.",
  robots: { index: false },
};

export default async function Page({ searchParams }: { searchParams: Promise<{ coin?: string | string[] }> }) {
  const { coin } = await searchParams;
  const asked = typeof coin === "string" && isAddress(coin, { strict: false }) ? getAddress(coin) : TOKEN;
  return <div className="wrap page"><Connect coin={asked || null} /></div>;
}
