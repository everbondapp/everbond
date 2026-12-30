import type { Metadata, Viewport } from "next";
import { Funnel_Display, Instrument_Sans } from "next/font/google";
import type { ReactNode } from "react";
import { Shell } from "@/components/Shell";
import "./globals.css";

const display = Funnel_Display({ subsets: ["latin"], variable: "--display", display: "swap" });
const body = Instrument_Sans({ subsets: ["latin"], variable: "--body", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL("https://everbond.app"),
  title: { default: "Everbond: one coin that keeps making more", template: "%s | Everbond" },
  description: "Start your coin on Pons. A share of every trading fee keeps creating new tokens that trade against it, on Robinhood Chain.",
  openGraph: { siteName: "Everbond", type: "website", url: "https://everbond.app" },
  twitter: { card: "summary_large_image", site: "@everbondApp" },
};
export const viewport: Viewport = { themeColor: "#05070b" };

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" className={`${display.variable} ${body.variable}`}><body><Shell>{children}</Shell></body></html>;
}
