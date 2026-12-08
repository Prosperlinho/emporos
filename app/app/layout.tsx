"use client";

import { LogoMark } from "@/components/Logo.tsx";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useAccount } from "wagmi";
import { useApp } from "@/components/AppContext.tsx";
import { Balances } from "@/components/Balances.tsx";

const NAV = [
  { href: "/app", label: "Buy", icon: "⌂" },
  { href: "/app/orders", label: "Orders", icon: "▤" },
  { href: "/app/suppliers", label: "Suppliers", icon: "◈" },
  { href: "/app/add-money", label: "Money", icon: "₦" },
  { href: "/supplier", label: "My store", icon: "◧" },
  { href: "/app/settings", label: "Account", icon: "◉" },
];

export default function AppLayout({ children }: { children: ReactNode }) {
  const { ready, user, business, businessLoaded } = useApp();
  const { address } = useAccount();
  const walletAddress = user?.authMethod === "passkey" ? undefined : address;
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!ready) return;
    if (!user) router.replace("/login");
    // Don't gatekeep: a user may buy or sell from one portal.
    // Only require business setup for buyer-style accounts with no profile yet.
    else if (businessLoaded && !business && user.accountType !== "supplier") router.replace("/start");
  }, [ready, user, router, pathname, business, businessLoaded]);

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
          {(business?.altanaWallet || walletAddress) && (
            <Link href="/app/add-money" title="Your Emporos balance">
              <Balances address={(business?.altanaWallet ?? walletAddress) as `0x${string}`} compact />
            </Link>
          )}
          {/* Crypto-wallet users only; fingerprint users never need this. */}
          {user?.authMethod !== "passkey" && (user?.wallet || walletAddress || (!business?.altanaWallet && !user)) && (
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
        {!ready ? <p className="muted" style={{ marginTop: 24 }}>Loading…</p> : children}
      </main>
    </>
  );
}
