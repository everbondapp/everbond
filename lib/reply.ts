import { getAddress, isAddress, type Address } from "viem";

export const reply = (data: unknown, seconds: number) =>
  Response.json(data, { headers: { "cache-control": `public, s-maxage=${seconds}, stale-while-revalidate=${seconds * 4}` } });
export const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { "cache-control": "no-store" } });

/** Turns a failed upstream read into a clear 502 instead of a made-up value. */
export async function answer(seconds: number, load: () => Promise<unknown>) {
  try {
    const data = await load();
    return data === null ? fail(404, "Not found") : reply(data, seconds);
  } catch (e) {
    console.error(e);
    return fail(502, "The chain or a data source did not answer. Try again in a moment.");
  }
}
export const asAddress = (s: string): Address | null => (isAddress(s, { strict: false }) ? getAddress(s.toLowerCase()) : null);
