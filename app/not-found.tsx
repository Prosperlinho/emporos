import Link from "next/link";
import { LogoMark } from "@/components/Logo.tsx";

export default function NotFound() {
  return (
    <main className="shell" style={{ maxWidth: 460, paddingTop: 48, textAlign: "center" }}>
      <div style={{ display: "inline-flex", color: "var(--text)" }}><LogoMark size={40} /></div>
      <h1 style={{ fontSize: 26, margin: "18px 0 8px" }}>We couldn&apos;t find that page</h1>
      <p className="muted">The link may be old or mistyped.</p>
      <div className="stack" style={{ marginTop: 20 }}>
        <Link className="btn primary block" href="/app">Go to Emporos</Link>
        <Link className="btn block" href="/">Home</Link>
      </div>
    </main>
  );
}
