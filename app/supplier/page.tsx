"use client";

import { LogoMark } from "@/components/Logo.tsx";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { getAddress, isAddress } from "viem";
import { useApp } from "@/components/AppContext.tsx";
import { IncomingPayments } from "@/components/IncomingPayments.tsx";
import { SupplierGroups } from "@/components/SupplierGroups.tsx";
import { WithdrawPanel } from "@/components/WithdrawPanel.tsx";
import { errorText } from "@/components/ui.tsx";
import { hasSavedAltanaCredential } from "@/lib/altana.ts";
import { formatNaira, isNaira } from "@/lib/money.ts";
import type { Product, Supplier } from "@/lib/types.ts";

const emptyProduct = { name: "", unit: "", unitPrice: "", deliveryFee: "0", stock: "", deliveryDays: "", deliveryAreas: "", bulkPrice: "", bulkMin: "" };

export default function SupplierPortal() {
  const { ready, user, store } = useApp();
  const [demo] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      const fromUrl = new URLSearchParams(window.location.search).get("demo") === "1";
      if (fromUrl) window.sessionStorage.setItem("emporos.demo", "1");
      return fromUrl || window.sessionStorage.getItem("emporos.demo") === "1";
    } catch { return false; }
  });
  const [mine, setMine] = useState<Supplier[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [products, setProducts] = useState<Product[]>([]);
  const [profile, setProfile] = useState({ name: "", location: "", walletAddress: "", contact: "" });
  const [form, setForm] = useState(emptyProduct);
  const [editing, setEditing] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [creatingPayout, setCreatingPayout] = useState(false);
  const [pendingPayoutWallet, setPendingPayoutWallet] = useState("");
  const [payoutRecoveryVerified, setPayoutRecoveryVerified] = useState(false);
  const [payoutReady, setPayoutReady] = useState(false);
  const [copiedPayout, setCopiedPayout] = useState(false);
  const [pendingPayoutLoaded, setPendingPayoutLoaded] = useState(false);
  const [savedPayoutCredential, setSavedPayoutCredential] = useState<boolean | null>(null);
  const pendingPayoutKey = user ? `emporos.supplier.pendingPayout.${user.id}` : "";

  const needsLogin = !user && !demo;

  const load = useCallback(async () => {
    if (needsLogin) return;
    const list = await store.listMySuppliers();
    setMine(list);
    const id = selected && list.some((s) => s.id === selected) ? selected : list[0]?.id ?? "";
    setSelected(id);
    setProducts(id ? await store.listProducts(id) : []);
  }, [needsLogin, selected, store]);

  useEffect(() => { if (ready) load().catch((e) => setMsg({ text: errorText(e), error: true })); }, [ready, load]);

  useEffect(() => {
    if (!ready || !user) return;
    try {
      const saved = localStorage.getItem(pendingPayoutKey);
      if (saved && isAddress(saved)) {
        const walletAddress = getAddress(saved);
        setPendingPayoutWallet(walletAddress);
        setProfile((currentProfile) => ({ ...currentProfile, walletAddress }));
      }
    } catch {
      setMsg({ text: "Couldn't restore the pending payout account. Do not send funds to an address from a previous setup until you confirm it here.", error: true });
    } finally {
      setPendingPayoutLoaded(true);
    }
  }, [ready, user, pendingPayoutKey]);

  const current = mine.find((s) => s.id === selected);
  useEffect(() => {
    if (!current?.walletAddress) {
      setSavedPayoutCredential(null);
      return;
    }
    setSavedPayoutCredential(hasSavedAltanaCredential(current.walletAddress));
  }, [current?.walletAddress]);

  useEffect(() => {
    if (current && pendingPayoutLoaded && !pendingPayoutWallet) {
      try {
        const savedPending = localStorage.getItem(pendingPayoutKey);
        if (savedPending && isAddress(savedPending)) return;
      } catch {
        setMsg({ text: "Couldn't check for a pending payout account. Verify the address before editing this profile.", error: true });
        return;
      }
      setProfile({ name: current.name, location: current.location, walletAddress: current.walletAddress, contact: current.contact ?? "" });
    }
  }, [current, pendingPayoutKey, pendingPayoutLoaded, pendingPayoutWallet]);

  async function createPayout() {
    setCreatingPayout(true);
    setMsg({ text: "Follow your phone's fingerprint or Face ID prompt…" });
    try {
      const { setUpAltanaWallet } = await import("@/lib/altana.ts");
      const walletAddress = await setUpAltanaWallet("Emporos supplier payout");
      let savedPendingAddress = true;
      try {
        localStorage.setItem(pendingPayoutKey, walletAddress);
      } catch {
        savedPendingAddress = false;
      }
      setPendingPayoutWallet(walletAddress);
      setPayoutRecoveryVerified(false);
      setPayoutReady(false);
      setProfile((p) => ({ ...p, walletAddress }));
      setMsg({
        text: savedPendingAddress
          ? "Payout account created. Verify it and complete a small test withdrawal before saving it for incoming payments."
          : "Payout account created, but this browser couldn't save its pending address. Keep this page open and complete the test withdrawal before leaving.",
        ...(savedPendingAddress ? {} : { error: true }),
      });
    } catch (e) {
      setMsg({ text: errorText(e), error: true });
    } finally {
      setCreatingPayout(false);
    }
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (!profile.name.trim()) throw new Error("Business name is required.");
      if (pendingPayoutWallet && profile.walletAddress.toLowerCase() === pendingPayoutWallet.toLowerCase() && !payoutReady) {
        throw new Error("Verify this payout account and complete its small test withdrawal before saving it for incoming payments.");
      }
      if (profile.walletAddress && !isAddress(profile.walletAddress)) throw new Error("Wallet address is not valid.");
      const saved = await store.saveSupplier({
        ...(current ? { id: current.id } : {}),
        name: profile.name.trim(),
        location: profile.location.trim(),
        walletAddress: profile.walletAddress ? getAddress(profile.walletAddress) : "",
        currency: "cNGN",
        ...(profile.contact.trim() ? { contact: profile.contact.trim() } : {}),
      });
      localStorage.removeItem(pendingPayoutKey);
      setPendingPayoutWallet("");
      setPayoutRecoveryVerified(false);
      setPayoutReady(false);
      setSelected(saved.id);
      setMsg({ text: "Supplier profile saved." });
      await load();
    } catch (e) {
      setMsg({ text: errorText(e), error: true });
    }
  }

  async function copyPendingPayout() {
    if (!pendingPayoutWallet) return;
    await navigator.clipboard.writeText(pendingPayoutWallet).catch(() => undefined);
    setCopiedPayout(true);
    setTimeout(() => setCopiedPayout(false), 2000);
  }

  async function saveProduct(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (!current) throw new Error("Save your supplier profile first.");
      const unitPrice = form.unitPrice.replace(/[₦,\s]/g, "");
      const deliveryFee = (form.deliveryFee || "0").replace(/[₦,\s]/g, "");
      if (!form.name.trim()) throw new Error("Product name is required.");
      if (!isNaira(unitPrice) || !isNaira(deliveryFee)) throw new Error("Prices must be naira amounts, e.g. 36500.");
      const stock = Number(form.stock);
      const deliveryDays = Number(form.deliveryDays);
      if (!Number.isInteger(stock) || stock < 0) throw new Error("Stock must be a whole number.");
      if (!Number.isInteger(deliveryDays) || deliveryDays < 0) throw new Error("Delivery days must be a whole number.");
      const deliveryAreas = form.deliveryAreas.split(",").map((a) => a.trim()).filter(Boolean);
      if (deliveryAreas.length === 0) throw new Error('Add at least one delivery area, or "nationwide".');
      const bulkPrice = form.bulkPrice.replace(/[₦,\s]/g, "");
      const bulkMin = Number(form.bulkMin);
      const hasBulk = Boolean(bulkPrice || form.bulkMin);
      if (hasBulk) {
        if (!isNaira(bulkPrice) || !Number.isInteger(bulkMin) || bulkMin < 2) throw new Error("For a bulk offer, give both a bulk price and a minimum quantity (2 or more).");
        if (Number(bulkPrice) >= Number(unitPrice)) throw new Error("The bulk price should be lower than your normal price.");
      }
      await store.saveProduct({
        ...(editing ? { id: editing } : {}),
        supplierId: current.id,
        name: form.name.trim(),
        unit: form.unit.trim() || "unit",
        unitPrice,
        deliveryFee,
        stock,
        deliveryDays,
        deliveryAreas,
        ...(hasBulk ? { bulkPrice, bulkMin } : {}),
      });
      setForm(emptyProduct);
      setEditing(null);
      setMsg({ text: editing ? "Product updated." : "Product listed." });
      await load();
    } catch (e) {
      setMsg({ text: errorText(e), error: true });
    }
  }

  function edit(p: Product) {
    setEditing(p.id);
    setForm({ name: p.name, unit: p.unit, unitPrice: p.unitPrice, deliveryFee: p.deliveryFee, stock: String(p.stock), deliveryDays: String(p.deliveryDays), deliveryAreas: p.deliveryAreas.join(", "), bulkPrice: p.bulkPrice ?? "", bulkMin: p.bulkMin ? String(p.bulkMin) : "" });
    window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
  }

  const inStock = products.filter((p) => p.stock > 0).length;
  const outOfStock = products.length - inStock;

  if (demo && !user) {
    const demoProducts = [
      { name: "Parboiled rice 50kg", price: "₦42,000", stock: "30 bags", status: "In stock" },
      { name: "Vegetable oil 25L", price: "₦38,500", stock: "12 kegs", status: "In stock" },
      { name: "Indomie carton", price: "₦6,200", stock: "8 cartons", status: "Low stock" },
    ];
    const demoOrders = [
      { id: "ORD-1042", item: "Rice 50kg × 4", buyer: "Blessing Stores, Lekki", amount: "₦168,000", status: "Awaiting confirmation" },
      { id: "ORD-1041", item: "Vegetable oil 25L × 2", buyer: "Kemi Mart, Yaba", amount: "₦77,000", status: "Paid" },
      { id: "ORD-1040", item: "Indomie carton × 10", buyer: "Uche Shop, Surulere", amount: "₦62,000", status: "Preparing" },
    ];
    return (
      <>
        <header className="topbar">
          <Link className="brand" href="/"><LogoMark size={26} /><span>emporos</span></Link>
          <div className="topbar-right">
            <span className="badge amber">Demo mode</span>
            <details className="menu">
              <summary className="menu-btn" aria-label="Open menu">
                <span className="menu-icon" aria-hidden="true"><span /><span /><span /></span>
                <span className="menu-label">Menu</span>
              </summary>
              <nav className="menu-panel" aria-label="App menu">
                <Link href="/app?demo=1" className="menu-item"><span className="menu-item-label">Buy</span><span className="menu-item-note">Find products and pay suppliers</span></Link>
                <Link href="/supplier?demo=1" aria-current="page" className="menu-item"><span className="menu-item-label">Store</span><span className="menu-item-note">Manage your seller workspace</span></Link>
                <Link href="/docs" className="menu-item"><span className="menu-item-label">Docs</span><span className="menu-item-note">How Emporos works</span></Link>
                <Link href="/privacy" className="menu-item"><span className="menu-item-label">Privacy Policy</span><span className="menu-item-note">How your data is handled</span></Link>
              </nav>
            </details>
          </div>
        </header>
        <main className="shell">
          <section className="page-head">
            <p className="eyebrow" style={{ marginBottom: 6 }}>FOR SUPPLIERS</p>
            <h1>Supplier dashboard (demo)</h1>
            <p>See how suppliers receive orders and get paid after delivery is confirmed.</p>
          </section>

          <section className="grid-3" style={{ marginTop: 0 }}>
            <div className="panel"><div className="small muted">Pending orders</div><div className="big" style={{ marginTop: 6 }}>3</div></div>
            <div className="panel"><div className="small muted">Today&apos;s sales</div><div className="big" style={{ marginTop: 6 }}>₦84,000</div></div>
            <div className="panel"><div className="small muted">Payout status</div><div className="big" style={{ marginTop: 6 }}>Ready</div><div className="small muted">Next payout after confirmation</div></div>
          </section>

          <section className="panel">
            <div className="row between"><h2>Inventory</h2><span className="badge">Sample</span></div>
            <div className="table-wrap">
              <table className="simple">
                <thead><tr><th>Product</th><th>Price</th><th>Stock</th><th>Status</th></tr></thead>
                <tbody>
                  {demoProducts.map((p) => (
                    <tr key={p.name}><td>{p.name}</td><td>{p.price}</td><td>{p.stock}</td><td><span className={`badge ${p.status === "Low stock" ? "amber" : "green"}`}>{p.status}</span></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel">
            <div className="row between"><h2>Pending orders</h2><span className="badge">Sample</span></div>
            <ul className="list">
              {demoOrders.map((o) => (
                <li key={o.id} className="item">
                  <div className="row between" style={{ gap: 10 }}>
                    <div>
                      <div className="item-title">{o.item}</div>
                      <div className="small muted">{o.id} · {o.buyer}</div>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div><strong>{o.amount}</strong></div>
                      <span className={`badge ${o.status === "Paid" ? "green" : o.status === "Awaiting confirmation" ? "amber" : ""}`}>{o.status}</span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="panel accent">
            <h2>Get paid when delivery is confirmed</h2>
            <p className="sub">Customers pay into escrow first. You deliver the goods. When the customer confirms, the money is released to you in cNGN.</p>
            <div className="row" style={{ marginTop: 12 }}>
              <Link href="/login?role=supplier" className="btn primary">Create supplier account</Link>
              <Link href="/app?demo=1" className="btn">Try buyer demo</Link>
            </div>
          </section>
        </main>
      </>
    );
  }

  return (
    <>
      <header className="topbar">
        <Link className="brand" href="/"><LogoMark size={26} /><span>emporos</span></Link>
        <div className="topbar-right">
          <span className="badge">My store</span>
          <details className="menu">
            <summary className="menu-btn" aria-label="Open menu">
              <span className="menu-icon" aria-hidden="true"><span /><span /><span /></span>
              <span className="menu-label">Menu</span>
            </summary>
            <nav className="menu-panel" aria-label="App menu">
              <Link href="/app" className="menu-item" onClick={(e) => e.currentTarget.closest("details")?.removeAttribute("open")}><span className="menu-item-label">Buy</span><span className="menu-item-note">Find products and pay suppliers</span></Link>
              <Link href="/app/orders" className="menu-item" onClick={(e) => e.currentTarget.closest("details")?.removeAttribute("open")}><span className="menu-item-label">Orders</span><span className="menu-item-note">Track purchases and receipts</span></Link>
              <Link href="/app/suppliers" className="menu-item" onClick={(e) => e.currentTarget.closest("details")?.removeAttribute("open")}><span className="menu-item-label">Suppliers</span><span className="menu-item-note">Find and trust suppliers</span></Link>
              <Link href="/app/add-money" className="menu-item" onClick={(e) => e.currentTarget.closest("details")?.removeAttribute("open")}><span className="menu-item-label">Money</span><span className="menu-item-note">Add money and withdraw</span></Link>
              <Link href="/supplier" aria-current="page" className="menu-item" onClick={(e) => e.currentTarget.closest("details")?.removeAttribute("open")}><span className="menu-item-label">Store</span><span className="menu-item-note">Manage your seller workspace</span></Link>
              <Link href="/app/settings" className="menu-item" onClick={(e) => e.currentTarget.closest("details")?.removeAttribute("open")}><span className="menu-item-label">Account</span><span className="menu-item-note">Profile, rules, auto-pay</span></Link>
              <Link href="/docs" className="menu-item" onClick={(e) => e.currentTarget.closest("details")?.removeAttribute("open")}><span className="menu-item-label">Docs</span><span className="menu-item-note">How Emporos works</span></Link>
              <Link href="/privacy" className="menu-item" onClick={(e) => e.currentTarget.closest("details")?.removeAttribute("open")}><span className="menu-item-label">Privacy Policy</span><span className="menu-item-note">How your data is handled</span></Link>
            </nav>
          </details>
        </div>
      </header>
      <main className="shell">
        <section className="page-head">
          <p className="eyebrow" style={{ marginBottom: 6 }}>SELLER WORKSPACE</p>
          <h1>Sell to shops</h1>
          <p>Manage your profile, products, incoming payments, and payouts in one place.</p>
        </section>

        {needsLogin ? (
          <section className="panel">
            <h2>Sign in to your supplier account</h2>
            <p className="sub">Manage listings, receive cNGN payments, and cash out.</p>
            <div className="stack">
              <Link className="btn primary block" href="/login?next=/supplier">Sign in</Link>
              <Link className="btn block" href="/start?type=supplier">New supplier? Create an account</Link>
            </div>
          </section>
        ) : (
          <>
            {msg && <div className={`notice ${msg.error ? "error" : "ok"}`}>{msg.text}</div>}

            {current && (
              <section className="panel accent">
                <div className="row between" style={{ alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                  <div>
                    <div className="small muted" style={{ marginBottom: 4 }}>Supplier dashboard</div>
                    <h2 style={{ margin: 0 }}>{current.name}</h2>
                    <p className="sub" style={{ marginTop: 6 }}>{current.location || "Location not set"}{current.contact ? ` · ${current.contact}` : ""}</p>
                  </div>
                  <span className={`badge ${current.verified ? "green" : "amber"}`}>{current.verified ? "✓ Verified" : "Awaiting verification"}</span>
                </div>
                <div className="grid-3" style={{ marginTop: 14 }}>
                  <div className="item" style={{ margin: 0 }}>
                    <div className="small muted">Products</div>
                    <div className="big" style={{ marginTop: 4 }}>{products.length}</div>
                  </div>
                  <div className="item" style={{ margin: 0 }}>
                    <div className="small muted">In stock</div>
                    <div className="big" style={{ marginTop: 4 }}>{inStock}</div>
                  </div>
                  <div className="item" style={{ margin: 0 }}>
                    <div className="small muted">Payout</div>
                    <div style={{ marginTop: 6, fontWeight: 700 }}>{current.walletAddress ? "Ready" : "Not set"}</div>
                    <div className="small muted">{outOfStock > 0 ? `${outOfStock} out of stock` : "All listings active"}</div>
                  </div>
                </div>
              </section>
            )}

            {mine.length > 1 && (
              <label className="field" style={{ marginTop: 14 }}>
                <span>Business</span>
                <select value={selected} disabled={Boolean(pendingPayoutWallet)} onChange={(e) => setSelected(e.target.value)}>
                  {mine.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
            )}

            {pendingPayoutWallet && (
              <section className="panel">
                <h2>Verify your new payout account</h2>
                <p className="sub">We won&apos;t save or publish this payout address until its passkey is verified and a small withdrawal confirms.</p>
                {payoutRecoveryVerified && !payoutReady && (
                  <div className="stack" style={{ marginTop: 10 }}>
                    <div className="notice warn">Send only a small cNGN test deposit (up to ₦500) and a small amount of CELO for network fees. Keep the rest elsewhere until the withdrawal succeeds.</div>
                    <div className="mono add-address">{pendingPayoutWallet}</div>
                    <button className="btn block" onClick={() => void copyPendingPayout()}>{copiedPayout ? "Copied" : "Copy test deposit address"}</button>
                  </div>
                )}
                {payoutReady && <div className="notice ok">Test withdrawal confirmed. Save your supplier profile to publish this payout address.</div>}
                <WithdrawPanel
                  key={pendingPayoutWallet}
                  wallet={pendingPayoutWallet as `0x${string}`}
                  title="Test your payout withdrawal"
                  intro="Verify the saved passkey first. Then, after a small test deposit arrives, withdraw up to ₦500 to a Celo wallet you control."
                  requireRecoveryCheck
                  onRecoveryVerified={(activated) => {
                    setPayoutRecoveryVerified(true);
                    if (activated) setPayoutReady(true);
                  }}
                  onSuccessfulSend={() => setPayoutReady(true)}
                />
              </section>
            )}

            <section className="panel">
              <div className="row between" style={{ alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <h2>{current ? "Business profile" : "Create your supplier profile"}</h2>
                  <p className="sub">This is what buyers see when they order from you.</p>
                </div>
                {current && (current.verified ? <span className="badge green">✓ Verified</span> : <span className="badge amber">Awaiting verification</span>)}
              </div>
              <form className="stack" onSubmit={(e) => void saveProfile(e)} style={{ marginTop: 10 }}>
                <div className="grid-2">
                  <label className="field"><span>Business name</span><input value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} required /></label>
                  <label className="field"><span>Location</span><input value={profile.location} onChange={(e) => setProfile({ ...profile, location: e.target.value })} placeholder="Lagos" /></label>
                </div>
                {profile.walletAddress ? (
                  <label className="field">
                    <span>Payout address (Celo)</span>
                    <input className="mono" value={profile.walletAddress} readOnly={Boolean(pendingPayoutWallet && !payoutReady)} onChange={(e) => {
                      const walletAddress = e.target.value.trim();
                      setProfile({ ...profile, walletAddress });
                      if (pendingPayoutWallet && walletAddress.toLowerCase() !== pendingPayoutWallet.toLowerCase()) {
                        localStorage.removeItem(pendingPayoutKey);
                        setPendingPayoutWallet("");
                        setPayoutRecoveryVerified(false);
                        setPayoutReady(false);
                      }
                    }} />
                  </label>
                ) : (
                  <div className="field">
                    <span>Payout account</span>
                    <p className="small muted" style={{ margin: "0 0 8px" }}>Create a payout account to receive cNGN payments from buyers.</p>
                    <button type="button" className="btn block" disabled={creatingPayout} onClick={() => void createPayout()}>
                      {creatingPayout ? "One moment…" : "Create payout account (fingerprint / Face ID)"}
                    </button>
                    <details className="tech" style={{ marginTop: 10 }}>
                      <summary>I already have a Celo wallet</summary>
                      <input className="mono" style={{ marginTop: 8 }} value={profile.walletAddress} onChange={(e) => setProfile({ ...profile, walletAddress: e.target.value.trim() })} placeholder="0x…" />
                    </details>
                  </div>
                )}
                <label className="field"><span>Contact (phone or email)</span><input value={profile.contact} onChange={(e) => setProfile({ ...profile, contact: e.target.value })} placeholder="Phone or email for buyers" /></label>
                <button className="btn primary block" disabled={Boolean(pendingPayoutWallet && !payoutReady)}>{current ? "Save profile" : "Create supplier profile"}</button>
                <p className="small muted" style={{ margin: 0 }}>Payments to a wrong address can't be reversed. Double-check your payout address.</p>
              </form>
            </section>

            {current && <IncomingPayments wallet={current.walletAddress} />}
            {current && <SupplierGroups />}
            {current?.walletAddress && savedPayoutCredential && (
              <WithdrawPanel
                key={current.walletAddress}
                wallet={current.walletAddress as `0x${string}`}
                title="Cash out"
                intro="Send your earnings to your exchange account to turn them into naira in your bank. This works for payout accounts created here with your fingerprint; if you use your own wallet app, send from that app instead."
                requireRecoveryCheck
              />
            )}
            {current?.walletAddress && savedPayoutCredential === false && (
              <section className="panel">
                <h2>Cash out</h2>
                <p className="sub">This payout address wasn&apos;t created on this device with an Emporos passkey. For your security, Emporos can&apos;t sign withdrawals from it. Send from your wallet app instead.</p>
              </section>
            )}
            {current?.walletAddress && savedPayoutCredential === null && (
              <section className="panel"><h2>Cash out</h2><p className="sub">Checking payout-account recovery details…</p></section>
            )}

            {current && (
              <>
                <section className="panel">
                  <div className="row between" style={{ alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                    <div>
                      <h2>Products</h2>
                      <p className="sub">Manage your catalog. Buyers can only order what you list here.</p>
                    </div>
                    <span className="badge">{products.length} listed</span>
                  </div>
                  {products.length === 0 ? (
                    <div className="notice" style={{ marginTop: 12 }}>No products yet. Add your first product below so shops can find and order from you.</div>
                  ) : (
                    <ul className="list" style={{ marginTop: 12 }}>
                      {products.map((p) => (
                        <li key={p.id} className="item" style={{ padding: "14px 0" }}>
                          <div className="row between" style={{ alignItems: "flex-start", gap: 12 }}>
                            <div style={{ minWidth: 0 }}>
                              <div className="item-title" style={{ fontSize: 16 }}>{p.name}</div>
                              <div className="small muted" style={{ marginTop: 4 }}>{p.unit} · {p.deliveryAreas.join(", ")}</div>
                            </div>
                            <div style={{ textAlign: "right" }}>
                              <strong style={{ fontSize: 16 }}>{formatNaira(p.unitPrice)}</strong>
                              <div className="small muted">per {p.unit}</div>
                            </div>
                          </div>
                          <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                            <span className={`badge ${p.stock > 0 ? "green" : "amber"}`}>{p.stock > 0 ? `${p.stock} in stock` : "Out of stock"}</span>
                            <span className="badge">{p.deliveryDays}d delivery</span>
                            <span className="badge">{formatNaira(p.deliveryFee)} fee</span>
                            {p.bulkPrice && p.bulkMin ? <span className="badge">Bulk: {formatNaira(p.bulkPrice)} / {p.bulkMin}+</span> : null}
                          </div>
                          <div className="row" style={{ marginTop: 10 }}>
                            <button className="btn small" onClick={() => edit(p)}>Edit</button>
                            <button className="btn small danger" onClick={() => void store.deleteProduct(p.id).then(load)}>Remove</button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="panel">
                  <div className="row between" style={{ alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                    <div>
                      <h2>{editing ? "Edit product" : "Add a product"}</h2>
                      <p className="sub">{editing ? "Update pricing, stock, or delivery details." : "List a product buyers can order from Emporos."}</p>
                    </div>
                    {editing && <span className="badge amber">Editing</span>}
                  </div>
                  <form className="stack" onSubmit={(e) => void saveProduct(e)} style={{ marginTop: 10 }}>
                    <label className="field"><span>Product name</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Parboiled rice 50kg bag" required /></label>
                    <div className="grid-2">
                      <label className="field"><span>Unit</span><input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="50kg bag" /></label>
                      <label className="field"><span>Price per unit (₦)</span><input inputMode="decimal" value={form.unitPrice} onChange={(e) => setForm({ ...form, unitPrice: e.target.value })} placeholder="36500" required /></label>
                      <label className="field"><span>Stock available</span><input inputMode="numeric" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} placeholder="120" required /></label>
                      <label className="field"><span>Delivery time (days)</span><input inputMode="numeric" value={form.deliveryDays} onChange={(e) => setForm({ ...form, deliveryDays: e.target.value })} placeholder="2" required /></label>
                      <label className="field"><span>Delivery fee per order (₦)</span><input inputMode="decimal" value={form.deliveryFee} onChange={(e) => setForm({ ...form, deliveryFee: e.target.value })} placeholder="0" /></label>
                      <label className="field"><span>Delivery areas</span><input value={form.deliveryAreas} onChange={(e) => setForm({ ...form, deliveryAreas: e.target.value })} placeholder="Lagos, Ogun or nationwide" /></label>
                    </div>
                    <details className="tech" open={Boolean(form.bulkPrice || form.bulkMin)}>
                      <summary>Bulk price for group orders (optional)</summary>
                      <p className="small muted" style={{ margin: "8px 0" }}>Shops can team up to reach your minimum. You get one big order; each shop pays its own share.</p>
                      <div className="grid-2">
                        <label className="field"><span>Bulk price per unit (₦)</span><input inputMode="decimal" value={form.bulkPrice} onChange={(e) => setForm({ ...form, bulkPrice: e.target.value })} placeholder="34000" /></label>
                        <label className="field"><span>Minimum quantity for bulk</span><input inputMode="numeric" value={form.bulkMin} onChange={(e) => setForm({ ...form, bulkMin: e.target.value.replace(/\D/g, "") })} placeholder="200" /></label>
                      </div>
                    </details>
                    <div className="row" style={{ gap: 10 }}>
                      <button className="btn primary block">{editing ? "Save changes" : "List product"}</button>
                      {editing && <button type="button" className="btn block" onClick={() => { setEditing(null); setForm(emptyProduct); }}>Cancel</button>}
                    </div>
                  </form>
                </section>
              </>
            )}
          </>
        )}
      </main>
    </>
  );
}
