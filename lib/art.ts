import type { Hex } from "viem";

/** The same drawing EverbondArt.sol makes on-chain, integer for integer. */
export function bondSvg(seed: Hex, palette: Hex, form: number): string {
  const s = (i: number) => parseInt(seed.slice(2 + i * 2, 4 + i * 2), 16);
  const ink = (i: number) => palette.slice(2 + i * 6, 8 + i * 6);
  const d = (x: number, y: number) => Math.floor(x / y);
  const n = 3 + (s(0) % 5), turn = d(s(1) * 360, 256), w = 10 + (s(2) % 18), a = 60 + (s(3) % 60), b = 110 + (s(4) % 60);
  const shape = (i: number) => {
    if (form === 0) return `<rect x="${200 - d(a, 2)}" y="${210 - b}" width="${a}" height="${b}" rx="${d(a, 2)}"`;
    if (form === 1) return `<circle cx="200" cy="${200 - d(a * 2, 3)}" r="${d(b, 2) + 10}"`;
    if (form === 2) return `<ellipse cx="200" cy="${200 - d(b, 2)}" rx="${d(a, 3)}" ry="${d(b, 2)}"`;
    const r = 30 + i * 20;
    return `<circle cx="200" cy="200" r="${r}" stroke-dasharray="${r * 4} ${r * 2}"`;
  };
  let body = "";
  for (let i = 0; i < n; i++) body += `${shape(i)} stroke="#${ink(1 + (i % 3))}" transform="rotate(${(turn + d(i * 360, n)) % 360} 200 200)"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="#${ink(0)}"/><g fill="none" stroke-width="${w}">${body}</g><circle cx="200" cy="200" r="${8 + (s(5) % 16)}" fill="#${ink(1)}"/></svg>`;
}

export const svgUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

/** Styles that ship with the contract, so pictures work before the first read finishes. */
export const BUILT_IN: { name: string; palette: Hex; form: number }[] = [
  { name: "Ember link", palette: "0x140d0aff7a3dffc27a8f3b22", form: 0 },
  { name: "Tidewire", palette: "0x06151a3fd6c4e8fff71c6e7a", form: 1 },
  { name: "Meadow", palette: "0xf3efe02f6b3ce0a5268dbb5a", form: 2 },
  { name: "Night ferry", palette: "0x0e1022f2d16b7f8cffe9ecff", form: 3 },
  { name: "Clay press", palette: "0xe9d8c4a23b2a31231cd98a5b", form: 0 },
  { name: "Signal", palette: "0x0b0b0bd9ff3fffffff6f7f1f", form: 1 },
];
