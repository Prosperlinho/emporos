"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { Hex } from "viem";
import { sendTagged } from "@/lib/chain/tx.ts";
import type { IncomingPayment } from "@/lib/data/store.ts";
import { encodeEscrow, readDeal, type DealStatus } from "@/lib/escrow/index.ts";
import { formatNaira } from "@/lib/money.ts";
import { useApp } from "./AppContext.tsx";
import { useCeloPublicClient, useOwnerSigner } from "./hooks.ts";
import { errorText, TxLink } from "./ui.tsx";

type Row = IncomingPayment & { chain?: DealStatus };

const dateLabel = (iso: string) => new Date(iso).toLocaleDateString("en-NG", { weekday: "short", day: "numeric", month: "short" });

/** Supplier side of pay-on-delivery: what's locked for you, and claim or refund. */
export function IncomingPayments({ wallet }: { wallet: string }) {
  const { store, mode } = useApp();
  const publicClient = useCeloPublicClient();
  const ownerSigner = useOwnerSigner();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; error?: boolean; hash?: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const list = (await store.listIncomingPayments()).filter((p) => !wallet || p.supplierWallet.toLowerCase() === wallet.toLowerCase());
      const withChain = await Promise.all(
        list.map(async (p): Promise<Row> => {
          if (mode === "demo" || !publicClient) return { ...p, chain: p.escrow.status === "locked" ? "locked" : p.escrow.status };
          const deal = await readDeal(publicClient, p.escrow.orderKey as Hex, p.escrow.contract as `0x${string}`).catch(() => null);
          return { ...p, ...(deal ? { chain: deal.status } : {}) };
        }),
      );
      setRows(withChain);
    } catch (e) {
      setMsg({ text: errorText(e), error: true });
      setRows([]);
    }
  }, [mode, publicClient, store, wallet]);

  useEffect(() => { void load(); }, [load]);

  async function act(row: Row, action: "claim" | "cancelBySupplier") {
    setBusy(row.orderId);
    setMsg(null);
    try {
      if (mode === "demo") {
        setMsg({ text: action === "claim" ? "Sample: payment claimed." : "Sample: order cancelled and refunded." });
        setRows((r) => r?.map((x) => (x.orderId === row.orderId ? { ...x, chain: action === "claim" ? "released" : "refunded" } : x)) ?? null);
        return;
      }
      const key = row.escrow.orderKey as Hex;
      let hash: string;
      if (ownerSigner && ownerSigner.account.address.toLowerCase() === row.supplierWallet.toLowerCase() && publicClient) {
        hash = await sendTagged(ownerSigner, publicClient, { to: row.escrow.contract as `0x${string}`, data: encodeEscrow[action](key) });
      } else {
        // Payout account created in the portal: confirm with fingerprint / Face ID.
        const { escrowActionWithAltana } = await import("@/lib/altana.ts");
        hash = await escrowActionWithAltana(row.supplierWallet, action, key);
      }
      setMsg({ text: action === "claim" ? `${formatNaira(row.amount)} is on its way to your payout account.` : "Order cancelled. The shop has been refunded.", hash });
      await load();
    } catch (e) {
      setMsg({ text: errorText(e), error: true });
    } finally {
      setBusy(null);
    }
  }

  const open = rows?.filter((r) => r.chain === "locked" || r.chain === "disputed") ?? [];
  const done = rows?.filter((r) => r.chain === "released" || r.chain === "refunded") ?? [];
  const lockedTotal = open.filter((r) => r.chain === "locked").reduce((sum, r) => sum + Number(r.amount), 0);

  return (
    <section className="panel">
      <div className="row between">
        <h2>Incoming payments</h2>
        {lockedTotal > 0 && <span className="badge green">{formatNaira(String(lockedTotal))} waiting</span>}
      </div>
      <p className="sub">Shops pay into a locked account when they order. Deliver, and the money is released to you.</p>
      {msg && (
        <div className={`notice ${msg.error ? "error" : "ok"}`} style={{ marginBottom: 10 }}>
          {msg.text} {msg.hash && <TxLink hash={msg.hash} label="View" />}
        </div>
      )}
      {rows === null ? (
        <p className="muted small">Loading…</p>
      ) : open.length === 0 && done.length === 0 ? (
        <p className="muted small">No orders yet. They&apos;ll appear here as soon as a shop pays.</p>
      ) : (
        <ul className="list">
          {[...open, ...done].map((row) => {
            const releaseAt = new Date(row.escrow.releaseAt).getTime();
            const claimable = row.chain === "locked" && Date.now() >= releaseAt;
            return (
              <li key={row.orderId} className="item">
                <div className="row between">
                  <span className="item-title">{row.quantity} × {row.item}</span>
                  <strong>{formatNaira(row.amount)}</strong>
                </div>
                <div className="small muted">
                  {row.shopName}{row.shopArea ? `, ${row.shopArea}` : ""} · deliver to {row.deliveryArea} in {row.deliveryDays} day(s)
                </div>
                {row.status === "paid" && row.chain !== "refunded" && (
                  <Link className="btn small" href={`/supplier/orders/${row.orderId}/chat`} style={{ marginTop: 8 }}>
                    Message buyer
                  </Link>
                )}
                <div className="small" style={{ marginTop: 4 }}>
                  {row.chain === "locked" && (claimable ? "Ready to claim." : `🔒 Locked. Paid to you when the shop confirms delivery, or on ${dateLabel(row.escrow.releaseAt)}.`)}
                  {row.chain === "disputed" && <span style={{ color: "var(--danger)" }}>The shop reported a problem. Contact them, or refund below.</span>}
                  {row.chain === "released" && <span style={{ color: "var(--green)" }}>Paid to you ✓</span>}
                  {row.chain === "refunded" && <span className="muted">Refunded to the shop</span>}
                </div>
                {(row.chain === "locked" || row.chain === "disputed") && (
                  <div className="row" style={{ marginTop: 10 }}>
                    {claimable && (
                      <button className="btn small primary" disabled={busy === row.orderId} onClick={() => void act(row, "claim")}>Claim {formatNaira(row.amount)}</button>
                    )}
                    <button
                      className="btn small danger"
                      disabled={busy === row.orderId}
                      onClick={() => { if (window.confirm("Cancel this order and refund the shop?")) void act(row, "cancelBySupplier"); }}
                    >
                      Can&apos;t deliver: refund
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
