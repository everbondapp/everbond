import { home } from "@/lib/server";
import { answer } from "@/lib/reply";

export const dynamic = "force-dynamic";
export const GET = () => answer(5, home);
