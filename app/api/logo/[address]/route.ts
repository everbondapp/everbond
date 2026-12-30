import sharp from "sharp";
import { logoUrls } from "@/lib/format";
import { asAddress, fail } from "@/lib/reply";
import { logoOf } from "@/lib/server";

export const maxDuration = 20;

const MOST = 10_000_000; // bytes
const KINDS = new Set(["jpeg", "png", "webp", "gif", "heif", "avif"]);

/**
 * Anyone who launches a coin chooses this address, so it may point anywhere. Only https on the usual port is followed,
 * on every redirect too: a private service cannot show a valid certificate for the name in the link.
 */
async function load(url: string, signal: AbortSignal) {
  let at = new URL(url);
  for (let hop = 0; hop < 4; hop++) {
    if (at.protocol !== "https:" || at.port || at.username || at.password) break;
    const r = await fetch(at, { redirect: "manual", headers: { accept: "image/*" }, cache: "no-store", signal });
    const next = r.status >= 300 && r.status < 400 && r.headers.get("location");
    if (next) { await r.body?.cancel(); at = new URL(next, at); continue; }
    if (!r.ok || !r.body) break;
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of r.body) {
      size += part.length;
      if (size > MOST) throw new Error("Too large");
      parts.push(part);
    }
    return Buffer.concat(parts);
  }
  throw new Error("No picture there");
}

/** Always a new, small, still picture. Nothing from the original file is passed on. */
async function small(bytes: Buffer) {
  const picture = sharp(bytes, { limitInputPixels: 50_000_000 });
  if (!KINDS.has((await picture.metadata()).format ?? "")) throw new Error("Not a picture");
  return picture.rotate().resize(256, 256, { fit: "cover", withoutEnlargement: true }).webp({ quality: 84 }).toBuffer();
}

/** The picture a Pons coin was launched with, copied so it loads fast and on every network. */
export async function GET(_: Request, { params }: { params: Promise<{ address: string }> }) {
  const address = asAddress((await params).address);
  if (!address) return fail(400, "That is not an address");
  let logo: string | null;
  try { logo = await logoOf(address); }
  catch (e) { console.error(e); return fail(502, "The chain did not answer. Try again in a moment."); }
  if (logo === null) return fail(404, "Pons does not know this coin");

  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(12_000)]);
  try {
    const picture = await Promise.any(logoUrls(logo).map((url) => load(url, signal).then(small)));
    return new Response(new Uint8Array(picture), {
      headers: { "content-type": "image/webp", "cache-control": "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800" },
    });
  } catch {
    return Response.json({ error: "This coin's picture could not be loaded" }, { status: 404, headers: { "cache-control": "public, s-maxage=300" } });
  } finally { stop.abort(); }
}
