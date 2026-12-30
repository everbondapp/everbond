import type { Metadata } from "next";
import { Styles } from "@/components/Styles";

export const metadata: Metadata = { title: "Styles", description: "The colours and shapes that bonds are drawn from. Use one for your coin or publish your own." };

export default function Page() { return <Styles />; }
