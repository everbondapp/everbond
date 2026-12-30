"use client";
import type { Home } from "@/lib/types";
import s from "./Home.module.css";
import { Oops, useApi } from "./ui";
import { Wheel } from "./Wheel";

export function WheelPage() {
  const { data, error, reload } = useApi<Home>("/api/home", 30);
  return (
    <div className="wrap page">
      <header className="page-head">
        <h1>Economy wheel</h1>
        <p>Follow trading fees from a trade to a new bond and back again. The amounts are worked out from the same rules the contracts follow, so you can set your own and see what one turn does.</p>
      </header>
      <div className={s.turn}><Wheel full coins={data?.coins ?? []} /></div>
      <p className={`soft ${s.count}`}>Each bond is counted at its full spend. Whatever the gas refund does not use stays in the budget, so a vault can make more bonds than shown here.</p>
      {error && !data && <div className={s.after}><Oops text="The calculator still works, but the total that vaults have received so far could not be read." retry={reload} /></div>}
    </div>
  );
}
