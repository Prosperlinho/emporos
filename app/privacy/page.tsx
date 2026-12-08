import { LogoMark } from "@/components/Logo.tsx";
import Link from "next/link";

export const metadata = {
  title: "Privacy Policy · Emporos",
  description: "How Emporos handles your data.",
};

export default function PrivacyPage() {
  return (
    <>
      <header className="topbar">
        <Link className="brand" href="/"><LogoMark size={26} /><span>emporos</span></Link>
        <div className="topbar-right">
          <Link href="/docs" className="topbar-help">Docs</Link>
          <Link href="/login" className="btn small">Sign in</Link>
        </div>
      </header>
      <main className="shell">
        <section className="page-head">
          <p className="eyebrow" style={{ marginBottom: 6 }}>LEGAL</p>
          <h1>Privacy Policy</h1>
          <p>How Emporos collects, uses, and protects information.</p>
        </section>

        <section className="panel">
          <h2>What Emporos is</h2>
          <p className="sub">Emporos helps businesses find suppliers and pay in cNGN on Celo. Some actions happen on-chain and are public by nature.</p>
        </section>

        <section className="panel">
          <h2>Information you provide</h2>
          <ul className="reasons">
            <li><strong>Account details:</strong> email (if you use email sign-in), wallet address, business name, location, and account type.</li>
            <li><strong>Supplier/store details:</strong> product listings, prices, delivery areas, contact details you choose to share.</li>
            <li><strong>Requests and orders:</strong> purchase requests, order records, messages, and approval/payment activity.</li>
          </ul>
        </section>

        <section className="panel">
          <h2>Blockchain data</h2>
          <p className="sub">Payments and some agent actions are recorded on the Celo blockchain. Blockchain records (such as wallet addresses and transaction hashes) are public and cannot be deleted by Emporos.</p>
        </section>

        <section className="panel">
          <h2>Passkeys and wallets</h2>
          <ul className="reasons">
            <li>Passkeys are managed by your device/browser. Emporos does not receive your biometric data.</li>
            <li>If you use a crypto wallet, you control that wallet and its private keys.</li>
            <li>Do not share private keys or recovery secrets. Emporos support will never ask for them.</li>
          </ul>
        </section>

        <section className="panel">
          <h2>How we use information</h2>
          <ul className="reasons">
            <li>To create and secure your account.</li>
            <li>To match buyers and suppliers, process orders, and show payment status.</li>
            <li>To enforce spending rules, prevent abuse, and troubleshoot issues.</li>
            <li>To improve product reliability and user experience.</li>
          </ul>
        </section>

        <section className="panel">
          <h2>Sharing</h2>
          <p className="sub">We do not sell your personal information. Information may be shared with service providers needed to run Emporos (e.g. hosting, database, email delivery), or when required by law. Supplier information you publish (like product listings) is visible to users as part of the marketplace.</p>
        </section>

        <section className="panel">
          <h2>Security</h2>
          <p className="sub">We use reasonable technical and organizational measures to protect data. No system is perfectly secure. Always verify wallet addresses and payment details before sending funds.</p>
        </section>

        <section className="panel">
          <h2>Your choices</h2>
          <ul className="reasons">
            <li>You can update your profile information in the app.</li>
            <li>You can stop using Emporos at any time.</li>
            <li>For data requests or questions, contact the Emporos team through the official support channel.</li>
          </ul>
        </section>

        <section className="panel">
          <p className="small muted">Last updated: December 8, 2026. This policy may be updated as Emporos evolves.</p>
        </section>
      </main>
    </>
  );
}
