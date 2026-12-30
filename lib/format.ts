import { formatEther } from "viem";

export const eth = (wei: string | bigint) => Number(BigInt(wei)) / 1e18;

export function num(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return "–";
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(digits)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(digits)}M`;
  if (a >= 1e4) return `${(n / 1e3).toFixed(1)}K`;
  if (a >= 1 || a === 0) return n.toLocaleString("en-US", { maximumFractionDigits: digits });
  return n.toLocaleString("en-US", { maximumSignificantDigits: 3, maximumFractionDigits: 18 });
}
export const usd = (n: number) => `$${num(n)}`;
export const ethText = (n: number) => `${num(n, 4)} ETH`;
/** A typed decimal with a dot. Some phone keyboards only offer a comma. "1,000" could mean two things, so it is left alone and gets refused. */
export const dotted = (text: string) => { const t = text.trim(); return /^\d*,\d+$/.test(t) && !/^[1-9]\d{0,2},\d{3}$/.test(t) ? t.replace(",", ".") : t; };
/** An exact amount in ETH, shortened to four digits. */
export const amountText = (wei: bigint) => {
  const n = eth(wei);
  if (n >= 1000 || n === 0) return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return n >= 1 ? n.toLocaleString("en-US", { maximumFractionDigits: 4 }) : n.toLocaleString("en-US", { maximumSignificantDigits: 4 });
};
/** An amount someone can take. Never rounded up: three digits below 1 ETH, four decimals above it. */
export const atMost = (wei: string | bigint) => {
  const [whole, part = ""] = formatEther(BigInt(wei)).split(".");
  const kept = part.slice(0, whole === "0" ? part.search(/[1-9]/) + 3 : 4).replace(/0+$/, "");
  return `${BigInt(whole).toLocaleString("en-US")}${kept && `.${kept}`} ETH`;
};
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function span(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m${s % 60 ? ` ${s % 60}s` : ""}`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60) ? ` ${Math.floor((s % 3600) / 60)}m` : ""}`;
  const h = Math.floor((s % 86_400) / 3600);
  return `${Math.floor(s / 86_400)}d${h ? ` ${h}h` : ""}`;
}

const GATEWAYS = ["https://ipfs.filebase.io/ipfs/", "https://4everland.io/ipfs/", "https://gateway.pinata.cloud/ipfs/"];
/**
 * Every address a logo can be loaded from, best first. Logos are set by whoever launched the coin, so only plain web
 * and IPFS pictures count. An IPFS file is the same on every gateway, and any one gateway can refuse.
 */
export function logoUrls(logo: string): string[] {
  const file = logo.match(/^(?:ipfs:\/\/(?:ipfs\/)?|https:\/\/[^\s"'<>/]+\/ipfs\/)([A-Za-z0-9]{46,}[^\s"'<>]*)$/)?.[1];
  return [...(file ? GATEWAYS.map((g) => g + file) : []), ...(/^https:\/\/[^\s"'<>]+$/.test(logo) ? [logo] : [])];
}

const SITE = "https://everbond.app";
/** Where to look for a coin's picture. The site's own small copy comes first, then the address the coin was launched with. */
export function pictures(logo: string | null, coin?: string): string[] {
  if (logo?.startsWith(`${SITE}/api/art?`)) return [logo.slice(SITE.length), logo]; // drawn here, so there is nothing to copy
  const direct = logoUrls(logo ?? ""), copy = coin ? [`/api/logo/${coin}`] : [];
  return /^https:\/\/gmgn\.ai\//.test(logo ?? "") ? [...direct, ...copy] : [...copy, ...direct]; // gmgn answers browsers, not servers
}
