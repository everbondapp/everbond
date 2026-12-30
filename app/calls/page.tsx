import type { Metadata } from "next";
import { Calls } from "@/components/Calls";

export const metadata: Metadata = { title: "Calls", description: "Which coins people picked, when they picked them, and how the price has moved since." };

export default function Page() { return <Calls />; }
