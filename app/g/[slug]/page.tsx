import type { Metadata } from "next";
import { Inter } from "next/font/google";
import Link from "next/link";
import { GroupInvite } from "@/components/GroupInvite.tsx";
import { LogoMark } from "@/components/Logo.tsx";
import "../../landing.css";

export const metadata: Metadata = {
  title: "Join a group order · Emporos",
  description: "Shops near you are buying together to get the wholesale price. Join with your quantity; nothing is paid until the group fills.",
};

const inter = Inter({ subsets: ["latin"], weight: ["300", "400", "500", "700"], display: "swap", variable: "--lx-font" });

export default async function GroupInvitePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <div className={`lx ${inter.variable}`}>
      <header className="lx-dir-nav">
        <Link href="/" className="lx-logo" aria-label="Emporos home"><LogoMark size={30} /></Link>
        <div className="lx-nav-right">
          <Link href="/docs" className="lx-link">How it works</Link>
          <Link href={`/login?next=/g/${slug}`} className="lx-link">Sign in</Link>
        </div>
      </header>
      <main className="lx-dir lx-invite">
        <GroupInvite slug={slug} />
      </main>
      <footer className="lx-footer">
        <LogoMark size={28} />
        <span>Each shop&apos;s payment is locked until its own goods arrive.</span>
        <nav>
          <Link href="/">Home</Link>
          <Link href="/docs">Docs</Link>
        </nav>
      </footer>
    </div>
  );
}
