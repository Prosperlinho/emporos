import { LogoMark } from "@/components/Logo.tsx";
import { Inter } from "next/font/google";
import Link from "next/link";
import { Hero } from "@/components/landing/Hero.tsx";
import { Statement } from "@/components/landing/Statement.tsx";
import { TwoSides } from "@/components/landing/TwoSides.tsx";
import "./landing.css";

const inter = Inter({ subsets: ["latin"], weight: ["300", "400", "500", "700"], display: "swap", variable: "--lx-font" });

export default function Landing() {
  return (
    <div className={`lx ${inter.variable}`}>
      <Hero />
      <Statement />
      <TwoSides />

      <section className="lx-trust" id="trust">
        <header>
          <p className="eyebrow" style={{ marginBottom: 8 }}>TRUST, BUILT IN</p>
          <h2>Payment is protected until goods arrive.</h2>
          <p>Emporos uses escrow on Celo so money is not released by guesswork. You confirm delivery first.</p>
        </header>
        <div className="lx-trust-grid">
          <div className="lx-trust-card"><span className="lx-num">A</span><h3>Order placed</h3><p>You speak or type what you need. Emporos finds the best supplier match.</p></div>
          <div className="lx-trust-card"><span className="lx-num">B</span><h3>Escrow locked</h3><p>Payment is locked in cNGN. The supplier sees the order is funded.</p></div>
          <div className="lx-trust-card"><span className="lx-num">C</span><h3>Goods confirmed</h3><p>You tap “Goods arrived” only when the order is delivered correctly.</p></div>
          <div className="lx-trust-card"><span className="lx-num">D</span><h3>Payment released</h3><p>The supplier gets paid. You get a receipt and order record.</p></div>
        </div>
        <div className="lx-fail"><h3>What happens if delivery fails?</h3><p>If goods don’t arrive or there’s a problem, the escrow can be frozen and the case reviewed. Funds stay locked instead of being released to the wrong person. In a confirmed failed delivery, the buyer is refunded.</p></div>
      </section>

      <section className="lx-suppliers" id="suppliers">
        <div className="lx-suppliers-copy">
          <p className="eyebrow" style={{ marginBottom: 8 }}>FOR SUPPLIERS</p>
          <h2>Get orders. Get paid on approval.</h2>
          <p>List your products once, receive restock orders from nearby shops, and get paid in cNGN when delivery is confirmed.</p>
          <ul className="lx-points"><li>Simple storefront for your products and prices</li><li>Pending orders with delivery details</li><li>Payout status you can track</li></ul>
          <div className="row" style={{ marginTop: 18 }}><Link href="/supplier" className="btn primary">Open supplier store</Link><Link href="/supplier?demo=1" className="btn">See supplier dashboard</Link></div>
        </div>
        <div className="lx-suppliers-mock" aria-label="Supplier dashboard preview">
          <div className="mock-card">
            <div className="mock-top"><span>Supplier dashboard</span><span className="badge green">Live</span></div>
            <div className="mock-stat-grid">
              <div className="mock-stat"><small>Pending orders</small><strong>3</strong></div>
              <div className="mock-stat"><small>Today&apos;s sales</small><strong>₦84,000</strong></div>
              <div className="mock-stat"><small>Payout status</small><strong>Ready</strong></div>
            </div>
            <div className="mock-list">
              <div className="mock-row"><span>Rice 50kg × 4</span><span className="badge amber">Awaiting confirmation</span></div>
              <div className="mock-row"><span>Vegetable oil 25L × 2</span><span className="badge green">Paid</span></div>
              <div className="mock-row"><span>Indomie carton × 10</span><span className="badge">Preparing</span></div>
            </div>
          </div>
        </div>
      </section>

      <section className="lx-lang" id="languages">
        <header>
          <p className="eyebrow" style={{ marginBottom: 8 }}>SPEAK NATURALLY</p>
          <h2>Order in the language you use every day.</h2>
          <p>Type or speak. Emporos understands English, Pidgin, Yoruba, Igbo, and Hausa.</p>
        </header>
        <div className="lx-lang-grid">
          <div className="lx-lang-card"><span className="badge">Pidgin</span><p>“Abeg find 2 bags of rice for Lekki, budget 90k, deliver tomorrow.”</p></div>
          <div className="lx-lang-card"><span className="badge">Yoruba</span><p>“Mo fẹ ra apoti indomie mẹwa fun Surulere, owo mi ko kọja ₦25,000.”</p></div>
          <div className="lx-lang-card"><span className="badge">Igbo</span><p>“Chọta m akpa osikapa abụọ na Aba, ego m bụ ₦80,000, bịa n’ụbọchị abụọ.”</p></div>
          <div className="lx-lang-card"><span className="badge">Hausa</span><p>“Nemo min buhun shinkafa 2 a Kano, kasafin kuɗi ₦80,000, a kawo cikin kwana 2.”</p></div>
        </div>
        <div className="row" style={{ justifyContent: "center", marginTop: 18 }}><Link href="/app?demo=1" className="btn primary">Try a sample order</Link></div>
      </section>

      <footer className="lx-footer">
        <LogoMark size={28} />
        <span>Payments on Celo are final. Verify supplier wallets.</span>
        <nav>
          <Link href="/supplier">Sell on Emporos</Link>
          <Link href="/agents">Agents</Link>
          <Link href="/docs">Docs</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/login">Sign in</Link>
        </nav>
      </footer>
    </div>
  );
}
