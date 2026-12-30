"use client";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Empty, Oops, useApi } from "./ui";
import css from "./CoinView.module.css";

type Point = { t: number; p: number };
type History = { points: Point[]; asked: number };
const RANGES = [["1h", "1 hour"], ["1d", "1 day"], ["7d", "7 days"]] as const;
type Range = (typeof RANGES)[number][0];

const TOP = 26, BOTTOM = 46, SIDE = 7;

/** Differences this small are rounding, not trading. */
const moved = (lo: number, hi: number) => hi - lo > hi * 1e-6;
const digitsFor = (lo: number, hi: number) => (moved(lo, hi) ? Math.min(10, Math.max(3, Math.ceil(-Math.log10((hi - lo) / hi)) + 2)) : 4);
const priceText = (p: number, digits: number) => p.toLocaleString("en-US", { maximumSignificantDigits: digits });
const dayText = (t: number) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const hourText = (t: number, seconds: boolean) =>
  new Date(t * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: seconds ? "2-digit" : undefined, hourCycle: "h23" });

export function PriceChart({ address, symbol }: { address: string; symbol: string }) {
  const [range, setRange] = useState<Range>("1d");
  const { data, error, reload } = useApi<History>(`/api/chart/${address}?range=${range}`, 60);
  const [held, hold] = useState<History | null>(null);
  useEffect(() => { if (data) hold(data); }, [data]);
  // While another range loads, the last drawing stays in place, dimmed.
  const shown = data ?? (error ? null : held);
  const missing = data ? data.asked - data.points.length : 0;

  return (
    <section className="card stack" aria-labelledby="price-h">
      <div className="row between">
        <h2 id="price-h" className={css.h}>{symbol} price in ETH</h2>
        <div className="tabs" role="group" aria-label="Time range">
          {RANGES.map(([id, label]) => <button key={id} aria-pressed={id === range} onClick={() => setRange(id)}>{label}</button>)}
        </div>
      </div>
      {!data && error ? <Oops text={error} retry={reload} />
        : !shown ? <div className={`wait ${css.waitChart}`} role="status" aria-label="Loading prices" />
        : shown.points.length < 2 ? (
          <Empty title="Not enough price history">
            The chain returned {shown.points.length} of the {shown.asked} prices this chart asks for, and a line needs at least two. Try another range, or come back when the coin is older.
          </Empty>
        ) : <Plot points={shown.points} dim={!data} label={`${symbol} price in ETH`} />}
      {data && data.points.length > 1 && missing > 0 && <p className={`soft ${css.small}`}>{missing} of {data.asked} prices did not come back from the chain, so part of the line is missing.</p>}
      {data && error && <p className={`soft ${css.small}`}>The last refresh failed, so this may be a few minutes old.</p>}
    </section>
  );
}

function Plot({ points, dim, label }: { points: Point[]; dim: boolean; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 });
  const [picked, pick] = useState<number | null>(null);
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  const last = points.length - 1;
  const at = picked === null ? null : Math.min(picked, last);
  const plot = useMemo(() => {
    const t0 = points[0].t, t1 = points[last].t, lo = Math.min(...points.map((p) => p.p)), hi = Math.max(...points.map((p) => p.p));
    const digits = digitsFor(lo, hi);
    // Wide charts get a column for the prices. Narrow ones keep the full width and write them outside the line's reach.
    const left = w >= 480 ? Math.max(...[lo, hi, (lo + hi) / 2].map((p) => priceText(p, digits).length)) * 7 + 10 : 0;
    const x = (t: number) => left + SIDE + ((t - t0) / (t1 - t0 || 1)) * (w - left - SIDE * 2);
    const y = (p: number) => TOP + (moved(lo, hi) ? (hi - p) / (hi - lo) : 0.5) * (h - TOP - BOTTOM);
    // Prices are asked for at even steps, so a wider step means some did not come back. Those stretches are left open.
    const step = Math.min(...points.slice(1).map((p, i) => p.t - points[i].t));
    const line = points.map((p, i) => {
      const joined = i > 0 && p.t - points[i - 1].t <= step * 1.6 + 2;
      const xy = `${x(p.t).toFixed(1)} ${y(p.p).toFixed(1)}`;
      return joined ? `L${xy}` : `M${xy}L${xy}`;
    }).join("");
    return { t0, t1, lo, hi, x, y, line, left, digits };
  }, [points, last, w, h]);

  const { t0, t1, lo, hi, x, y, line, left, digits } = plot;
  const length = t1 - t0, seconds = length < 600;
  const fullTime = (t: number) => `${dayText(t)}, ${hourText(t, seconds)}`;
  // Over a day the clock comes round to the same time, so the ends carry the date too.
  const axisTime = (t: number, end: boolean) => (length > 172_800 ? dayText(t) : length > 43_200 && end ? fullTime(t) : hourText(t, seconds));
  const levels = !moved(lo, hi) ? [hi] : left ? [hi, (hi + lo) / 2, lo] : [hi, lo];
  const change = points[0].p ? (points[last].p / points[0].p - 1) * 100 : 0;
  const read = points[at ?? last];

  const nearest = (e: PointerEvent) => {
    const px = e.clientX - box.current!.getBoundingClientRect().left;
    let best = 0;
    points.forEach((p, i) => { if (Math.abs(x(p.t) - px) < Math.abs(x(points[best].t) - px)) best = i; });
    pick(best);
  };
  const key = (e: KeyboardEvent) => {
    const from = at ?? last;
    const to = { ArrowLeft: from - 1, ArrowDown: from - 1, ArrowRight: from + 1, ArrowUp: from + 1, Home: 0, End: last }[e.key];
    if (e.key === "Escape") pick(null);
    if (to === undefined) return;
    e.preventDefault();
    pick(Math.min(last, Math.max(0, to)));
  };

  return (
    <div data-dim={dim} className={css.plot}>
      <p className="chart-read num">
        <b>{priceText(read.p, Math.max(digits, 4))} ETH</b>{" "}
        <span className="soft">on {fullTime(read.t)}{at === null && ", "}</span>
        {at === null && <span className={change > 0 ? "good" : change < 0 ? "bad" : "soft"}>{change > 0 ? "+" : ""}{change.toFixed(2)}%</span>}
        {at === null && <span className="soft"> since {fullTime(t0)}</span>}
      </p>
      <div ref={box} className={`chart ${css.surface}`} role="slider" tabIndex={0} aria-label={`${label}. Use the arrow keys to read each point.`}
        aria-valuemin={0} aria-valuemax={last} aria-valuenow={at ?? last} aria-valuetext={`${priceText(read.p, Math.max(digits, 4))} ETH on ${fullTime(read.t)}`}
        onPointerDown={nearest} onPointerMove={nearest} onPointerLeave={(e) => { if (e.pointerType === "mouse") pick(null); }} onBlur={() => pick(null)} onKeyDown={key}>
        {w > 0 && (
          <svg viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
            {levels.map((p, i) => <line key={i} x1={left} x2={w} y1={y(p)} y2={y(p)} className={css.rule} />)}
            <path d={line} className={css.trace} />
            {at !== null && <line x1={x(read.t)} x2={x(read.t)} y1={8} y2={h - BOTTOM + 8} className={css.hair} />}
            <circle cx={x(read.t)} cy={y(read.p)} r={5} className={css.dot} />
            {levels.map((p, i) => <text key={i} x={0} y={y(p) + (left ? 4 : i ? 17 : -8)} className={css.tick}>{priceText(p, digits)}</text>)}
            {[t0, (t0 + t1) / 2, t1].map((t, i) => <text key={i} x={[left, (left + w) / 2, w][i]} y={h - 5} textAnchor={(["start", "middle", "end"] as const)[i]} className={css.tick}>{axisTime(t, i !== 1)}</text>)}
          </svg>
        )}
      </div>
    </div>
  );
}
