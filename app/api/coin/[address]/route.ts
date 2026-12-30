import { coinPage, parentOf } from "@/lib/server";
import { answer, asAddress, fail } from "@/lib/reply";

export async function GET(_: Request, { params }: { params: Promise<{ address: string }> }) {
  const address = asAddress((await params).address);
  if (!address) return fail(400, "That is not an address");
  return answer(4, async () => {
    const parent = await parentOf(address);
    const page = await coinPage(parent ?? address);
    return page && { ...page, bond: parent ? address : null };
  });
}
