"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useApp } from "@/components/AppContext.tsx";
import { LogoMark } from "@/components/Logo.tsx";
import { errorText } from "@/components/ui.tsx";
import { formatNaira } from "@/lib/money.ts";
import { createAccountWithPasskey, passkeysSupported } from "@/lib/passkey-client.ts";
import { DEFAULT_RULES } from "@/lib/rules.ts";

const LIMITS = ["100000", "500000", "1000000"];

/** Where to go after sign-up (e.g. back to a group invite). Only same-site paths. */
function nextPath(): string {
  if (typeof window === "undefined") return "/app";
  const next = new URLSearchParams(window.location.search).get("next") ?? "";
  return next.startsWith("/") && !next.startsWith("//") ? next : "/app";
}

function isSupplierSignup(): boolean {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).get("type") === "supplier";
}

/** Let users choose buyer or supplier onboarding before collecting role-specific details. */
export default function StartPage() {
  const { ready, configured, user, business, refreshUser, refreshBusiness, setBusiness } = useApp();
  const router = useRouter();
  const [accountType, setAccountType] = useState<"buyer" | "supplier">(() => isSupplierSignup() ? "supplier" : "buyer");
  const [roleSelected, setRoleSelected] = useState(isSupplierSignup);
  const supplierSignup = accountType === "supplier";
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState("");
  const [area, setArea] = useState("");
  const [limit, setLimit] = useState("500000");
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (ready && user && business && roleSelected && !supplierSignup) router.replace(nextPath());
  }, [ready, user, business, router, roleSelected, supplierSignup]);

  const weekly = limit === "custom" ? custom.replace(/\D/g, "") : limit;

  async function finish() {
    setBusy(true);
    setError("");
    try {
      if (!user) await createAccountWithPasskey(name, supplierSignup ? "supplier" : "buyer");
      const signedIn = user ?? await refreshUser();
      if (!signedIn) throw new Error("Account creation finished, but sign-in could not be confirmed. Please sign in and continue.");
      const { httpStore } = await import("@/lib/data/http-store.ts");
      if (supplierSignup) {
        const suppliers = await httpStore.listMySuppliers();
        if (suppliers.length === 0) {
          await httpStore.saveSupplier({
            name: name.trim(),
            location: area.trim(),
            walletAddress: "",
            currency: "cNGN",
          });
        }
        router.replace(nextPath() === "/app" ? "/supplier" : nextPath());
      } else {
        const saved = await httpStore.saveBusiness({
          name: name.trim(),
          location: area.trim(),
          defaultCurrency: "cNGN",
          rulesSavedAt: new Date().toISOString(),
          rules: { ...DEFAULT_RULES, maxPerOrder: weekly, periodCap: weekly, period: "weekly", requireApprovedSupplier: true },
        });
        setBusiness(saved);
        void refreshBusiness();
        router.replace(nextPath());
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (ready && !configured) {
    return (
      <main className="shell start">
        <p className="muted">Accounts are temporarily unavailable. Please try again later.</p>
      </main>
    );
  }

  return (
    <main className="shell start">
      <Link className="brand" href="/" aria-label="Emporos home"><LogoMark size={28} /><span>emporos</span></Link>
      {!roleSelected ? (
        <section className="start-card">
          <h1>How will you use Emporos?</h1>
          <p className="muted">Choose the account that fits. You can create a supplier profile without setting up a shop.</p>
          <div className="stack">
            <button type="button" className="btn primary block" onClick={() => { setAccountType("buyer"); setRoleSelected(true); }}>
              I buy for a shop
            </button>
            <button type="button" className="btn block" onClick={() => { setAccountType("supplier"); setRoleSelected(true); }}>
              I supply products to shops
            </button>
          </div>
        </section>
      ) : (
      <>
      <div className="timeline" aria-label={`Step ${supplierSignup && step === 3 ? 2 : step} of ${supplierSignup ? 2 : 3}`}>
        {(supplierSignup ? [1, 3] : [1, 2, 3]).map((n) => <span key={n} className={step >= n ? "on" : ""} />)}
      </div>

      {step === 1 && (
        <form className="start-card" onSubmit={(e) => { e.preventDefault(); if (name.trim()) setStep(supplierSignup ? 3 : 2); }}>
          <h1>{supplierSignup ? "What's your supplier business called?" : "What's your shop called?"}</h1>
          <label className="field"><span>{supplierSignup ? "Supplier business name" : "Shop name"}</span><input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={supplierSignup ? "Tunde Foods Wholesale" : "Mama Tunde Provisions"} maxLength={120} required /></label>
          <label className="field"><span>Where is it?</span><input value={area} onChange={(e) => setArea(e.target.value)} placeholder="Surulere, Lagos" maxLength={120} /></label>
          <button className="btn primary block" disabled={!name.trim()}>Continue</button>
        </form>
      )}

      {step === 2 && (
        <form className="start-card" onSubmit={(e) => { e.preventDefault(); if (Number(weekly) > 0) setStep(3); }}>
          <h1>How much can Emporos spend each week without asking you?</h1>
          <p className="muted">Anything above this, Emporos asks you first. You can change it any time.</p>
          <div className="choice">
            {LIMITS.map((value) => (
              <button type="button" key={value} className={`choice-item ${limit === value ? "on" : ""}`} onClick={() => setLimit(value)}>
                {formatNaira(value)}
              </button>
            ))}
            <button type="button" className={`choice-item ${limit === "custom" ? "on" : ""}`} onClick={() => setLimit("custom")}>Other</button>
          </div>
          {limit === "custom" && (
            <label className="field"><span>Weekly limit (₦)</span><input autoFocus inputMode="numeric" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, ""))} placeholder="250000" /></label>
          )}
          <div className="row">
            <button type="button" className="btn" onClick={() => setStep(1)}>Back</button>
            <button className="btn primary" style={{ flex: 1 }} disabled={!(Number(weekly) > 0)}>Continue</button>
          </div>
        </form>
      )}

      {step === 3 && (
        <div className="start-card">
          <h1>{supplierSignup ? (user ? "Create supplier profile" : "Create supplier account") : user ? "Save your shop" : "Secure your account"}</h1>
          <p className="muted">
            {supplierSignup
              ? user
                ? "We'll add this supplier profile to your account."
                : "Create your account with your phone's fingerprint or Face ID, then start listing products."
              : user
              ? "You're signed in. We'll save your shop and take you in."
              : "No password. You'll sign in with your phone's fingerprint or Face ID."}
          </p>
          <dl className="kv">
            <dt>{supplierSignup ? "Supplier" : "Shop"}</dt><dd>{name}{area ? `, ${area}` : ""}</dd>
            {!supplierSignup && <><dt>Weekly limit</dt><dd>{Number(weekly) > 0 ? formatNaira(weekly) : "—"}</dd></>}
          </dl>
          {!user && !passkeysSupported() && (
            <div className="notice warn">This browser can&apos;t use fingerprint sign-in. Open Emporos in Chrome or Safari on your phone, or <Link href="/login">sign in another way</Link>.</div>
          )}
          {error && <div className="notice error">{error}</div>}
          <div className="row">
            <button type="button" className="btn" onClick={() => setStep(supplierSignup ? 1 : 2)} disabled={busy}>Back</button>
            <button type="button" className="btn primary" style={{ flex: 1 }} disabled={busy || (!user && !passkeysSupported())} onClick={() => void finish()}>
              {busy ? "One moment…" : supplierSignup ? user ? "Create supplier profile" : "Create account with fingerprint or Face ID" : user ? "Save and continue" : "Continue with fingerprint or Face ID"}
            </button>
          </div>
        </div>
      )}
      </>
      )}

      <p className="small muted" style={{ textAlign: "center", marginTop: 18 }}>
        Already have an account? <Link href={supplierSignup ? "/login?next=/supplier" : "/login"}>Sign in</Link>
      </p>
    </main>
  );
}
