import type { Hex } from "viem";
import { BUILT_IN, bondSvg } from "@/lib/art";
import { fail } from "@/lib/reply";
import { styles } from "@/lib/server";

const FOREVER = "public, max-age=31536000, s-maxage=31536000, immutable";

/** The picture for one seed and style. Coins launched with a drawn picture keep this URL on-chain, so its shape must not change. */
export async function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  const seed = query.get("seed") ?? "", id = query.get("style") ?? "";
  if (!/^0x[0-9a-fA-F]{64}$/.test(seed)) return fail(400, "seed must be 0x and 64 hex digits");
  if (!/^(0|[1-9]\d{0,9})$/.test(id) || Number(id) > 0xffffffff) return fail(400, "style must be a style number");

  // The first styles are written by the contract's constructor and never change, so they need no chain read.
  let style: { palette: Hex; form: number } | undefined = BUILT_IN[Number(id)];
  if (!style) {
    try { style = (await styles())[Number(id)]; }
    catch (e) { console.error(e); return fail(502, "The chain did not answer. Try again in a moment."); }
  }
  if (!style) return fail(404, "There is no style with that number");

  return new Response(bondSvg(seed.toLowerCase() as Hex, style.palette, style.form), {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": FOREVER,
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
      "x-content-type-options": "nosniff",
    },
  });
}
