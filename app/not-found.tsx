import type { Metadata } from "next";
import Link from "next/link";
import { Apart } from "@/components/Prose";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <Apart title="Nothing is linked here" text="This page does not exist, or the address you opened is not a coin or a bond we can find. Check that you copied all of it.">
      <Link className="btn glow" href="/explore">See the coins</Link>
      <Link className="btn quiet" href="/">Go to the home page</Link>
    </Apart>
  );
}
