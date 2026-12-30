import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Profile } from "@/components/Profile";
import { short } from "@/lib/format";
import { asAddress } from "@/lib/reply";

type Props = { params: Promise<{ address: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const who = asAddress((await params).address);
  return { title: who ? `Profile ${short(who)}` : "Not found", robots: who ? undefined : { index: false } };
}

export default async function Page({ params }: Props) {
  const who = asAddress((await params).address);
  return who ? <Profile who={who} /> : notFound();
}
