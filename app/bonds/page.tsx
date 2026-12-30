import type { Metadata } from "next";
import { Bonds } from "@/components/Bonds";

export const metadata: Metadata = {
  title: "Bonds",
  description: "Every token made by an Everbond vault. Each one is priced in its main coin and has its whole supply locked in a pool.",
};

export default function Page() {
  return (
    <div className="wrap page">
      <header className="page-head">
        <h1>Bonds</h1>
        <p>A bond is a token made by a coin&rsquo;s vault. It is priced in that coin, and its whole supply starts in a pool whose liquidity can never be withdrawn. Each picture comes from the bond&rsquo;s own seed on the chain.</p>
      </header>
      <Bonds />
    </div>
  );
}
