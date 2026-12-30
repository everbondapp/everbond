import type { Metadata } from "next";
import { Launch } from "@/components/Launch";

export const metadata: Metadata = {
  title: "Launch a coin",
  description: "Launch a coin on Pons with its own vault. A share of its creator fees, fixed at launch, keeps making bonds priced in the coin.",
};

export default function Page() {
  return <div className="wrap page"><Launch /></div>;
}
