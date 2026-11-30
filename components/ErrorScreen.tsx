"use client";

import Link from "next/link";
import { useEffect } from "react";
import { LogoMark } from "./Logo.tsx";

/** Shown instead of a broken page. Nothing the user did is lost: money and orders live on Celo and the server. */
export function ErrorScreen({ error, reset, home = "/app" }: { error: Error & { digest?: string }; reset: () => void; home?: string }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main className="shell" style={{ maxWidth: 460, paddingTop: 48, textAlign: "center" }}>
      <div style={{ display: "inline-flex", color: "var(--text)" }}><LogoMark size={40} /></div>
      <h1 style={{ fontSize: 26, margin: "18px 0 8px" }}>Something went wrong on this page</h1>
      <p className="muted">
        Don&apos;t worry: your money and orders are safe. A payment that was already sent stays recorded, and nothing is sent twice.
      </p>
      <div className="stack" style={{ marginTop: 20 }}>
        <button className="btn primary block" type="button" onClick={() => reset()}>Try again</button>
        <Link className="btn block" href={home}>Go back</Link>
      </div>
      {error.digest && <p className="small muted" style={{ marginTop: 16 }}>Reference: {error.digest}</p>}
    </main>
  );
}
