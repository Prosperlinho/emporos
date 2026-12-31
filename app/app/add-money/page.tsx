"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatUnits } from "viem";
import { useApp } from "@/components/AppContext.tsx";
import { useBalances, useCeloPublicClient } from "@/components/hooks.ts";
import { errorText } from "@/components/ui.tsx";
import { WithdrawPanel } from "@/components/WithdrawPanel.tsx";
import type { Order } from "@/lib/types.ts";

export default function AddMoneyPage() {
  const { business, store, setBusiness } = useApp();
  const address = business?.altanaWallet as `0x${string}` | undefined;
  const { data: balances, refetch } = useBalances(address);
  const publicClient = useCeloPublicClient();
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [recoveryVerified, setRecoveryVerified] = useState(false);
  const [walletActivated, setWalletActivated] = useState(false);
  const [walletCheckLoaded, setWalletCheckLoaded] = useState(false);
  const [walletCheckError, setWalletCheckError] = useState("");
  const [pendingSaveAddress, setPendingSaveAddress] = useState<`0x${string}` | null>(null);
  const [tab, setTab] = useState<"receive"|"send"|"history">("receive");
  const [orders, setOrders] = useState<Order[]>([]);
  useEffect(()=>{ if(recoveryVerified) store.listOrders().then(setOrders,()=>setOrders([])); },[recoveryVerified,store]);

  useEffect(() => {
    if (!address) return;
    void import("qrcode").then((QR) => QR.toDataURL(address, { margin: 1, width: 220 })).then(setQr, () => setQr(""));
  }, [address]);

  useEffect(() => {
    setRecoveryVerified(false);
    setWalletCheckLoaded(false);
    setWalletActivated(false);
    setWalletCheckError("");
    if (!address || !publicClient) {
      if (address) setWalletCheckError("Can't check this wallet's on-chain activation right now. Reconnect or refresh before adding funds.");
      setWalletCheckLoaded(true);
      return;
    }
    let active = true;
    void publicClient.getCode({ address }).then((code) => {
      if (active) setWalletActivated(Boolean(code && code !== "0x"));
    }).catch(() => {
      if (active) setWalletCheckError("Couldn't verify this wallet's on-chain activation. Refresh before adding funds.");
    }).finally(() => {
      if (active) setWalletCheckLoaded(true);
    });
    return () => { active = false; };
  }, [address, publicClient]);

  async function saveWalletAddress(altanaWallet: `0x${string}`) {
    if (!business) throw new Error("Save your business profile first.");
    setBusiness(await store.saveBusiness({ ...business, altanaWallet }));
    setPendingSaveAddress(null);
  }

  async function createBalance() {
    if (!business) return;
    if (pendingSaveAddress) {
      setMessage({ text: "A wallet was already created. Do not create another wallet. Use 'Save this wallet address' below.", error: true });
      return;
    }
    setBusy(true);
    setMessage({ text: "Follow your phone's fingerprint or Face ID prompt…" });
    try {
      const { setUpAltanaWallet } = await import("@/lib/altana.ts");
      const altanaWallet = await setUpAltanaWallet();
      try {
        await saveWalletAddress(altanaWallet);
        setMessage({ text: "Your Emporos balance is ready. Verify the passkey before funding." });
      } catch (saveError) {
        // Critical: wallet exists on Altana and credential is saved locally, but DB save failed.
        setPendingSaveAddress(altanaWallet);
        setMessage({
          text: `Wallet ${altanaWallet} was created, but saving it to your account failed. DO NOT create another wallet. Tap "Save this wallet address" to retry. (${errorText(saveError)})`,
          error: true,
        });
      }
    } catch (e) {
      setMessage({ text: errorText(e), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!address) return;
    await navigator.clipboard.writeText(address).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function verifyRecovery() {
    if (!address) return;
    setBusy(true);
    setMessage({ text: "Verify the passkey saved for this balance…" });
    try {
      const { verifyAltanaRecovery } = await import("@/lib/altana.ts");
      await verifyAltanaRecovery(address);
      setRecoveryVerified(true);
      setMessage({ text: "Passkey verified. Start with only a small test transfer." });
    } catch (e) {
      setMessage({ text: errorText(e), error: true });
    } finally {
      setBusy(false);
    }
  }

  function confirmTestWithdrawal() {
    setWalletActivated(true);
    setMessage({ text: "Test withdrawal confirmed. You can now use this balance normally." });
  }

  async function refreshWalletActivation() {
    if (!address || !publicClient) return;
    setWalletCheckLoaded(false);
    setWalletCheckError("");
    try {
      const code = await publicClient.getCode({ address });
      setWalletActivated(Boolean(code && code !== "0x"));
    } catch {
      setWalletCheckError("Couldn't verify this wallet's on-chain activation. Refresh and try again.");
    } finally {
      setWalletCheckLoaded(true);
    }
  }

  const naira = balances?.cngn != null ? Number(formatUnits(balances.cngn, balances.cngnDecimals ?? 6)) : null;
  const fees = balances ? Number(formatUnits(balances.celo, 18)) : null;

  return (
    <>
      <section className="page-head">
        <h1>Wallet</h1>
        <p>Verify your passkey to open your wallet. Send, receive and see how money moved.</p>
      </section>

      {message && <div className={`notice ${message.error ? "error" : "ok"}`}>{message.text}</div>}

      {!address ? (
        <section className="panel">
          <h2>Create your Emporos balance</h2>
          <p className="sub">It takes a few seconds and is protected by your fingerprint or Face ID. Your passkey confirms every transfer. No seed phrase to write down.</p>
          <button className="btn primary block" disabled={busy || !business || Boolean(pendingSaveAddress)} onClick={() => void createBalance()}>
            {busy ? "One moment..." : "Create my Emporos balance"}
          </button>
          {pendingSaveAddress && (
            <button className="btn block" style={{ marginTop: 8 }} disabled={busy || !business} onClick={() => void (async () => {
              setBusy(true);
              try { await saveWalletAddress(pendingSaveAddress); setMessage({ text: "Wallet address saved. Verify the passkey before funding." }); }
              catch (e) { setMessage({ text: `Save failed. Do NOT create another wallet. (${errorText(e)})`, error: true }); }
              finally { setBusy(false); }
            })()}>
              Save this wallet address
            </button>
          )}
        </section>
      ) : !walletCheckLoaded ? (
        <section className="panel"><p className="sub">Checking your wallet recovery status…</p></section>
      ) : !recoveryVerified ? (
        <>
          <section className="panel">
            <h2>Check recovery before funding</h2>
            <p className="sub">First verify that this device can use the passkey saved for this exact balance. We won&apos;t show the deposit address until that check passes.</p>
            {walletCheckError && <div className="notice warn">{walletCheckError}</div>}
            <button className="btn primary block" disabled={busy || Boolean(walletCheckError)} onClick={() => void verifyRecovery()}>
              {busy ? "Checking passkey…" : "Verify my passkey"}
            </button>
            {walletCheckError && <button className="btn block" onClick={() => void refreshWalletActivation()}>Check wallet status again</button>}
          </section>
          {balances && ((balances.cngn ?? 0n) > 0n || balances.usdt > 0n) && (
            <WithdrawPanel wallet={address} />
          )}
        </>
      ) : walletCheckError ? (
        <>
          <section className="panel">
            <h2>Wallet status not confirmed</h2>
            <div className="notice warn">{walletCheckError}</div>
            <button className="btn block" onClick={() => void refreshWalletActivation()}>Check wallet status again</button>
          </section>
          {balances && ((balances.cngn ?? 0n) > 0n || balances.usdt > 0n) && (
            <WithdrawPanel wallet={address} />
          )}
        </>
      ) : !walletActivated ? (
        <>
          <section className="panel">
            <h2>Make a small first deposit</h2>
            <div className="notice warn">
              Send only a small test amount first (up to ₦500 of cNGN). The Emporos CELO pool may cover the quoted first-transaction fee when configured; otherwise keep a small amount of CELO available. Keep the rest elsewhere. A passkey check cannot prove on-chain signing before the first funded transaction.
            </div>
            <p className="small muted">After it arrives, send up to ₦500 to another Celo wallet you control. Wait for that withdrawal to confirm before adding more.</p>
            <section className="panel" style={{ marginTop: 12 }}>
              <h2>Test deposit address</h2>
              <p className="sub">Use Celo network only. Do not send your full balance here yet.</p>
              <div className="add-money">
                {qr ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={qr} alt="QR code of your Emporos test deposit address" width={220} height={220} />
                ) : null}
                <div className="mono add-address">{address}</div>
                <button className="btn block" onClick={() => void copy()}>{copied ? "Copied ✓" : "Copy test address"}</button>
              </div>
            </section>
          </section>
          <WithdrawPanel
            wallet={address}
            title="Test your withdrawal"
            intro="Once the small test deposit arrives, send up to ₦500 of cNGN to another Celo wallet you control. A confirmed transfer verifies the first on-chain passkey action."
            testOnly
            sponsorActivationFee
            onSuccessfulSend={confirmTestWithdrawal}
          />
        </>
      ) : (
        <>
          <section className="panel accent">
            <div className="row between">
              <div>
                <div className="small muted">Balance</div>
                <div className="big">{naira === null ? "…" : `₦${naira.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`}</div>
              </div>
              <button className="btn small" onClick={() => void refetch()}>Refresh</button>
            </div>
            <div className="small muted" style={{ marginTop: 6 }}>
              Network fee balance: {fees === null ? "…" : `${fees.toFixed(5)} CELO`}
            </div>
          </section>

          <div className="wallet-actions" role="group" aria-label="Wallet actions">
            <button aria-pressed={tab==="send"} onClick={()=>setTab("send")}>Send</button>
            <button aria-pressed={tab==="receive"} onClick={()=>setTab("receive")}>Receive</button>
            <button aria-pressed={tab==="history"} onClick={()=>setTab("history")}>History</button>
          </div>
          {tab==="history" && (
            <section className="panel"><h2>History</h2>
            {orders.length===0 ? <p className="sub">No payments yet. Supplier payments and escrow activity will show here.</p> : orders.map(o=>(
              <div key={o.id} className="row between" style={{padding:"10px 0",borderBottom:"1px solid var(--line)"}}>
                <div><strong>{o.request.item}</strong><div className="small muted">{o.status} · {new Date(o.paidAt||o.createdAt).toLocaleString("en-NG")}{o.escrow?` · escrow ${o.escrow.status}`:""}</div></div>
                <strong>₦{Number(o.amount).toLocaleString("en-NG")}</strong>
              </div>))}
            </section>
          )}
          {tab==="receive" && (<>
          <section className="panel">
            <h2>Receive</h2>
            <p className="sub">Send cNGN on the Celo network to this address. Scan it or copy it.</p>
            <div className="add-money">
              {qr ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qr} alt="QR code of your Emporos account address" width={220} height={220} />
              ) : null}
              <div className="mono add-address">{address}</div>
              <button className="btn primary block" onClick={() => void copy()}>{copied ? "Copied ✓" : "Copy account number"}</button>
            </div>
          </section>

          <div className="notice ok">This wallet has completed its first on-chain action. The passkey was also checked on this device.</div>

          <section className="panel">
            <h2>Where to get cNGN</h2>
            <ul className="reasons">
              <li>Buy cNGN with naira from an exchange or app that supports cNGN on Celo, then send it to the account number above.</li>
              <li>Make sure the network is <strong>Celo</strong>. Money sent on another network won&apos;t arrive.</li>
              <li>Keep a small amount of <strong>CELO</strong> available for network fees; the exact amount varies. USD₮ is only needed if you choose to swap it into cNGN.</li>
            </ul>
            <p className="small muted" style={{ marginTop: 10 }}>Paying in by bank transfer is coming.</p>
          </section>

          </>)}
          {tab==="send" && <WithdrawPanel wallet={address} title="Send" />}
        </>
      )}
    </>
  );
}
