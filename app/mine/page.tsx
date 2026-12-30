import type { Metadata } from "next";
import { Mine } from "@/components/Mine";

export const metadata: Metadata = { title: "My coins", description: "Collect creator fees and change how your coins make bonds." };

export default function Page() { return <Mine />; }
