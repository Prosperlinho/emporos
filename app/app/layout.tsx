"use client";

import { LogoMark } from "@/components/Logo.tsx";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useAccount } from "wagmi";
import { useApp } from "@/components/AppContext.tsx";
import { Balances } from "@/components/Balances.tsx";
import { resetDemo } from "@/lib/data/demo-store.ts";

const NAV = [
  { href: "/app", label: "Buy", icon: "✦" },
  { href: "/app/orders", label: "Orders", icon: "☰" },
  { href: "/app/suppliers", label: "Suppliers", icon: "⌂" },
  { href: "/app/settings", label: "Account", icon: "⚙" },
];

export default function AppLayout({ children }: { children: ReactNode }) {
  const { ready, mode, user, setMode, business, businessLoaded } = useApp();
  const { address } = useAccount();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!ready) return;
    // Client-side navigation to /app?demo=1 doesn't remount the app state, so honour the flag here.
    if (new URLSearchParams(window.location.search).get("demo") === "1") {
      if (mode !== "demo") setMode("demo");
      return;
    }
    if (mode === "live" && !user) router.replace("/login");
    else if (mode === "live" && businessLoaded && !business) router.replace("/start");
  }, [ready, mode, user, router, setMode, pathname, business, businessLoaded]);

  const active = (href: string) => (href === "/app" ? pathname === "/app" : pathname.startsWith(href));

  return (
    <>
      <header className="topbar">
        <Link className="brand" href="/">
          <LogoMark size={26} />
          <span>emporos</span>
        </Link>
        <div className="topbar-right">
          <Link href="/docs" className="topbar-help" title="How Emporos works">Help</Link>
          {mode === "demo" ? (
            <span className="badge amber" title="Example suppliers; no real payments">
              <span className="dot" /> Sample
            </span>
          ) : (
            (business?.altanaWallet || address) && (
              <Link href="/app/add-money" title="Your Emporos balance">
                <Balances address={(business?.altanaWallet ?? address) as `0x${string}`} compact />
              </Link>
            )
          )}
          {/* Crypto-wallet users only; fingerprint users never need this. */}
          {(user?.wallet || address || (mode === "live" && !business?.altanaWallet && !user)) && (
            <ConnectButton accountStatus="avatar" chainStatus="icon" showBalance={false} />
          )}
        </div>
      </header>
      <nav className="bottom-nav" aria-label="App">
        {NAV.map((item) => (
          <Link key={item.href} href={item.href} aria-current={active(item.href) ? "page" : undefined}>
            <span className="icon" aria-hidden="true">{item.icon}</span>
            {item.label}
          </Link>
        ))}
      </nav>
      <main className="shell">
        {mode === "demo" && (
          <div className="notice warn" style={{ marginTop: 12 }}>
            <strong>Sample data.</strong> Example suppliers, no real payments.{" "}
            <button
              className="link-btn"
              type="button"
              onClick={() => {
                resetDemo();
                window.location.href = "/app?demo=1";
              }}
            >
              Start over
            </button>
            {" · "}
            <button className="link-btn" type="button" onClick={() => { setMode("live"); router.push("/login"); }}>
              Use my shop
            </button>
          </div>
        )}
        {!ready ? <p className="muted" style={{ marginTop: 24 }}>Loading…</p> : children}
      </main>
    </>
  );
}
