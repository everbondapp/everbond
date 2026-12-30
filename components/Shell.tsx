"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { GITHUB_URL, X_URL } from "@/lib/site";
import { built, liftCurtain } from "@/lib/stage";
import { Clasp, LASTS, type Phase } from "./Clasp";
import { TokenButton } from "./Token";
import { WalletButton, WalletProvider } from "./wallet";

const MENU = [["/explore", "Coins"], ["/bonds", "Bonds"], ["/map", "Map"], ["/wheel", "Wheel"], ["/styles", "Styles"], ["/ranks", "Ranks"], ["/calls", "Calls"], ["/docs", "Docs"]] as const;

export const Mark = ({ size = 26 }: { size?: number }) => (
  <svg className="mark" width={size * 1.5} height={size} viewBox="0 0 48 32" fill="none" strokeWidth="5" aria-hidden="true">
    <rect x="5" y="6.500" width="22" height="19" rx="9.500" stroke="var(--glow)" />
    <path d="M21 16a9.500 9.500 0 0 1 9.500-9.500h3a9.500 9.500 0 0 1 0 19h-3A9.500 9.500 0 0 1 21 16" stroke="var(--ground)" strokeWidth="8.500" />
    <rect x="21" y="6.500" width="22" height="19" rx="9.500" stroke="var(--ice)" />
    <path d="M22.500 8.200A9.500 9.500 0 0 1 27 16" stroke="var(--ground)" strokeWidth="8.500" />
    <path d="M20.500 7A9.500 9.500 0 0 1 27 16v1" stroke="var(--glow)" />
  </svg>
);

function Search() {
  const router = useRouter();
  const [bad, setBad] = useState(false);
  return (
    <form className="search" onSubmit={(e) => {
      e.preventDefault();
      const q = String(new FormData(e.currentTarget).get("q")).trim();
      if (/^0x[0-9a-fA-F]{40}$/.test(q)) { setBad(false); router.push(`/coin/${q}`); }
      else if (q) { setBad(false); router.push(`/explore?q=${encodeURIComponent(q)}`); }
      else setBad(true);
    }}>
      <input name="q" type="search" placeholder="Name or address" aria-label="Find a coin by name or address" aria-invalid={bad} autoComplete="off" spellCheck={false} />
    </form>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("wait");
  const [menu, setMenu] = useState(false);
  const going = useRef<string | null>(null);

  const claspReady = useRef<() => void>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = useCallback((run: () => void, seconds: number) => { timers.current.push(setTimeout(run, seconds * 1000)); }, []);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  // First visit of a session: wait for the page's own scene, then play the opening. It never holds the page for long.
  useEffect(() => {
    const quick = matchMedia("(prefers-reduced-motion: reduce)").matches || sessionStorage.getItem("everbond.seen");
    if (quick) { setPhase("off"); liftCurtain(); return; }
    let gone = false, begun = false;
    const begin = (play: boolean) => {
      if (begun || gone) return;
      begun = true;
      sessionStorage.setItem("everbond.seen", "1");
      const wait = play ? LASTS.arrive : 0;
      if (play) setPhase("arrive");
      later(() => { setPhase("open"); liftCurtain(); }, wait);
      later(() => setPhase("off"), wait + LASTS.open);
    };
    claspReady.current = () => { void built(1600).then(() => begin(true)); };
    const late = setTimeout(() => begin(false), 3200);
    return () => { gone = true; clearTimeout(late); };
  }, [later]);

  useEffect(() => {
    setMenu(false);
    if (!going.current) return;
    going.current = null;
    if (!location.hash) scrollTo({ top: 0, behavior: "instant" });
    let gone = false;
    void built(900).then(() => {
      if (gone) return;
      setPhase("open");
      later(() => setPhase("off"), LASTS.open);
    });
    return () => { gone = true; };
  }, [path, later]);

  const travel = useCallback((e: React.MouseEvent) => {
    const a = (e.target as Element).closest?.("a");
    if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button || a.target) return;
    const to = new URL(a.href, location.href);
    if (to.origin !== location.origin || to.pathname === location.pathname || to.pathname.startsWith("/api")) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    e.preventDefault();
    if (going.current) return;
    going.current = to.pathname;
    router.prefetch(to.pathname);
    setPhase("close");
    later(() => router.push(to.pathname + to.search + to.hash), LASTS.close);
    setTimeout(() => { if (going.current) { going.current = null; setPhase("off"); } }, 6000); // never trap the page behind the clasp
  }, [router, later]);

  return (
    <WalletProvider>
      <div onClickCapture={travel}>
        <a className="skip" href="#main">Skip to content</a>
        <header className="top">
          <Link href="/" className="brand" aria-label="Everbond home"><Mark /><span>Everbond</span></Link>
          <nav id="menu" className="menu" data-open={menu} aria-label="Main">
            {MENU.map(([href, label]) => <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>{label}</Link>)}
            <Link href="/mine" aria-current={path === "/mine" ? "page" : undefined}>My coins</Link>
          </nav>
          <Search />
          <TokenButton />
          <Link href="/launch" className="btn small glow">Launch</Link>
          <WalletButton />
          <button className="burger" aria-expanded={menu} aria-controls="menu" aria-label="Menu" onClick={() => setMenu(!menu)}><i /><i /></button>
        </header>
        <main id="main" tabIndex={-1} key={path}>{children}</main>
        <footer className="foot">
          <div className="foot-in">
            <div><Mark size={30} /><p className="soft">Everbond runs on Robinhood Chain and launches main coins through Pons. It is not affiliated with Robinhood Markets, Inc. or Pons Labs, LLC.</p></div>
            <nav aria-label="Footer"><Link href="/launch">Launch</Link><Link href="/wheel">Economy wheel</Link><Link href="/docs">Docs</Link><Link href="/risks">Risks</Link><Link href="/activate">Contracts</Link><a href={X_URL} target="_blank" rel="noreferrer">X</a>{GITHUB_URL && <a href={GITHUB_URL} target="_blank" rel="noreferrer">GitHub</a>}</nav>
          </div>
          <p className="legal"><span>© 2026 Evergreen Currency Labs LLC</span><span>New coins can lose all of their value. Nothing here is financial advice.</span></p>
        </footer>
      </div>
      <Clasp phase={phase} onReady={() => claspReady.current?.()} />
    </WalletProvider>
  );
}
