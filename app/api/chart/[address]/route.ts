import { chart, isRange } from "@/lib/server";
import { answer, asAddress, fail } from "@/lib/reply";

export const maxDuration = 30;
export async function GET(req: Request, { params }: { params: Promise<{ address: string }> }) {
  const address = asAddress((await params).address);
  const range = new URL(req.url).searchParams.get("range") ?? "1d";
  if (!address || !isRange(range)) return fail(400, "Bad address or range");
  return answer(60, () => chart(address, range));
}
