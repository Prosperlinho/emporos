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

  const needsLogin = !user;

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

  /** A fingerprint-protected payout account, so suppliers don't need to know what a wallet is. */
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
      const unitPrice = form.unitPrice.replace(/[\u20A6,\s]/g, "");
      const deliveryFee = (form.deliveryFee || "0").replace(/[\u20A6,\s]/g, "");
      if (!form.name.trim()) throw new Error("Product name is required.");
      if (!isNaira(unitPrice) || !isNaira(deliveryFee)) throw new Error("Prices must be naira amounts, e.g. 36500.");
      const stock = Number(form.stock);
      const deliveryDays = Number(form.deliveryDays);
      if (!Number.isInteger(stock) || stock < 0) throw new Error("Stock must be a whole number.");
      if (!Number.isInteger(deliveryDays) || deliveryDays < 0) throw new Error("Delivery days must be a whole number.");
      const deliveryAreas = form.deliveryAreas.split(",").map((a) => a.trim()).filter(Boolean);
      if (deliveryAreas.length === 0) throw new Error('Add at least one delivery area, or "nationwide".');
      // Optional bulk offer for group orders: both fields or neither.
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

  return (
    <>
      <header className="topbar">
        <Link className="brand" href="/"><LogoMark size={26} /><span>emporos</span></Link>
        <span className="badge">Supplier portal</span>
      </header>
      <main className="shell">
        <section className="page-head">
          <h1>Sell to shops</h1>
          <p>Shops order from you through Emporos and pay in naira. You don&apos;t need to know anything about crypto.</p>
        </section>
        <ol className="how-steps">
          <li><b>List what you sell</b><span>Price, stock, how fast you deliver, and where.</span></li>
          <li><b>A shop orders</b><span>Their payment is locked for you straight away. You can see it&apos;s there.</span></li>
          <li><b>Deliver, get paid</b><span>The shop confirms it arrived and the money is yours. Cash out to your bank via any exchange.</span></li>
        </ol>

        {needsLogin ? (
          <section className="panel">
            <p>Sign in to manage your listings.</p>
            <Link className="btn primary block" href="/login?next=/supplier">Sign in</Link>
            <Link className="btn block" href="/start?type=supplier">New supplier? Create an account</Link>
          </section>
        ) : (
          <>
            {msg && <div className={`notice ${msg.error ? "error" : "ok"}`}>{msg.text}</div>}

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
                    <button className="btn block" onClick={() => void copyPendingPayout()}>{copiedPayout ? "Copied ✓" : "Copy test deposit address"}</button>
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
              <div className="row between">
                <h2>{current ? "Your supplier profile" : "Create your supplier profile"}</h2>
                {current && (current.verified ? <span className="badge green">✓ Verified</span> : <span className="badge amber">Awaiting verification</span>)}
              </div>
              <form className="stack" onSubmit={(e) => void saveProfile(e)} style={{ marginTop: 10 }}>
                <div className="grid-2">
                  <label className="field"><span>Business name</span><input value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} required /></label>
                  <label className="field"><span>Location</span><input value={profile.location} onChange={(e) => setProfile({ ...profile, location: e.target.value })} placeholder="Lagos" /></label>
                </div>
                {profile.walletAddress ? (
                  <label className="field">
                    <span>Where you get paid</span>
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
                    <span>Where you get paid</span>
                    <button type="button" className="btn block" disabled={creatingPayout} onClick={() => void createPayout()}>
                      {creatingPayout ? "One moment…" : "Create my payout account (fingerprint / Face ID)"}
                    </button>
                    <details className="tech">
                      <summary>I already have a Celo wallet</summary>
                      <input className="mono" style={{ marginTop: 8 }} value={profile.walletAddress} onChange={(e) => setProfile({ ...profile, walletAddress: e.target.value.trim() })} placeholder="0x…" />
                    </details>
                  </div>
                )}
                <label className="field"><span>Contact</span><input value={profile.contact} onChange={(e) => setProfile({ ...profile, contact: e.target.value })} placeholder="Phone or email for buyers" /></label>
                <button className="btn primary block" disabled={Boolean(pendingPayoutWallet && !payoutReady)}>Save profile</button>
                <p className="small muted">Payments to a wrong address can't be reversed.</p>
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
                  <h2>Your products ({products.length})</h2>
                  <ul className="list" style={{ marginTop: 10 }}>
                    {products.map((p) => (
                      <li key={p.id} className="item">
                        <div className="row between">
                          <span className="item-title">{p.name}</span>
                          <strong>{formatNaira(p.unitPrice)}<span className="small muted">/{p.unit}</span></strong>
                        </div>
                        <div className="small muted">{p.stock} in stock · {p.deliveryDays}d · {formatNaira(p.deliveryFee)} delivery · {p.deliveryAreas.join(", ")}</div>
                        <div className="row" style={{ marginTop: 8 }}>
                          <button className="btn small" onClick={() => edit(p)}>Edit</button>
                          <button className="btn small danger" onClick={() => void store.deleteProduct(p.id).then(load)}>Remove</button>
                        </div>
                      </li>
                    ))}
                    {products.length === 0 && <li className="muted small">No products yet.</li>}
                  </ul>
                </section>

                <section className="panel">
                  <h2>{editing ? "Edit product" : "Add a product"}</h2>
                  <form className="stack" onSubmit={(e) => void saveProduct(e)} style={{ marginTop: 10 }}>
                    <label className="field"><span>Product</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Parboiled rice 50kg bag" required /></label>
                    <div className="grid-2">
                      <label className="field"><span>Unit</span><input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="50kg bag" /></label>
                      <label className="field"><span>Price per unit (₦)</span><input inputMode="decimal" value={form.unitPrice} onChange={(e) => setForm({ ...form, unitPrice: e.target.value })} placeholder="36500" required /></label>
                      <label className="field"><span>In stock</span><input inputMode="numeric" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} placeholder="120" required /></label>
                      <label className="field"><span>Delivery days</span><input inputMode="numeric" value={form.deliveryDays} onChange={(e) => setForm({ ...form, deliveryDays: e.target.value })} placeholder="2" required /></label>
                      <label className="field"><span>Delivery fee per order (₦)</span><input inputMode="decimal" value={form.deliveryFee} onChange={(e) => setForm({ ...form, deliveryFee: e.target.value })} /></label>
                      <label className="field"><span>Delivers to</span><input value={form.deliveryAreas} onChange={(e) => setForm({ ...form, deliveryAreas: e.target.value })} placeholder="Lagos, Ogun or nationwide" /></label>
                    </div>
                    <details className="tech" open={Boolean(form.bulkPrice || form.bulkMin)}>
                      <summary>Bulk price for group orders (optional)</summary>
                      <p className="small muted" style={{ margin: "8px 0" }}>Shops can team up to reach your minimum. You get one big order; each shop pays its own share.</p>
                      <div className="grid-2">
                        <label className="field"><span>Bulk price per unit (₦)</span><input inputMode="decimal" value={form.bulkPrice} onChange={(e) => setForm({ ...form, bulkPrice: e.target.value })} placeholder="34000" /></label>
                        <label className="field"><span>When shops order at least</span><input inputMode="numeric" value={form.bulkMin} onChange={(e) => setForm({ ...form, bulkMin: e.target.value.replace(/\D/g, "") })} placeholder="200" /></label>
                      </div>
                    </details>
                    <button className="btn primary block">{editing ? "Save changes" : "List product"}</button>
                    {editing && <button type="button" className="btn block" onClick={() => { setEditing(null); setForm(emptyProduct); }}>Cancel edit</button>}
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
