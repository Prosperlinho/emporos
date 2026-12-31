"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatUnits } from "viem";
import { useApp } from "@/components/AppContext.tsx";
import { useBalances } from "@/components/hooks.ts";
import { errorText, TxLink, STATUS_LABEL, ESCROW_LABEL } from "@/components/ui.tsx";
import { WithdrawPanel } from "@/components/WithdrawPanel.tsx";
import type { Order } from "@/lib/types.ts";

export default function AddMoneyPage() {
  const { business, store, setBusiness } = useApp();
  const address = business?.altanaWallet as `0x${string}` | undefined;
  const { data: balances, refetch } = useBalances(address);
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [recoveryVerified, setRecoveryVerified] = useState(false);
  const [pendingSaveAddress, setPendingSaveAddress] = useState<`0x${string}` | null>(null);
  const [tab, setTab] = useState<"receive"|"send"|null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  useEffect(()=>{ if(recoveryVerified) store.listOrders().then(setOrders,()=>setOrders([])); },[recoveryVerified,store]);

  useEffect(() => {
    if (!address) return;
    void import("qrcode").then((QR) => QR.toDataURL(address, { margin: 1, width: 220 })).then(setQr, () => setQr(""));
  }, [address]);

  useEffect(() => { setRecoveryVerified(false); setTab(null); }, [address]);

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
        setMessage({ text: "Your Emporos wallet is ready. Verify the passkey to open it." });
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
    setMessage({ text: "Verify the passkey saved for this wallet…" });
    try {
      const { verifyAltanaRecovery } = await import("@/lib/altana.ts");
      await verifyAltanaRecovery(address);
      setRecoveryVerified(true);
      setMessage({ text: "Passkey verified. Wallet open." });
    } catch (e) {
      setMessage({ text: errorText(e), error: true });
    } finally {
      setBusy(false);
    }
  }



  const naira = balances?.cngn != null ? Number(formatUnits(balances.cngn, balances.cngnDecimals ?? 6)) : null;
  const fees = balances ? Number(formatUnits(balances.celo, 18)) : null;

  return (
    <>
      <section className="page-head wallet-head">
        <h1>Wallet</h1>
        <p>Verify your passkey to open your wallet. Send, receive and see how money moved.</p>
      </section>

      {message && <div className={`notice ${message.error ? "error" : "ok"}`}>{message.text}</div>}

      {!address ? (
        <section className="panel wallet-panel">
          <h2>Create your Emporos wallet</h2>
          <p className="sub">It takes a few seconds and is protected by your fingerprint or Face ID. Your passkey confirms every transfer. No seed phrase to write down.</p>
          <button className="btn primary block" disabled={busy || !business || Boolean(pendingSaveAddress)} onClick={() => void createBalance()}>
            {busy ? "One moment..." : "Create my Emporos wallet"}
          </button>
          {pendingSaveAddress && (
            <button className="btn block" style={{ marginTop: 8 }} disabled={busy || !business} onClick={() => void (async () => {
              setBusy(true);
              try { await saveWalletAddress(pendingSaveAddress); setMessage({ text: "Wallet address saved. Verify the passkey to open it." }); }
              catch (e) { setMessage({ text: `Save failed. Do NOT create another wallet. (${errorText(e)})`, error: true }); }
              finally { setBusy(false); }
            })()}>
              Save this wallet address
            </button>
          )}
        </section>
      ) : !recoveryVerified ? (
        <section className="panel wallet-panel">
          <h2>Verify passkey to open Wallet</h2>
          <p className="sub">Use your fingerprint or Face ID. Your balance, address and transactions stay hidden until verified.</p>
          <button className="btn primary block" disabled={busy} onClick={() => void verifyRecovery()}>
            {busy ? "Checking passkey…" : "Verify my passkey"}
          </button>
        </section>
      ) : (
        <>
          <section className="panel accent wallet-panel">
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
          </div>
          {tab==="receive" && (<>
          <section className="panel wallet-panel">
            <h2>Receive</h2>
            <p className="sub">Send cNGN on the Celo network to this address. Scan it or copy it.</p>
            <div className="add-money">
              {qr ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qr} alt="QR code of your Emporos wallet address" width={220} height={220} />
              ) : null}
              <div className="mono add-address">{address}</div>
              <button className="btn primary block" onClick={() => void copy()}>{copied ? "Copied ✓" : "Copy address"}</button>
            </div>
          </section>

          <section className="panel wallet-panel">
            <h2>Where to get cNGN</h2>
            <ul className="reasons">
              <li>Buy cNGN with naira from an exchange or app that supports cNGN on Celo, then send it to the wallet address above.</li>
              <li>Make sure the network is <strong>Celo</strong>. Money sent on another network won&apos;t arrive.</li>
              <li>Keep a small amount of <strong>CELO</strong> available for network fees; the exact amount varies. USD₮ is only needed if you choose to swap it into cNGN.</li>
            </ul>
            <p className="small muted" style={{ marginTop: 10 }}>Paying in by bank transfer is coming.</p>
          </section>

          </>)}
          {tab==="send" && <WithdrawPanel wallet={address} title="Send" />}
            <section className="panel wallet-panel"><h2>Transactions</h2>
            <p className="sub">Tap a transaction link to track it on CeloScan.</p>
            {orders.length===0 ? <p className="sub">No payments yet. Supplier payments and escrow activity will show here.</p> : orders.map(o=>{
              const txs=[["Payment",o.paymentTxHash],["Escrow release",o.escrow?.releaseTxHash],["Swap approval",o.fx?.approveTxHash],["Swap",o.fx?.swapTxHash]].filter(([,h])=>h) as [string,string][];
              return (
              <div key={o.id} className="wallet-tx">
                <div className="row between wallet-tx-top">
                  <div><strong>{o.request.item}</strong><div className="small muted">{STATUS_LABEL[o.status]} · {new Date(o.paidAt||o.createdAt).toLocaleString("en-NG")}{o.escrow?` · ${ESCROW_LABEL[o.escrow.status]}`:""}</div></div>
                  <strong>₦{Number(o.amount).toLocaleString("en-NG")}</strong>
                </div>
                {txs.length ? txs.map(([label,hash])=>(<div key={label} className="small wallet-tx-link">{label}: <TxLink hash={hash} label="Track on CeloScan" /></div>)) : <div className="small muted wallet-tx-link">Not onchain yet. No transaction to track until payment is sent.</div>}
              </div>)})}
            </section>
        </>
      )}
    </>
  );
}
