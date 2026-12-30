"use client";
import Link from "next/link";
import { useEffect } from "react";
import { Apart } from "@/components/Prose";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  const code = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <Apart title="This page stopped working" text="Something went wrong while showing it. If you had already sent a transaction, it is not affected. Check your wallet to see whether it went through." code={code}>
      <button className="btn glow" onClick={() => retry()}>Try again</button>
      <Link className="btn quiet" href="/">Go to the home page</Link>
    </Apart>
  );
}
