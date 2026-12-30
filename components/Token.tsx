"use client";
import Link from "next/link";
import { useRef } from "react";
import { TOKEN, X_URL } from "@/lib/site";

/** The glowing $EVERBOND button. It leads to the token once there is one, and says so plainly until then. */
export function TokenButton() {
  const sheet = useRef<HTMLDialogElement>(null);
  if (TOKEN) return <Link href={`/coin/${TOKEN}`} className="token">$EVERBOND</Link>;
  return (
    <>
      <button className="token" aria-haspopup="dialog" onClick={() => sheet.current?.showModal()}>$EVERBOND</button>
      <dialog ref={sheet} className="sheet" aria-labelledby="token-h" onClick={(e) => { if (e.target === sheet.current) sheet.current?.close(); }}>
        <div className="sheet-in">
          <h2 id="token-h">$EVERBOND is not live yet</h2>
          <p className="soft">There is no contract address so far. Anything trading under this name today is not ours.</p>
          <p className="soft">When it launches, this button will open it, and the address will be posted on X.</p>
          <div className="row"><a className="btn glow" href={X_URL} target="_blank" rel="noreferrer">Follow on X</a><button className="btn quiet" onClick={() => sheet.current?.close()}>Close</button></div>
        </div>
      </dialog>
    </>
  );
}
