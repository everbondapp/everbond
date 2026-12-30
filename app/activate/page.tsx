import type { Metadata } from "next";
import { Activate } from "@/components/Activate";

export const metadata: Metadata = {
  title: "Contracts",
  description: "The three Everbond contracts on Robinhood Chain: what each one does, its fixed address, and a live check that it is on-chain.",
};

export default function Page() {
  return <div className="wrap page"><Activate /></div>;
}
