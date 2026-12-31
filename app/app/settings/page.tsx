"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { useApp } from "@/components/AppContext.tsx";
import { Balances } from "@/components/Balances.tsx";
import { useCeloPublicClient, useOwnerSigner } from "@/components/hooks.ts";
import { errorText, TxLink } from "@/components/ui.tsx";
import { addressUrl, IDENTITY_REGISTRY, shortAddress } from "@/lib/chain/config.ts";
import { registerAgent } from "@/lib/erc8004.ts";
import { formatNaira, isNaira, toKobo } from "@/lib/money.ts";
import { DEFAULT_RULES } from "@/lib/rules.ts";
import type { Business, SpendingRules, Supplier } from "@/lib/types.ts";

type Msg = { text: string; error?: boolean } | null;
type SponsorPool =
  | { configured: false; maxPerBusinessCelo?: string; reason?: string; keyPresent?: boolean; keyFormatValid?: boolean; attributionConfigured?: boolean }
  | { configured: true; address: string; balanceCelo: string; maxPerBusinessCelo: string; attributionConfigured?: boolean };

export default function SettingsPage() {
  const { store, business, setBusiness, user, signOut } = useApp();
  const { address: ownerAddress } = useAccount();
  const ownerSigner = useOwnerSigner();
  const publicClient = useCeloPublicClient();

  const [profile, setProfile] = useState({ name: "", location: "" });
  const [rules, setRules] = useState<SpendingRules>(DEFAULT_RULES);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [manualAgentId, setManualAgentId] = useState("");
  const [listOnRegister, setListOnRegister] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Record<string, Msg>>({});
  const [sponsorPool, setSponsorPool] = useState<SponsorPool | null>(null);
  const [sponsorPoolLoading, setSponsorPoolLoading] = useState(false);
  const [sponsorPoolError, setSponsorPoolError] = useState("");

  useEffect(() => {
    if (business) {
      setProfile({ name: business.name, location: business.location });
      setRules(business.rules);
    }
  }, [business]);
  useEffect(() => { store.listSuppliers().then(setSuppliers, () => setSuppliers([])); }, [store]);
  useEffect(() => {
    if (!user?.isAdmin) return;
    let active = true;
    setSponsorPoolLoading(true);
    void fetch("/api/agent-id-sponsor", { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as SponsorPool & { error?: string };
        if (!response.ok) throw new Error(result.error || "Could not load the CELO fee pool.");
        if (active) {
          setSponsorPool(result);
          setSponsorPoolError("");
        }
      })
      .catch((error: unknown) => {
        if (active) setSponsorPoolError(errorText(error));
      })
      .finally(() => {
        if (active) setSponsorPoolLoading(false);
      });
    return () => { active = false; };
  }, [user?.isAdmin]);

  const say = (key: string, text: string, error = false) => setMsg((m) => ({ ...m, [key]: { text, error } }));

  async function save(next: Omit<Business, "id"> & { id?: string }, key: string, text: string) {
    setBusy(true);
    try {
      setBusiness(await store.saveBusiness(next));
      say(key, text);
    } catch (e) {
      say(key, errorText(e), true);
    } finally {
      setBusy(false);
    }
  }

  function base(): Omit<Business, "id"> & { id?: string } {
    return business ?? { name: profile.name, location: profile.location, defaultCurrency: "cNGN", rules };
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!profile.name.trim()) return say("profile", "Business name is required.", true);
    await save(
      { ...base(), name: profile.name.trim(), location: profile.location.trim(), ...(ownerAddress ? { ownerWallet: ownerAddress } : {}) },
      "profile",
      "Business profile saved.",
    );
  }

  async function saveRules(e: React.FormEvent) {
    e.preventDefault();
    if (!isNaira(rules.maxPerOrder) || !isNaira(rules.periodCap)) return say("rules", "Limits must be naira amounts, e.g. 500000.", true);
    if (toKobo(rules.maxPerOrder) > toKobo(rules.periodCap)) return say("rules", `The per-order limit can't be above the ${rules.period} cap.`, true);
    if (!business) return say("rules", "Save your business profile first.", true);
    await save({ ...business, rules, rulesSavedAt: new Date().toISOString() }, "rules", "Spending rules saved.");
  }

  async function register() {
    if (!business) return;
    setBusy(true);
    try {
      if (business.altanaWallet && !ownerSigner) {
        say("identity", "Confirm with your fingerprint or Face ID…");
        const { registerAltanaAgentId } = await import("@/lib/altana.ts");
        const registered = await registerAltanaAgentId(business.altanaWallet, {
          name: `${business.name} (Emporos)`,
          description: `Restocking agent for ${business.name}${business.location ? `, ${business.location}` : ""}. Owner approves supplier payments in cNGN within limits they set.`,
          endpoint: `${window.location.origin}/agents`,
        });
        if (!registered) throw new Error("Your Emporos balance already has an agent ID. Enter it below to link it.");
        setBusiness(await store.saveBusiness({
          ...business,
          agentId: registered.agentId,
          agentRegistry: registered.registry as `0x${string}`,
          ...(registered.transactionHash ? { agentRegistrationTx: registered.transactionHash } : {}),
          listed: listOnRegister,
        }));
        say("identity", `Your agent ID is #${registered.agentId}.`);
        return;
      }
      if (!ownerSigner || !publicClient) throw new Error("Connect your wallet to register.");
      const wallet = business.agent && !business.agent.revokedAt ? business.agent.address : ownerSigner.account.address;
      const uri = `${window.location.origin}/api/agent-registration?${new URLSearchParams({ wallet, name: `Emporos agent for ${business.name}` })}`;
      if (!uri.startsWith("https://")) throw new Error("Register from your deployed HTTPS site; the registry must be able to fetch the agent document.");
      const { agentId, hash } = await registerAgent(ownerSigner, publicClient, uri);
      setBusiness(await store.saveBusiness({ ...business, agentId, agentRegistrationTx: hash, listed: listOnRegister }));
      say("identity", `Registered as agent #${agentId}.`);
    } catch (e) {
      say("identity", errorText(e), true);
    } finally {
      setBusy(false);
    }
  }

  const Note = ({ k }: { k: string }) => (msg[k] ? <div className={`notice ${msg[k]!.error ? "error" : "ok"}`} style={{ marginTop: 10 }}>{msg[k]!.text}</div> : null);

  return (
    <>
            <section className="page-head">
        <h1>Account</h1>
        <p>Manage your shop profile, spending rules and agent identity. Every payment needs your approval.</p>
      </section>

      <div className="account-list">

      <details className="account-item" id="profile"><summary>Your shop</summary><section className="panel">
        <form className="stack" onSubmit={(e) => void saveProfile(e)} style={{ marginTop: 10 }}>
          <label className="field"><span>Business name</span><input value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} required /></label>
          <label className="field"><span>Location</span><input value={profile.location} onChange={(e) => setProfile({ ...profile, location: e.target.value })} placeholder="Lagos" /></label>
          <label className="field"><span>Default currency</span><input value="cNGN (Nigerian naira stablecoin)" disabled /></label>
          {ownerAddress && <p className="small muted">Owner wallet: <span className="mono">{shortAddress(ownerAddress)}</span></p>}
          <button className="btn primary block" disabled={busy}>Save profile</button>
        </form>
        <Note k="profile" />
        {ownerAddress && (
          <div style={{ marginTop: 14 }}>
            <h3 className="small muted" style={{ marginBottom: 6 }}>Your wallet on Celo</h3>
            <Balances address={ownerAddress} />
          </div>
        )}
      </section></details>

      <details className="account-item" id="rules"><summary>Spending limit</summary><section className="panel">
        <p className="sub">These limits are checked before you approve a payment. Emporos never pays on its own.</p>
        <form className="stack" onSubmit={(e) => void saveRules(e)}>
          <div className="grid-2">
            <label className="field"><span>Max per order (₦)</span><input inputMode="numeric" value={rules.maxPerOrder} onChange={(e) => setRules({ ...rules, maxPerOrder: e.target.value.replace(/[\u20A6,\s]/g, "") })} /></label>
            <label className="field">
              <span>Cap per</span>
              <select value={rules.period} onChange={(e) => setRules({ ...rules, period: e.target.value as SpendingRules["period"] })}>
                <option value="daily">Day</option>
                <option value="weekly">Week</option>
              </select>
            </label>
          </div>
          <label className="field"><span>{rules.period === "daily" ? "Daily" : "Weekly"} cap (₦)</span><input inputMode="numeric" value={rules.periodCap} onChange={(e) => setRules({ ...rules, periodCap: e.target.value.replace(/[\u20A6,\s]/g, "") })} /></label>
          <label className="check">
            <input type="checkbox" checked={rules.requireApprovedSupplier} onChange={(e) => setRules({ ...rules, requireApprovedSupplier: e.target.checked })} />
            Only allow trusted suppliers ({rules.approvedSupplierIds.length} trusted)
          </label>
          <button className="btn primary block" disabled={busy || !business}>Save rules</button>
        </form>
        <Note k="rules" />
      </section></details>


      <details className="account-item" id="identity"><summary>Agent ID</summary><section className="panel">
        {business?.agentId ? (
          <>
            <dl className="kv" style={{ marginTop: 10 }}>
              <dt>Agent ID</dt><dd><strong>#{business.agentId}</strong></dd>
              <dt>Registry</dt><dd className="mono"><a href={addressUrl(IDENTITY_REGISTRY)} target="_blank" rel="noreferrer">{shortAddress(IDENTITY_REGISTRY)} ↗</a></dd>
              {business.agentRegistrationTx && <><dt>Registration</dt><dd><TxLink hash={business.agentRegistrationTx} /></dd></>}
            </dl>
            <label className="check" style={{ marginTop: 10 }}>
              <input
                type="checkbox"
                checked={Boolean(business.listed)}
                disabled={busy}
                onChange={(e) => void save({ ...business, listed: e.target.checked }, "identity", e.target.checked ? "Listed in the agent directory." : "Removed from the agent directory.")}
              />
              Show my shop in the <a href="/agents" target="_blank" rel="noreferrer">public agent directory</a>
            </label>
          </>
        ) : (
          <>
            <p className="sub">A public ID for your shop&apos;s agent, so suppliers can check it&apos;s really you. Registered on Celo (ERC-8004).</p>
            <label className="check">
              <input type="checkbox" checked={listOnRegister} onChange={(e) => setListOnRegister(e.target.checked)} />
              Also show my shop name and city in the public agent directory
            </label>
            <button className="btn primary block" disabled={busy || !business} onClick={() => void register()}>Get my agent ID</button>
            <div className="row" style={{ marginTop: 10 }}>
              <input placeholder="Already registered? Agent ID" inputMode="numeric" value={manualAgentId} onChange={(e) => setManualAgentId(e.target.value.replace(/\D/g, ""))} style={{ flex: 1 }} />
              <button className="btn" disabled={!manualAgentId || !business} onClick={() => void save({ ...business!, agentId: manualAgentId, listed: listOnRegister }, "identity", `Saved agent #${manualAgentId}.`)}>Save</button>
            </div>
          </>
        )}
        <Note k="identity" />
      </section></details>

      {user?.isAdmin && (
        <details className="account-item"><summary>Escrow admin</summary><section className="panel" id="agent-id-fee-pool">
          <p className="sub">Emporos can use this pool to cover only the live-quoted CELO fee shortfall when a business registers its Agent ID. The lifetime subsidy cap is per business.</p>
          {sponsorPoolLoading? <p className="small muted">Loading…</p> : sponsorPoolError ? (
            <div className="notice error">{sponsorPoolError}</div>
          ) : sponsorPool?.configured ? (
            <dl className="kv" style={{ marginTop: 10 }}>
              <dt>Pool address</dt>
              <dd className="mono"><a href={addressUrl(sponsorPool.address)} target="_blank" rel="noreferrer">{sponsorPool.address} ↗</a></dd>
              <dt>Available</dt><dd>{sponsorPool.balanceCelo} CELO</dd>
              <dt>Per-business cap</dt><dd>{sponsorPool.maxPerBusinessCelo} CELO</dd>
              <dt>Attribution</dt><dd>{sponsorPool.attributionConfigured ? "Configured" : "Missing (NEXT_PUBLIC_ATTRIBUTION_CODE)"}</dd>
            </dl>
          ) : (
            <>
              <div className="notice warn" style={{ marginTop: 10 }}>
                <strong>Pool not configured.</strong> {sponsorPool?.reason ?? "Add AGENT_ID_SPONSOR_PRIVATE_KEY in Vercel, then redeploy."}
              </div>
              <dl className="kv" style={{ marginTop: 10 }}>
                <dt>Key present</dt><dd>{sponsorPool?.keyPresent ? "Yes" : "No"}</dd>
                <dt>Key format valid</dt><dd>{sponsorPool?.keyFormatValid ? "Yes" : "No"}</dd>
                <dt>Attribution configured</dt><dd>{sponsorPool?.attributionConfigured ? "Yes" : "No (set NEXT_PUBLIC_ATTRIBUTION_CODE)"}</dd>
                <dt>Per-business cap</dt><dd>{sponsorPool?.maxPerBusinessCelo ?? "1"} CELO</dd>
              </dl>
              <p className="small muted" style={{ marginTop: 10 }}>Set env vars in Vercel <strong>Production</strong> (and Preview if needed), then redeploy. Never paste the private key into Emporos or share it in chat.</p>
            </>
          )}
          {sponsorPool?.configured && <p className="small muted" style={{ marginTop: 10 }}>Send CELO on Celo mainnet to the pool address above. Use a dedicated wallet and fund it only with the amount you are prepared to subsidize.</p>}
        </section></details>
      )}

      {user && (
        <details className="account-item"><summary>Sign out</summary><section className="panel">
          <p className="small muted">Signed in {user.email ? `as ${user.email}` : user.wallet ? `with wallet ${shortAddress(user.wallet)}` : "with fingerprint / Face ID"}</p>
          <button className="btn block" onClick={() => void signOut().then(() => (window.location.href = "/"))}>Sign out</button>
        </section></details>
      )}
      <div className="account-item"><Link className="account-link" href="/app/add-money"><span>Wallet</span><span>›</span></Link></div>
      <div className="account-item"><Link className="account-link" href="/docs"><span>Docs</span><span>›</span></Link></div>
      <div className="account-item"><Link className="account-link" href="/privacy"><span>Privacy Policy</span><span>›</span></Link></div>
      </div>
    </>
  );
}
