import type { Metadata } from "next";
import { Suspense } from "react";
import { Explore } from "@/components/Explore";

export const metadata: Metadata = {
  title: "Coins",
  description: "Coins launched on Everbond with their market cap, bonds and bond budget, and the busiest coins on Pons right now.",
};

export default function Page() {
  return (
    <div className="wrap page">
      <header className="page-head">
        <h1>Coins</h1>
        <p>Each Everbond coin has a vault that turns part of its trading fees into new bonds. Open one to trade it, see its bonds or make the next one.</p>
      </header>
      <Suspense fallback={<div className="wait" role="status" aria-label="Loading coins" />}><Explore /></Suspense>
    </div>
  );
}
