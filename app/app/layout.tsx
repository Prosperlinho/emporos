"use client";

import { LogoMark } from "@/components/Logo.tsx";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useAccount } from "wagmi";
import { useApp } from "@/components/AppContext.tsx";
import { Balances } from "@/components/Balances.tsx";

const NAV = [
  { href: "/app", label: "Buy", note: "Find products and pay suppliers" },
  { href: "/app/orders", label: "Orders", note: "Track purchases and receipts" },
  { href: "/app/suppliers", label: "Suppliers", note: "Find and trust suppliers" },
  { href: "/app/add-money", label: "Money", note: "Add money and withdraw" },
  { href: "/supplier", label: "Store", note: "Manage your seller workspace" },
  { href: "/app/settings", label: "Account", note: "Profile, rules, auto-pay" },
  { href: "/docs", label: "Docs", note: "How Emporos works" },
  { href: "/privacy", label: "Privacy Policy", note: "How your data is handled" },
];

export default function AppLayout({ children }: { children: ReactNode }) {
  const { ready, user, business, businessLoaded } = useApp();
  const [demo, setDemo] = useState(false);
  const [demoResolved, setDemoResolved] = useState(false);
  useEffect(() => {
    try {
      const fromUrl = new URLSearchParams(window.location.search).get("demo") === "1";
      if (fromUrl) window.sessionStorage.setItem("emporos.demo", "1");
      setDemo(fromUrl || window.sessionStorage.getItem("emporos.demo") === "1");
    } catch {}
    setDemoResolved(true);
  }, []);
  const { address } = useAccount();
  const walletAddress = user?.authMethod === "passkey" ? undefined : address;
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!demoResolved) return;
    if (!ready || demo) return;
    if (!user) router.replace("/login");
    // Don't gatekeep: a user may buy or sell from one portal.
    // Only require business setup for buyer-style accounts with no profile yet.
    else if (businessLoaded && !business && user.accountType !== "supplier") router.replace("/start");
  }, [ready, demo, demoResolved, user, router, pathname, business, businessLoaded]);

  const active = (href: string) => (href === "/app" ? pathname === "/app" : pathname.startsWith(href));
  const withDemo = (href: string) => demo ? (href.includes("?") ? href + "&demo=1" : href + (href === "/docs" || href === "/privacy" ? href : href + "?demo=1")) : href;

  return (
    <>
      <header className="topbar">
        <Link className="brand" href="/">
          <LogoMark size={26} />
          <span>emporos</span>
        </Link>
        <div className="topbar-right">
          {demo && <span className="badge amber">Demo mode</span>}
          {(business?.altanaWallet || walletAddress) && (
            <Link href="/app/add-money" title="Your Emporos balance">
              <Balances address={(business?.altanaWallet ?? walletAddress) as `0x${string}`} compact />
            </Link>
          )}
          {/* Crypto-wallet users only; fingerprint users never need this. */}
          {!demo && user?.authMethod !== "passkey" && (user?.wallet || walletAddress || (!business?.altanaWallet && !user)) && (
            <ConnectButton accountStatus="avatar" chainStatus="icon" showBalance={false} />
          )}
          <details className="menu">
            <summary className="menu-btn" aria-label="Open menu">
              <span className="menu-icon" aria-hidden="true"><span /><span /><span /></span>
              <span className="menu-label">Menu</span>
            </summary>
            <nav className="menu-panel" aria-label="App menu">
              {NAV.map((item) => (
                <Link key={item.href} href={withDemo(item.href)} aria-current={active(item.href) ? "page" : undefined} className="menu-item" onClick={(e) => e.currentTarget.closest("details")?.removeAttribute("open")}>
                  <span className="menu-item-label">{item.label}</span>
                  <span className="menu-item-note">{item.note}</span>
                </Link>
              ))}
            </nav>
          </details>
        </div>
      </header>
      <main className="shell">
        {!ready && !demo ? <p className="muted" style={{ marginTop: 24 }}>Loading...</p> : children}
      </main>
      <nav className="bottom-nav" aria-label="Primary">
        {NAV.slice(0, 4).map((item) => (
          <Link key={item.href} href={withDemo(item.href)} aria-current={active(item.href) ? "page" : undefined}>
            <span className="icon" aria-hidden="true">{item.href === "/app" ? "🛒" : item.href === "/app/orders" ? "📦" : item.href === "/app/suppliers" ? "🤝" : "₦"}</span>
            <span>{item.label}</span>
          </Link>
        ))}
      </nav>
    </>
  );
}
