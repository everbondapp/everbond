import type { Metadata } from "next";
import { Ranks } from "@/components/Ranks";

export const metadata: Metadata = {
  title: "Ranks",
  description: "Everbond coins ranked by bonds made, creator fees received and market cap.",
};

export default function Page() {
  return (
    <div className="wrap page">
      <header className="page-head">
        <h1>Ranks</h1>
        <p>Everbond coins side by side, using figures read from the chain. A high rank says what has happened so far, not what comes next.</p>
      </header>
      <Ranks />
    </div>
  );
}
