"use client";

import Link from "next/link";
import { useState } from "react";
import { groupSavings, groupShareQuote, type GroupSummary } from "@/lib/groups.ts";
import { formatNaira } from "@/lib/money.ts";
import { checkRules } from "@/lib/rules.ts";
import { setupComplete } from "@/lib/setup.ts";
import type { PurchaseRequest } from "@/lib/types.ts";
import { useApp } from "./AppContext.tsx";
import { errorText, StepList } from "./ui.tsx";
import { usePayOrder } from "./usePayOrder.ts";

const daysLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));
const clean = (item: string) => item.replace(/\s*\(.*\)$/, "");

/** One group order: progress, join/leave, share, and paying your share once it fills. */
export function GroupCard({
  group: initial,
  suggestedQuantity,
  deliveryArea,
  onChange,
  tone = "dark",
}: {
  group: GroupSummary;
  suggestedQuantity?: number;
  deliveryArea?: string;
  onChange?: (g: GroupSummary) => void;
  tone?: "dark" | "light";
}) {
  const { store, business, mode, user } = useApp();
  const { pay, steps, running } = usePayOrder();
  const [group, setGroup] = useState(initial);
  const [qty, setQty] = useState(String(group.mine?.quantity ?? suggestedQuantity ?? ""));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [copied, setCopied] = useState(false);

  const update = (g: GroupSummary) => {
    setGroup(g);
    onChange?.(g);
  };
  const pct = Math.min(100, Math.round((group.pledged / group.target) * 100));
  const remaining = Math.max(0, group.target - group.pledged);
  const myQty = Number(qty) || 0;
  const shareUrl = typeof window !== "undefined" ? `${window.location.origin}/g/${group.slug}` : `/g/${group.slug}`;
  const shareText = `Join our group order for ${clean(group.item)} on Emporos: ${formatNaira(group.bulkPrice)} per ${group.unit} instead of ${formatNaira(group.normalPrice)} when we buy ${group.target} together. `;
  const signedIn = mode === "demo" || Boolean(user && business);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setMsg(null);
    try {
      await task();
    } catch (e) {
      setMsg({ text: errorText(e), error: true });
    } finally {
      setBusy(false);
    }
  }

  const join = () =>
    run(async () => {
      if (myQty <= 0) throw new Error("How many do you want?");
      const area = deliveryArea || group.mine?.deliveryArea || business?.location || group.area;
      const g = await store.joinGroup(group.id, { quantity: myQty, deliveryArea: area });
      update(g);
      setMsg({ text: g.status === "filled" ? "The group is full! Pay your share below." : `You're in for ${myQty}. We'll tell you when the group fills.` });
    });

  const leave = () =>
    run(async () => {
      await store.leaveGroup(group.id);
      const g = await store.getGroup(group.id);
      if (g) update(g);
      setMsg({ text: "You've left the group." });
    });

  const payShare = () =>
    run(async () => {
      if (!business || !group.mine) return;
      if (mode === "live" && !setupComplete(business)) throw new Error("Finish setting up (top of the Buy page) to pay.");
      const request: PurchaseRequest = {
        item: group.item,
        quantity: group.mine.quantity,
        maxBudget: groupShareQuote(group, { item: group.item, quantity: group.mine.quantity, maxBudget: "0", deliveryArea: "", deadlineDays: 0 }).total,
        deliveryArea: group.mine.deliveryArea || group.area,
        deadlineDays: group.deliveryDays,
      };
      const chosen = groupShareQuote(group, request);
      const ruleCheck = checkRules({ quote: chosen, rules: business.rules, orders: await store.listOrders(), agent: business.agent });
      const order = await store.createOrder({
        status: ruleCheck.withinRules ? "quoted" : "awaiting_approval",
        request,
        chosen,
        alternatives: [],
        reasons: [
          `Group order with ${group.members} shops: ${group.pledged} ${group.unit}s together unlocks ${formatNaira(group.bulkPrice)} per ${group.unit}.`,
          `You save ${formatNaira(groupSavings(group, request.quantity))} vs buying alone at ${formatNaira(group.normalPrice)}.`,
        ],
        ruleCheck,
        amount: chosen.total,
        groupId: group.id,
      });
      await pay(order, ruleCheck.withinRules ? "agent" : "owner");
      await store.markGroupCharged(group.id, order.id);
      const g = await store.getGroup(group.id);
      if (g) update(g);
      setMsg({ text: `Paid. ${formatNaira(chosen.total)} is locked until your goods arrive.` });
    });

  async function copy() {
    await navigator.clipboard.writeText(shareUrl).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className={`group-card ${tone}`}>
      <div className="row between">
        <div>
          <div className="item-title">{clean(group.item)} · together</div>
          <div className="small muted">{group.supplierName} · deliver to {group.area}</div>
        </div>
        <span className={`badge ${group.status === "open" ? "" : group.status === "filled" ? "green" : "red"}`}>
          {group.status === "open" ? `Closes in ${daysLeft(group.closesAt)} day${daysLeft(group.closesAt) === 1 ? "" : "s"}` : group.status === "filled" ? "Full ✓" : "Closed"}
        </span>
      </div>

      <div className="group-price">
        <strong>{formatNaira(group.bulkPrice)}</strong>
        <span className="small muted"> per {group.unit} together · <s>{formatNaira(group.normalPrice)}</s> alone</span>
      </div>

      <div className="group-meter" role="progressbar" aria-valuemin={0} aria-valuemax={group.target} aria-valuenow={group.pledged} aria-label={`${group.pledged} of ${group.target} ${group.unit}s pledged`}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="row between small muted">
        <span>{group.members} shop{group.members === 1 ? "" : "s"} · {group.pledged} of {group.target} pledged</span>
        {group.status === "open" && <span>{remaining} to go</span>}
      </div>

      {msg && <div className={`notice ${msg.error ? "error" : "ok"}`} style={{ marginTop: 8 }}>{msg.text}</div>}

      {group.status === "open" && signedIn && (
        <div className="row group-join">
          <label className="field" style={{ flex: 1 }}>
            <span>{group.mine ? "Your pledge" : `How many ${group.unit}s?`}</span>
            <input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ""))} placeholder="40" />
          </label>
          <button className="btn primary" type="button" disabled={busy || myQty <= 0} onClick={() => void join()} style={{ alignSelf: "end" }}>
            {group.mine ? "Update" : "Join"}
          </button>
        </div>
      )}
      {group.status === "open" && myQty > 0 && (
        <p className="small" style={{ margin: "6px 0 0" }}>
          You save {formatNaira(groupSavings(group, myQty))} on {myQty}. Nothing is paid until the group fills.
        </p>
      )}
      {group.status === "open" && !signedIn && (
        <div className="row" style={{ marginTop: 10 }}>
          <Link className="btn primary" href={`/start?next=/g/${group.slug}`}>Join with Emporos</Link>
          <Link className="btn" href={`/login?next=/g/${group.slug}`}>Sign in</Link>
        </div>
      )}

      {group.status === "filled" && group.mine?.status === "pledged" && (
        <button className="btn primary block" type="button" disabled={busy || running} onClick={() => void payShare()} style={{ marginTop: 10 }}>
          {busy || running ? "Paying…" : `Pay my share: ${formatNaira(groupShareQuote(group, { item: group.item, quantity: group.mine.quantity, maxBudget: "0", deliveryArea: "", deadlineDays: 0 }).total)}`}
        </button>
      )}
      {group.mine?.status === "charged" && (
        <p className="small" style={{ marginTop: 8 }}>
          ✓ Your share is paid and locked until delivery.{group.mine.orderId ? <> <Link href={`/app/orders/${group.mine.orderId}`}>View order</Link></> : null}
        </p>
      )}
      {group.status === "expired" && group.mine && (
        <p className="small muted" style={{ marginTop: 8 }}>The group didn&apos;t fill in time, so nothing was charged. Buy alone from the Buy page if you still need it.</p>
      )}
      {(busy || running) && steps.some((s) => s.status !== "pending") && <div style={{ marginTop: 10 }}><StepList steps={steps} simulated={mode === "demo"} /></div>}

      <div className="row group-share">
        {group.mine && group.status === "open" && (
          <button className="link-btn small" type="button" disabled={busy} onClick={() => void leave()}>Leave group</button>
        )}
        {group.status === "open" && (
          <>
            <button className="link-btn small" type="button" onClick={() => void copy()}>{copied ? "Link copied ✓" : "Copy invite link"}</button>
            <a className="link-btn small" href={`https://wa.me/?text=${encodeURIComponent(shareText + shareUrl)}`} target="_blank" rel="noreferrer">Share on WhatsApp</a>
          </>
        )}
      </div>
    </div>
  );
}
