import type { Metadata } from "next";
import { WheelPage } from "@/components/WheelPage";

export const metadata: Metadata = {
  title: "Economy wheel",
  description: "Follow trading fees from a trade to a new bond, and work out one turn with your own numbers.",
  alternates: { canonical: "/wheel" },
};

export default function Page() {
  return <WheelPage />;
}
