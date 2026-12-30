import { market } from "@/lib/server";
import { answer } from "@/lib/reply";

export const dynamic = "force-dynamic";
export const GET = () => answer(60, market);
