"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Address, Hex } from "viem";
import { BUILT_IN } from "@/lib/art";
import { ethText, num, pictures as sources, usd } from "@/lib/format";
import type { Bond, Coin, Home, Style } from "@/lib/types";
import s from "./Browse.module.css";
import { Art, Empty, Face, NotOpen, Oops, useApi } from "./ui";

/* ---------------------------------------------------------------- geometry
   A coin is a disc. Its bonds are the links of a chain laid in rings around it: bond 1 at the top of
   the inner ring, then clockwise, then the next ring out. A bond's place depends only on its number. */

const DISC = 30, FIRST = 56, STEP = 22, PITCH = 15, GAP = 52;
const Q = Math.PI / 2, TAU = Math.PI * 2;
const GROUND = "#04060a", OLDER = "#4d5a72";

type Ring = { r: number; n: number; start: number };
const rings: Ring[] = [];
function ring(k: number): Ring {
  while (rings.length <= k) {
    const r = FIRST + rings.length * STEP, last = rings.at(-1);
    rings.push({ r, n: 2 * Math.round((TAU * r) / PITCH / 2), start: last ? last.start + last.n : 0 }); // even, so the weave closes
  }
  return rings[k];
}
const ringOf = (index: number) => { let k = 0; while (ring(k).start + ring(k).n <= index) k++; return k; };

type Spot = { coin: Coin; x: number; y: number; reach: number; count: number; known: Map<number, { bond: Bond; ink: string }> };
type Hit = { coin: Address; index: number | null };
type Point = { x: number; y: number };
const same = (a: Hit | null, b: Hit | null) => a?.coin === b?.coin && a?.index === b?.index;

const luminance = (hex: string) => {
  const [r, g, b] = [0, 2, 4].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const floor = luminance(GROUND.slice(1)) + 0.05;
/** One of the bond's own colours, chosen by its seed among those that can be seen on the map. */
function inkOf(seed: Hex, palette: Hex) {
  const all = [0, 1, 2, 3].map((i) => palette.slice(2 + i * 6, 8 + i * 6));
  const clear = all.slice(1).filter((c) => (luminance(c) + 0.05) / floor >= 4);
  if (clear.length) return `#${clear[parseInt(seed.slice(2, 4), 16) % clear.length]}`;
  return `#${all.sort((a, b) => luminance(b) - luminance(a))[0]}`;
}

/** Lays coins out from the middle in launch order, each in the first free place on a sunflower spiral. */
function arrange(sizes: number[], wide: boolean): Point[] {
  const placed: (Point & { reach: number })[] = [];
  const sx = wide ? 1.4 : 0.8, sy = wide ? 0.75 : 1.2;
  for (const reach of sizes) {
    for (let k = 0; ; k++) {
      const a = k * 2.399963, d = 34 * Math.sqrt(k);
      const x = Math.cos(a) * d * sx, y = Math.sin(a) * d * sy;
      if (placed.some((p) => (p.x - x) ** 2 + (p.y - y) ** 2 < (p.reach + reach + GAP) ** 2)) continue;
      placed.push({ x, y, reach });
      break;
    }
  }
  return placed;
}

/* ---------------------------------------------------------------- drawing and input */

type View = { x: number; y: number; z: number };
type Engine = { set(spots: Spot[]): void; zoom(by: number): void; fit(): void; go(coin: Address): void; stop(): void };

function startMap(box: HTMLElement, canvas: HTMLCanvasElement, on: { hit(h: Hit | null): void; open(h: Hit): void }): Engine {
  const ctx = canvas.getContext("2d")!;
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => css.getPropertyValue(name).trim();
  const EMBER = color("--glow"), BONE = color("--ice"), SOFT = color("--soft"), LINE = color("--line"), RAISE = color("--raise2");
  const fonts = getComputedStyle(document.body).fontFamily;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const pictures = new Map<string, HTMLCanvasElement | null>();
  const stops = new AbortController();
  const { signal } = stops;

  let spots: Spot[] = [], hit: Hit | null = null;
  let w = 0, h = 0, dpr = 0, frame = 0, moved = false, least = 0.05;
  let view: View = { x: 0, y: 0, z: 1 };
  let glide: { from: View; to: View; at: number } | null = null;

  const redraw = () => { frame ||= requestAnimationFrame(draw); };
  const far = () => PITCH * view.z < 4.5; // too small to tell links apart
  const clampZ = (z: number) => Math.min(7, Math.max(least, z));

  function fitted(): View {
    if (!spots.length || !w || !h) return { x: 0, y: 0, z: 1 };
    const l = Math.min(...spots.map((p) => p.x - p.reach)), r = Math.max(...spots.map((p) => p.x + p.reach));
    const t = Math.min(...spots.map((p) => p.y - p.reach)), b = Math.max(...spots.map((p) => p.y + p.reach));
    const z = Math.min((w - 48) / (r - l), (h - 140) / (b - t), 2.2);
    return { x: (l + r) / 2, y: (t + b) / 2 + 44 / z, z }; // the name and the readout need the room below
  }
  function keepInside() {
    const all = spots.reduce((m, p) => Math.max(m, Math.hypot(p.x, p.y) + p.reach), 0);
    view.x = Math.min(all, Math.max(-all, view.x)); view.y = Math.min(all, Math.max(-all, view.y));
  }
  function moveTo(to: View) {
    glide = calm.matches ? null : { from: view, to, at: performance.now() };
    if (!glide) view = { ...to };
    redraw();
  }
  function zoomAt(p: Point, by: number) {
    const z = clampZ(view.z * by), x = view.x + (p.x - w / 2) / view.z, y = view.y + (p.y - h / 2) / view.z;
    view = { x: x - (p.x - w / 2) / z, y: y - (p.y - h / 2) / z, z };
    keepInside(); moved = true; glide = null; redraw();
  }

  function find(p: Point): Hit | null {
    const wx = view.x + (p.x - w / 2) / view.z, wy = view.y + (p.y - h / 2) / view.z;
    for (const spot of spots) {
      const dx = wx - spot.x, dy = wy - spot.y, d = Math.hypot(dx, dy);
      if (d > spot.reach + 6 / view.z) continue;
      const coin = spot.coin.address;
      if (far() || d < FIRST - STEP / 2) return { coin, index: null };
      const { n, start } = ring(Math.max(0, Math.round((d - FIRST) / STEP)));
      const index = start + (Math.round((((Math.atan2(dy, dx) + Q + TAU) % TAU) / TAU) * n) % n);
      return { coin, index: index < spot.count ? index : null };
    }
    return null;
  }
  function setHit(next: Hit | null) {
    canvas.style.cursor = next ? "pointer" : "grab";
    if (same(hit, next)) return;
    hit = next; on.hit(next); redraw();
  }

  /** Logos are drawn once into a small square, so panning never rescales a large picture. */
  function picture(coin: Coin) {
    if (pictures.has(coin.address)) return pictures.get(coin.address)!;
    pictures.set(coin.address, null);
    const urls = sources(coin.logo, coin.address);
    if (!urls.length) return null;
    const img = new Image();
    img.referrerPolicy = "no-referrer";
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight), small = document.createElement("canvas"), c = small.getContext("2d");
      if (!side || !c || signal.aborted) return;
      small.width = small.height = 256;
      c.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
      pictures.set(coin.address, small); redraw();
    };
    img.onerror = () => { const next = urls.shift(); if (next && !signal.aborted) img.src = next; };
    img.src = urls.shift()!;
    return null;
  }

  /** Links alternate between seen flat (an open loop) and seen on edge (a bar), like a real chain. */
  function link(x: number, y: number, a: number, flat: boolean) {
    const half = flat ? 5.5 : 7, dx = Math.cos(a) * half, dy = Math.sin(a) * half;
    if (!flat) { ctx.moveTo(x - dx, y - dy); ctx.lineTo(x + dx, y + dy); return; }
    ctx.moveTo(x + dx + Math.cos(a - Q) * 5.5, y + dy + Math.sin(a - Q) * 5.5);
    ctx.arc(x + dx, y + dy, 5.5, a - Q, a + Q); ctx.arc(x - dx, y - dy, 5.5, a + Q, a + 3 * Q); ctx.closePath();
  }
  const place = (spot: Spot, index: number) => {
    const { r, n, start } = ring(ringOf(index)), a = ((index - start) / n) * TAU - Q;
    return { x: spot.x + Math.cos(a) * r, y: spot.y + Math.sin(a) * r, a: a + Q, flat: (index - start) % 2 === 0 };
  };

  function drawSpot(spot: Spot) {
    const lastRing = spot.count ? ringOf(spot.count - 1) : 0, end = ring(lastRing);
    const on = hit?.coin === spot.coin.address ? hit : null;
    if (far()) {
      ctx.strokeStyle = EMBER; ctx.lineWidth = 7; ctx.globalAlpha = on ? 1 : 0.75; ctx.beginPath();
      for (let k = 0; k <= lastRing && spot.count; k++) {
        const { r, n, start } = ring(k), filled = Math.min(1, (spot.count - start) / n);
        ctx.moveTo(spot.x, spot.y - r); ctx.arc(spot.x, spot.y, r, -Q, -Q + TAU * filled);
      }
      ctx.stroke(); ctx.globalAlpha = 1;
    } else {
      if (spot.count < end.start + end.n) { // the track the next bonds will fill
        ctx.strokeStyle = LINE; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(spot.x, spot.y, end.r, 0, TAU); ctx.stroke();
      }
      const inView = (x: number, y: number) => Math.abs((x - view.x) * view.z) < w / 2 + 20 * view.z && Math.abs((y - view.y) * view.z) < h / 2 + 20 * view.z;
      ctx.lineCap = "round"; ctx.strokeStyle = OLDER;
      if (spot.count > spot.known.size) for (const flat of [true, false]) {
        ctx.lineWidth = flat ? 2.8 : 4.4; ctx.beginPath();
        for (let k = 0; k <= lastRing; k++) {
          const { r, n, start } = ring(k), stop = Math.min(n, spot.count - start);
          for (let i = flat ? 0 : 1; i < stop; i += 2) {
            if (spot.known.has(start + i)) continue;
            const a = (i / n) * TAU - Q, x = spot.x + Math.cos(a) * r, y = spot.y + Math.sin(a) * r;
            if (inView(x, y)) link(x, y, a + Q, flat);
          }
        }
        ctx.stroke();
      }
      for (const pass of [true, false]) for (const [index, { ink }] of spot.known) {
        const p = place(spot, index);
        if (p.flat !== pass || !inView(p.x, p.y)) continue;
        ctx.strokeStyle = ink; ctx.lineWidth = pass ? 2.8 : 4.4; ctx.beginPath(); link(p.x, p.y, p.a, pass); ctx.stroke();
      }
      if (on && on.index !== null && on.index < spot.count) {
        const p = place(spot, on.index), ink = spot.known.get(on.index)?.ink ?? OLDER;
        for (const [style, extra] of [[GROUND, 9], [BONE, 5], [ink, 0]] as const) {
          ctx.strokeStyle = style; ctx.lineWidth = (p.flat ? 3 : 4.6) + extra; ctx.beginPath(); link(p.x, p.y, p.a, p.flat); ctx.stroke();
        }
      }
    }

    ctx.fillStyle = RAISE; ctx.beginPath(); ctx.arc(spot.x, spot.y, DISC, 0, TAU); ctx.fill();
    const pic = DISC * view.z > 7 ? picture(spot.coin) : null;
    if (pic) {
      ctx.save(); ctx.clip(); ctx.drawImage(pic, spot.x - DISC, spot.y - DISC, DISC * 2, DISC * 2); ctx.restore();
    } else if (DISC * view.z > 11) {
      ctx.fillStyle = SOFT; ctx.font = `600 21px ${fonts}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText([...spot.coin.symbol].slice(0, 2).join("") || "?", spot.x, spot.y + 1);
    }
    if (on && on.index === null) { ctx.strokeStyle = BONE; ctx.lineWidth = 2.5 / Math.min(1, view.z); ctx.beginPath(); ctx.arc(spot.x, spot.y, DISC + 3, 0, TAU); ctx.stroke(); }
  }

  function draw() {
    frame = 0;
    if (!w || !h) return;
    if (glide) {
      const t = Math.min(1, (performance.now() - glide.at) / 320), e = 1 - (1 - t) ** 3, { from, to } = glide;
      view = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, z: from.z * (to.z / from.z) ** e };
      if (t < 1) redraw(); else glide = null;
    }
    const { x, y, z } = view;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * (w / 2 - x * z), dpr * (h / 2 - y * z));
    const visible = spots.filter((p) => Math.abs(p.x - x) * z < w / 2 + (p.reach + 60) * z && Math.abs(p.y - y) * z < h / 2 + p.reach * z + 40);
    visible.forEach(drawSpot);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    for (const p of visible) {
      if (p.reach * z < 30 && hit?.coin !== p.coin.address) continue;
      const px = w / 2 + (p.x - x) * z, py = h / 2 + (p.y + p.reach - y) * z + 16;
      const letters = [...p.coin.name], name = letters.length > 22 ? `${letters.slice(0, 21).join("")}…` : p.coin.name;
      ctx.fillStyle = BONE; ctx.font = `600 14px ${fonts}`; ctx.fillText(name, px, py);
      if (z > 0.75) { ctx.fillStyle = SOFT; ctx.font = `400 13px ${fonts}`; ctx.fillText(bondWord(p.count), px, py + 17); }
    }
  }

  function measure() {
    const nw = box.clientWidth, nh = box.clientHeight, nd = Math.min(3, devicePixelRatio || 1);
    if (nw === w && nh === h && nd === dpr) return;
    [w, h, dpr] = [nw, nh, nd];
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    refit();
    cancelAnimationFrame(frame); draw(); // setting the size clears the canvas, so paint before the browser does
  }
  function refit() {
    const f = fitted();
    least = Math.min(0.8, f.z * 0.8);
    if (!moved) { view = f; glide = null; }
  }

  const watch = new ResizeObserver(measure);
  watch.observe(box);
  // The pixel ratio can change without a resize, when the window moves to another screen.
  const ratio = () => { matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener("change", () => { if (!signal.aborted) { measure(); ratio(); } }, { once: true, signal }); };
  ratio();
  document.fonts?.ready.then(() => { if (!signal.aborted) redraw(); });

  const at = (e: { clientX: number; clientY: number }): Point => { const b = canvas.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  const fingers = new Map<number, Point>();
  let from: Point = { x: 0, y: 0 }, dragged = false;

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, at(e)); glide = null;
    if (fingers.size === 1) { from = at(e); dragged = false; } else dragged = true;
  }, { signal });
  canvas.addEventListener("pointermove", (e) => {
    const p = at(e), old = fingers.get(e.pointerId);
    if (!old) { if (e.pointerType === "mouse") setHit(find(p)); return; }
    if (fingers.size === 1) {
      if (!dragged && Math.hypot(p.x - from.x, p.y - from.y) < (e.pointerType === "mouse" ? 4 : 9)) return;
      dragged = moved = true; canvas.style.cursor = "grabbing";
      view = { ...view, x: view.x - (p.x - old.x) / view.z, y: view.y - (p.y - old.y) / view.z };
      keepInside(); redraw();
    } else if (fingers.size === 2) {
      const other = [...fingers].find(([id]) => id !== e.pointerId)![1];
      const before = Math.hypot(old.x - other.x, old.y - other.y), after = Math.hypot(p.x - other.x, p.y - other.y);
      view = { ...view, x: view.x - (p.x - old.x) / 2 / view.z, y: view.y - (p.y - old.y) / 2 / view.z };
      zoomAt({ x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 }, before > 1 ? after / before : 1);
    }
    fingers.set(e.pointerId, p);
  }, { signal });
  const lift = (e: PointerEvent) => {
    if (!fingers.delete(e.pointerId) || fingers.size) return;
    const p = at(e), found = find(p);
    if (e.type === "pointercancel") return;
    if (dragged) { if (e.pointerType === "mouse") setHit(found); return; }
    // A mouse has already shown what it points at. A finger has not, so its first tap only selects.
    if (found && (e.pointerType === "mouse" || same(found, hit))) on.open(found); else setHit(found);
  };
  canvas.addEventListener("pointerup", lift, { signal });
  canvas.addEventListener("pointercancel", lift, { signal });
  canvas.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !fingers.size) setHit(null); }, { signal });
  canvas.addEventListener("wheel", (e) => {
    const step = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? h : 1), by = Math.exp(-step * (e.ctrlKey ? 0.01 : 0.0016));
    // At either end of the zoom the wheel goes back to scrolling the page.
    if (clampZ(view.z * by) === view.z) { if (e.ctrlKey) e.preventDefault(); return; }
    e.preventDefault(); zoomAt(at(e), by); setHit(find(at(e)));
  }, { passive: false, signal });
  // Safari on a Mac reports a trackpad pinch only through its own gesture events.
  let pinch = 1;
  const gesture = (e: Event) => {
    if (fingers.size) return;
    e.preventDefault();
    const g = e as Event & { scale: number; clientX: number; clientY: number };
    if (e.type === "gesturechange") zoomAt(at(g), g.scale / pinch);
    pinch = g.scale;
  };
  canvas.addEventListener("gesturestart", gesture, { signal });
  canvas.addEventListener("gesturechange", gesture, { signal });

  const middle = () => ({ x: w / 2, y: h / 2 });
  const zoom = (by: number) => { const start = glide ? glide.to : view; zoomTo({ ...start, z: clampZ(start.z * by) }); };
  const zoomTo = (to: View) => { moved = true; moveTo(to); };
  const fit = () => { moved = false; moveTo(fitted()); };
  canvas.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (move) { view = { ...view, x: view.x + move[0] * 70 / view.z, y: view.y + move[1] * 70 / view.z }; glide = null; moved = true; keepInside(); redraw(); }
    else if (e.key === "+" || e.key === "=") zoomAt(middle(), 1.35);
    else if (e.key === "-" || e.key === "_") zoomAt(middle(), 1 / 1.35);
    else if (e.key === "0") fit();
    else return;
    e.preventDefault();
  }, { signal });

  return {
    set(next) { spots = next; refit(); redraw(); },
    zoom, fit,
    go(coin) {
      const spot = spots.find((p) => p.coin.address === coin);
      if (!spot) return;
      setHit({ coin, index: null });
      zoomTo({ x: spot.x, y: spot.y, z: clampZ(Math.min(2.2, (Math.min(w, h) * 0.4) / spot.reach)) });
    },
    stop() { stops.abort(); watch.disconnect(); cancelAnimationFrame(frame); },
  };
}

/* ---------------------------------------------------------------- page */

const bondWord = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "bond" : "bonds"}`;
const Icon = ({ d }: { d: string }) => <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;

export function BondMap() {
  const home = useApi<Home>("/api/home", 15);
  const styles = useApi<Style[]>("/api/styles");
  if (!home.data) return home.error ? <Oops text={home.error} retry={home.reload} /> : <div className={`wait ${s.frame}`} role="status" aria-label="Loading the map" />;
  if (!home.data.open) return <NotOpen />;
  if (!home.data.coins.length) return <Empty title="The map is empty" action={<Link className="btn small glow" href="/launch">Launch coin</Link>}>The first coin launched on Everbond takes the middle of it.</Empty>;
  return (
    <>
      <Chart home={home.data} styles={styles.data} />
      {styles.error && !styles.data && <p className={`dim ${s.after}`}>The style list did not load, so some links may show the wrong colours. <button className="link" onClick={styles.reload}>Try again</button></p>}
      {home.error && <p className={`dim ${s.after}`} role="status">The last refresh failed, so these figures may be a little old.</p>}
    </>
  );
}

function Chart({ home, styles }: { home: Home; styles: Style[] | null }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), exit = useRef<HTMLAnchorElement>(null);
  const engine = useRef<Engine | null>(null);
  const [wide, setWide] = useState(true);
  const [hit, setHit] = useState<Hit | null>(null);

  // Launch order, oldest first, so new coins join at the edge.
  const base = useMemo(() => [...home.coins].reverse().map((coin) => {
    const known = new Map(home.bonds.filter((b) => b.coin === coin.address).map((bond) => {
      const style = styles?.[bond.styleId] ?? BUILT_IN[bond.styleId] ?? BUILT_IN[0];
      return [bond.index, { bond, ink: inkOf(bond.seed, style.palette) }] as const;
    }));
    const count = Math.max(coin.vault?.bondCount ?? 0, ...[...known.keys()].map((i) => i + 1));
    return { coin, known, count, reach: ring(count ? ringOf(count - 1) : 0).r + 12 };
  }), [home, styles]);
  const sizes = base.map((b) => b.reach).join(" ");
  const places = useMemo(() => arrange(sizes.split(" ").map(Number), wide), [sizes, wide]);
  const spots = useMemo<Spot[]>(() => base.map((b, i) => ({ ...b, x: places[i].x, y: places[i].y })), [base, places]);

  const pathOf = useCallback((h: Hit) => `/coin/${(h.index !== null && spots.find((p) => p.coin.address === h.coin)?.known.get(h.index)?.bond.address) || h.coin}`, [spots]);
  const open = useRef<(h: Hit) => void>(() => {});
  useEffect(() => {
    open.current = (h) => {
      const path = pathOf(h), a = exit.current;
      // Leaving through a real link gives the map the same page transition as every other link.
      if (!a || matchMedia("(prefers-reduced-motion: reduce)").matches) router.push(path);
      else { a.href = path; a.click(); }
    };
  }, [pathOf, router]);

  useEffect(() => {
    setWide(box.current!.clientWidth >= box.current!.clientHeight);
    const map = startMap(box.current!, canvas.current!, { hit: setHit, open: (h) => open.current(h) });
    engine.current = map;
    return () => { map.stop(); engine.current = null; };
  }, []);
  useEffect(() => { engine.current?.set(spots); }, [spots]);

  const spot = hit && spots.find((p) => p.coin.address === hit.coin);
  const bond = spot && hit.index !== null ? spot.known.get(hit.index)?.bond : undefined;
  const cap = (c: Coin) => (c.mcapEth ? `${usd(c.mcapEth * home.ethUsd)} market cap` : "no price yet");
  const act = <><span className={s.mouse}>Click to open.</span><span className={s.touch}>Tap again to open.</span></>;
  const older = spots.some((p) => p.count > p.known.size);

  return (
    <>
      <div ref={box} className={`map ${s.map}`}>
        <canvas ref={canvas} tabIndex={0} role="application" aria-label="Map of coins and their bonds. Arrow keys move it, plus and minus zoom, and zero shows everything. The same coins and bonds are in the list below." />
        <a ref={exit} href="/map" hidden tabIndex={-1} aria-hidden="true">Open</a>
        <div className={s.zoom}>
          <button aria-label="Zoom in" title="Zoom in" onClick={() => engine.current?.zoom(1.6)}><Icon d="M9 3v12M3 9h12" /></button>
          <button aria-label="Zoom out" title="Zoom out" onClick={() => engine.current?.zoom(1 / 1.6)}><Icon d="M3 9h12" /></button>
          <button aria-label="Show everything" title="Show everything" onClick={() => engine.current?.fit()}><Icon d="M3 7V3h4M11 3h4v4M15 11v4h-4M7 15H3v-4" /></button>
        </div>
        <div className={`map-tip ${s.tip}`}>
          {!spot ? (
            <div><small><span className={s.mouse}>Drag to move, scroll to zoom. Point at a link to see the bond.</span><span className={s.touch}>Drag to move, pinch to zoom. Tap a link to see the bond.</span></small></div>
          ) : hit.index === null ? (
            <><Face key={spot.coin.address} logo={spot.coin.logo} coin={spot.coin.address} symbol={spot.coin.symbol} size={44} /><div><b>{spot.coin.name}</b><small className="num">{bondWord(spot.count)}, {cap(spot.coin)}</small><small>{act}</small></div></>
          ) : bond ? (
            <><Art seed={bond.seed} styleId={bond.styleId} styles={styles} size={52} /><div><b>{bond.name}</b><small className="num">Bond {hit.index + 1} of {spot.count}, priced in {spot.coin.symbol}</small><small className="num">{ethText(bond.mcapEth)} market cap</small><small>{act}</small></div></>
          ) : (
            <div><b>Bond {num(hit.index + 1)} of {spot.coin.name}</b><small>An older bond. Open the coin to look for it.</small><small>{act}</small></div>
          )}
        </div>
      </div>
      {older && (
        <p className={`soft ${s.key}`}><span><i aria-hidden="true" />Plain links are older bonds. Each coin&rsquo;s latest bonds are drawn in their own colours.</span></p>
      )}

      <section className={s.listing} aria-labelledby="listing">
        <h2 id="listing">The same map as a list</h2>
        <p className="soft">Coins in launch order, newest first. Open one to see its latest bonds.</p>
        {[...spots].reverse().map((p) => (
          <Row key={p.coin.address} spot={p} cap={cap(p.coin)} show={() => { engine.current?.go(p.coin.address); box.current?.scrollIntoView({ block: "center" }); canvas.current?.focus({ preventScroll: true }); }} />
        ))}
      </section>
    </>
  );
}

function Row({ spot, cap, show }: { spot: Spot; cap: string; show: () => void }) {
  const [open, setOpen] = useState(false);
  const bonds = open ? [...spot.known.values()].map((k) => k.bond).sort((a, b) => b.index - a.index) : [];
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{spot.coin.name}<small className="num">{spot.coin.symbol}, {bondWord(spot.count)}, {cap}</small></summary>
      {open && (
        <>
          <div className="row" style={{ marginTop: 14 }}>
            <Link className="btn small quiet" href={`/coin/${spot.coin.address}`}>Open the coin</Link>
            <button className="btn small quiet" onClick={show}>Show on the map</button>
          </div>
          {bonds.length
            ? <ul className={`${s.plain} ${s.links}`}>{bonds.map((b) => <li key={b.address}><Link href={`/coin/${b.address}`}><span>{b.index + 1}. {b.name}</span><span className="num">{ethText(b.mcapEth)}</span></Link></li>)}</ul>
            : <p>{spot.count ? "Its bonds did not load." : "No bonds yet."}</p>}
          {bonds.length > 0 && bonds.length < spot.count && <p>These are the latest {bonds.length} of {spot.count}. The coin&rsquo;s page has more of them.</p>}
        </>
      )}
    </details>
  );
}
