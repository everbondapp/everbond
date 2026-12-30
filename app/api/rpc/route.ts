import { PUBLIC_RPCS } from "@/lib/chain";
import { fail } from "@/lib/reply";

export const dynamic = "force-dynamic";

/** Reads only. A transaction always goes out through the visitor's own wallet, never through here. */
const READS = new Set([
  "eth_blockNumber", "eth_call", "eth_chainId", "eth_estimateGas", "eth_feeHistory", "eth_gasPrice", "eth_getBalance", "eth_getBlockByNumber",
  "eth_getCode", "eth_getTransactionByHash", "eth_getTransactionCount", "eth_getTransactionReceipt", "eth_maxPriorityFeePerGas",
]);

type Said = { result?: unknown; error?: { code?: number; message?: string } };
async function put(url: string, body: string): Promise<Said> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, cache: "no-store", signal: AbortSignal.timeout(8_000) });
  const said = await r.json() as Said;
  // A revert is an answer. Any other error means this endpoint could not help.
  if (r.ok && (said.result !== undefined || said.error?.code === 3 || /revert/i.test(said.error?.message ?? ""))) return said;
  throw new Error("no answer");
}

/** Asks the endpoints in order. The next one starts when one fails, or when it has kept us waiting for 1.5 seconds. */
const quickest = (body: string) => new Promise<Said>((done, lost) => {
  let next = 0, open = 0, over = false;
  const go = () => {
    if (over || next >= PUBLIC_RPCS.length) return;
    const url = PUBLIC_RPCS[next++], slow = setTimeout(go, 1_500);
    open++;
    put(url, body).then((said) => { over = true; clearTimeout(slow); done(said); }, (e) => {
      clearTimeout(slow);
      if (--open === 0 && next >= PUBLIC_RPCS.length) lost(e); else go();
    });
  };
  go();
});

/**
 * Passes a browser's chain read on to a public endpoint. Some networks answer for public hosts with private
 * addresses, and Chrome then refuses to let a site call them, so a page cannot count on reaching one itself.
 */
export async function POST(request: Request) {
  const from = request.headers.get("sec-fetch-site");
  if (from && from !== "same-origin") return fail(403, "Only this site can use this address");
  const text = await request.text();
  if (text.length > 200_000) return fail(413, "Too long");
  let ask: { id?: unknown; method?: unknown; params?: unknown };
  try { ask = JSON.parse(text); } catch { return fail(400, "Not JSON"); }
  if (typeof ask?.method !== "string" || !READS.has(ask.method) || !Array.isArray(ask.params ?? [])) return fail(400, "Only single chain reads are allowed");

  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: ask.method, params: ask.params ?? [] });
  try {
    return Response.json({ ...await quickest(body), id: ask.id ?? 1 }, { headers: { "cache-control": "no-store" } });
  } catch { return fail(502, "No endpoint answered"); }
}
