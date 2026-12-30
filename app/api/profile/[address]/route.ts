import { profile } from "@/lib/server";
import { answer, asAddress, fail } from "@/lib/reply";

export async function GET(_: Request, { params }: { params: Promise<{ address: string }> }) {
  const address = asAddress((await params).address);
  return address ? answer(8, () => profile(address)) : fail(400, "That is not an address");
}
