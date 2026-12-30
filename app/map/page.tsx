import type { Metadata } from "next";
import { BondMap } from "@/components/BondMap";

export const metadata: Metadata = {
  title: "Map",
  description: "A map of every Everbond coin with its bonds linked around it in the order they were made.",
};

export default function Page() {
  return (
    <div className="wrap page">
      <header className="page-head">
        <h1>Map</h1>
        <p>Each coin sits inside a chain, and every link is one of its bonds. The first bond is at the top of the inner ring. Later ones follow clockwise, then start the next ring out.</p>
      </header>
      <BondMap />
    </div>
  );
}
