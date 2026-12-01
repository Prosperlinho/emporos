"use client";

import { LogoMark } from "@/components/Logo.tsx";
import { DeliveryChatPanel } from "@/components/DeliveryChatPanel.tsx";
import { useApp } from "@/components/AppContext.tsx";
import Link from "next/link";
import { useParams } from "next/navigation";

export default function SupplierDeliveryChatPage() {
  const { id } = useParams<{ id: string }>();
  const { ready, mode, user } = useApp();

  return (
    <>
      <header className="topbar">
        <Link className="brand" href="/"><LogoMark size={26} /><span>emporos</span></Link>
        <Link className="badge" href="/supplier">Supplier portal</Link>
      </header>
      <main className="shell">
        {!ready ? (
          <p className="muted" style={{ marginTop: 24 }}>Loading…</p>
        ) : mode === "live" && !user ? (
          <section className="panel" style={{ marginTop: 24 }}>
            <p>Sign in to open this delivery conversation.</p>
            <Link className="btn primary block" href={`/login?next=${encodeURIComponent(`/supplier/orders/${id}/chat`)}`}>Sign in</Link>
          </section>
        ) : (
          <DeliveryChatPanel orderId={id} participant="supplier" backHref="/supplier" />
        )}
      </main>
    </>
  );
}
