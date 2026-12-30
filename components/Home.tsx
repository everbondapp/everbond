"use client";
import Link from "next/link";
import { useMemo } from "react";
import { BUILT_IN } from "@/lib/art";
import { eth, ethText, num, usd } from "@/lib/format";
import type { Bond, Coin, Home as HomeData, Style } from "@/lib/types";
import { Forecast } from "./Forecast";
import s from "./Home.module.css";
import Links3D from "./Links3D";
import { Pair3D } from "./Pair3D";
import { BondTile, CoinLine, Empty, NotOpen, Oops, useApi } from "./ui";
import { Wheel } from "./Wheel";

/** Real bonds, latest first, each with the coin it is priced in. */
function newest(coins: Coin[], bonds: Bond[]) {
  const byAddress = new Map(coins.map((c) => [c.address, c]));
  return bonds.flatMap((bond) => { const coin = byAddress.get(bond.coin); return coin ? [{ bond, coin }] : []; }).sort((a, b) => b.bond.at - a.bond.at || b.bond.index - a.bond.index);
}

function Live({ data, error, reload, styles }: { data: HomeData | null; error: string | null; reload: () => void; styles: Style[] | null }) {
  if (!data) return error ? <Oops text={error} retry={reload} /> : <div className="wait" role="status" aria-label="Loading live figures" />;
  if (!data.open) return <NotOpen />;
  const { coins, bonds, block, ethUsd } = data;
  if (!coins.length) {
    return (
      <Empty title="No coins yet" action={<Link className="btn small glow" href="/launch">Launch coin</Link>}>
        The contracts are open. The first coin launched will show here, along with every bond it makes.
      </Empty>
    );
  }

  const made = coins.reduce((n, c) => n + (c.vault?.bondCount ?? 0), 0);
  const fees = coins.reduce((n, c) => n + BigInt(c.vault?.totalFees ?? 0), 0n);
  return (
    <>
      <section aria-label="Live figures">
        <dl className={`facts ${s.facts}`}>
          <div><dt>Coins launched</dt><dd className="num">{num(data.coinCount)}</dd></div>
          <div><dt>Bonds made</dt><dd className="num">{num(made)}</dd></div>
          <div><dt>Creator fees received by vaults</dt><dd className="num">{ethText(eth(fees))}</dd></div>
          <div><dt>ETH price</dt><dd className="num">{usd(ethUsd)}</dd></div>
        </dl>
        <p className={`dim ${s.read}`}>
          {error ? `The last refresh failed. These figures are from block ${block.toLocaleString("en-US")}.` : `Read from Robinhood Chain at block ${block.toLocaleString("en-US")}. Refreshes every 15 seconds.`}
          {data.coinCount > coins.length && ` Bonds and fees cover the ${coins.length} newest coins.`}
        </p>
      </section>

      <section className="stack" aria-labelledby="new-bonds">
        <div className={`row between ${s.head}`}>
          <div className={s.title}><h2 id="new-bonds">Newest bonds</h2><p className="soft">Fresh from the chain, with their market caps.</p></div>
          {made > 0 && <Link className="btn small quiet" href="/bonds">See all bonds</Link>}
        </div>
        {bonds.length
          ? <div className={`grid ${s.bonds}`}>{newest(coins, bonds).slice(0, 12).map(({ bond, coin }) => <BondTile key={bond.address} bond={bond} coin={coin} styles={styles} />)}</div>
          : <Empty title="No bonds yet">A coin&apos;s first bond appears once its vault has budget and its schedule says one is due.</Empty>}
      </section>

      <section className="stack" aria-labelledby="new-coins">
        <div className={`row between ${s.head}`}>
          <div className={s.title}><h2 id="new-coins">Newest coins</h2><p className="soft">Budget is the ETH a vault can still spend on bonds.</p></div>
          <Link className="btn small quiet" href="/explore">See all coins</Link>
        </div>
        <div className="list">{coins.slice(0, 6).map((c) => <CoinLine key={c.address} coin={c} usd={ethUsd} />)}</div>
      </section>
    </>
  );
}

function Questions() {
  return (
    <section className={s.ask} aria-labelledby="questions">
      <h2 id="questions">Questions people ask</h2>
      <div>
        <details>
          <summary>What is a bond?</summary>
          <p>A token with a fixed supply of 1 billion, priced in its main coin instead of ETH. Its whole supply goes into a Uniswap pool that the vault has no way to empty. It is not a loan, and it pays no interest.</p>
        </details>
        <details>
          <summary>Where does Pons come in?</summary>
          <p>Pons is a token launchpad on Robinhood Chain. Everbond launches your coin there and names the coin&apos;s own vault as the address that receives its creator fees.</p>
        </details>
        <details>
          <summary>How much of the fees makes bonds?</summary>
          <p>Between 10% and 100% of what the vault receives. The creator picks the share at launch and it never changes. The rest belongs to the creator.</p>
        </details>
        <details>
          <summary>Who makes the bonds?</summary>
          <p>Anyone can. When a bond is due, any wallet can trigger it, and the vault pays back the gas plus a small tip. That refund is never more than the bond spends on the coin.</p>
        </details>
        <details>
          <summary>What can a creator change later?</summary>
          <p>The schedule, the spend per bond, the style, the words that names are made from, and whether bonding is paused. Budget that came from fees can only be spent on bonds. ETH that someone added by hand can be withdrawn by the creator.</p>
        </details>
        <details>
          <summary>Does Everbond take a fee?</summary>
          <p>No. You pay the Pons launch fee and the network&apos;s gas. The factory contract has no owner, no upgrade path and no fee of its own.</p>
        </details>
        <details>
          <summary>When do new bonds stop?</summary>
          <p>When the budget runs out, the creator pauses the vault, or the coin reaches the limit its creator set. The budget depends on people trading the coin, so when trading stops, new bonds stop too.</p>
        </details>
        <details>
          <summary>Can I lose money?</summary>
          <p>Yes. A new coin can lose all of its value, and a bond is priced in its main coin, so a fall in the coin pulls the bond down too. <Link className="link" href="/risks">Read the risks</Link> before you buy or launch anything.</p>
        </details>
      </div>
    </section>
  );
}

export function Home() {
  const { data, error, reload } = useApi<HomeData>("/api/home", 15);
  const styles = useApi<Style[]>("/api/styles").data;
  // Real bonds ride the chain in the hero as soon as there are any.
  const live = useMemo(() => (data?.open ? newest(data.coins, data.bonds) : []).flatMap(({ bond }) => {
    const style = styles?.[bond.styleId] ?? BUILT_IN[bond.styleId];
    return style ? [{ seed: bond.seed, palette: style.palette, form: style.form }] : [];
  }), [data, styles]);
  return (
    <>
      <section className="hero"><div className="hero-pin">
        <Links3D live={live} />
        <div className="hero-text">
          <h1>Launch one coin. <br />It keeps making more.</h1>
          <p>Start your coin on Pons. Every trade pays a fee, and a share of that fee keeps creating new tokens that trade against your coin. We call them bonds.</p>
          <div className="row">
            <Link className="btn glow" href="/launch">Launch coin</Link>
            <Link className="btn quiet" href="/explore">See coins</Link>
          </div>
        </div>
      </div></section>

      <div className={`wrap page ${s.sections}`}>
        <Live data={data} error={error} reload={reload} styles={styles} />

        <section className="stack" aria-labelledby="forecast">
          <div className={s.title}>
            <h2 id="forecast">What today&apos;s trading could make</h2>
            <p className="soft">These coins are trading on Pons right now. Pick one, set the share, and see how many bonds a day like this would pay for.</p>
          </div>
          <Forecast ethUsd={data?.ethUsd ?? 0} ours={data?.coins ?? []} failed={data ? null : error} retry={reload} />
        </section>

        <section className={s.how} aria-labelledby="how">
          <div className={s.title}>
            <h2 id="how">How trading turns into bonds</h2>
            <p className="soft">Pick a stop to see what happens there. The amounts are an example, not live figures, and you can <Link className="link" href="/wheel">try your own numbers</Link>.</p>
          </div>
          <div className={s.turn}><Wheel /></div>
        </section>

        <Questions />

        <section className={s.close} aria-labelledby="close">
          <div className={s.closeText}>
            <h2 id="close">Give your coin a vault of its own</h2>
            <p>Choose a name, the share of fees that makes bonds, and how often they appear. One transaction creates the coin and its vault.</p>
            <Link className={`btn ${s.dark}`} href="/launch">Launch coin</Link>
          </div>
          <Pair3D className={s.meet} />
        </section>
      </div>
    </>
  );
}
