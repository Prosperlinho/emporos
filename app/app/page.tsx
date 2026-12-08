"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useApp } from "@/components/AppContext.tsx";
import { errorText, SetupChecklist, StepList } from "@/components/ui.tsx";
import { setupSteps } from "@/lib/setup.ts";
import type { PriceTrend } from "@/lib/prices.ts";
import { HomeCards } from "@/components/HomeCards.tsx";
import { PriceTile } from "@/components/PriceTile.tsx";
import { VoiceButton } from "@/components/VoiceButton.tsx";
import { GroupCard } from "@/components/GroupCard.tsx";
import { GroupsNear } from "@/components/GroupsNear.tsx";
import { suggestGroupStart, type GroupSuggestion, type GroupSummary } from "@/lib/groups.ts";
import { usePayOrder } from "@/components/usePayOrder.ts";
import { liveReadiness } from "@/lib/chain/config.ts";
import { formatNaira, isNaira } from "@/lib/money.ts";
import { isCompleteRequest, missingFields } from "@/lib/parse.ts";
import { itemMatchScore, MIN_MATCH, recommend, servesArea, type TrackRecords } from "@/lib/ranking.ts";
import { hasHistory, trackLabel } from "@/lib/reputation.ts";
import { useCeloPublicClient } from "@/components/hooks.ts";
import { checkRules } from "@/lib/rules.ts";
import type { Order, ParsedRequest, PurchaseRequest, Recommendation, RuleCheck } from "@/lib/types.ts";

const FIELD_LABEL: Record<keyof PurchaseRequest, string> = {
  item: "Item",
  quantity: "Quantity",
  maxBudget: "Budget (₦)",
  deliveryArea: "Deliver to",
  deadlineDays: "Within (days)",
};

const AUTO_PAY_SECONDS = 5;

export default function AgentPage() {
  const { store, business, setBusiness } = useApp();
  const { pay, steps, running, ownerConnected } = usePayOrder();
  const publicClient = useCeloPublicClient();

  async function loadTracks(wallets: string[]): Promise<TrackRecords> {
    if (!publicClient || wallets.length === 0) return {};
    const { ESCROW_ADDRESS, readTrackRecords } = await import("@/lib/escrow/index.ts");
    if (!ESCROW_ADDRESS) return {};
    return readTrackRecords(publicClient, wallets as `0x${string}`[]).catch(() => ({}));
  }

  const [text, setText] = useState("");
  const [parsing, setParsing] = useState(false);
  const [parseSource, setParseSource] = useState<ParsedRequest["source"] | null>(null);
  const [heard, setHeard] = useState<{ transcript: string; language: string } | null>(null);
  const [fields, setFields] = useState<Partial<PurchaseRequest> | null>(null);
  const [rec, setRec] = useState<Recommendation | null>(null);
  const [ruleCheck, setRuleCheck] = useState<RuleCheck | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [trend, setTrend] = useState<PriceTrend | null>(null);
  const [groupsHere, setGroupsHere] = useState<GroupSummary[]>([]);
  const [startOffer, setStartOffer] = useState<GroupSuggestion | null>(null);
  const [startedGroup, setStartedGroup] = useState<GroupSummary | null>(null);
  const [startingGroup, setStartingGroup] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const readiness = liveReadiness();
  const setup = setupSteps(business);
  // Live shops can search before setup is done, but nothing is paid until all four steps are complete.
  const setupDone = setup.every((s) => s.done);
  const watchedTarget = trend ? business?.watches?.find((w) => w.item === trend.item)?.target : undefined;

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  function reset() {
    if (timer.current) clearInterval(timer.current);
    setCountdown(null);
    setRec(null);
    setRuleCheck(null);
    setOrder(null);
    setError("");
  }

  async function understand(input = text) {
    reset();
    setFields(null);
    setHeard(null);
    if (!input.trim()) return setError("Tell me the product you need (e.g. parboiled rice 50kg). I’ll ask for the rest.");
    setParsing(true);
    try {
      const response = await fetch("/api/parse", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: input }) });
      const body = (await response.json()) as ParsedRequest & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not read that request.");
      setParseSource(body.source);
      setFields(body.request);
      // Product name is enough to start finding suppliers; confirm missing details before payment.
      if (body.request.item?.trim()) await findSuppliers(body.request);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setParsing(false);
    }
  }

  async function findSuppliers(partial: Partial<PurchaseRequest>) {
    reset();
    if (!business) return setError("Set up your business profile in Settings first.");
    const item = partial.item?.trim();
    if (!item) return setError("Tell me the product name first.");
    // Allow product-only discovery. Missing details default for search; user confirms before paying.
    const request: PurchaseRequest = {
      item,
      quantity: partial.quantity && partial.quantity > 0 ? partial.quantity : 1,
      maxBudget: partial.maxBudget ?? "999999999",
      deliveryArea: partial.deliveryArea?.trim() || "nationwide",
      deadlineDays: partial.deadlineDays ?? 30,
    };
    const missingNow = missingFields(partial);
    try {
      const [products, suppliers, orders] = await Promise.all([store.listProducts(), store.listSuppliers(), store.listOrders()]);
      const tracks = await loadTracks(suppliers.map((s) => s.walletAddress).filter(Boolean));
      const recommendation = recommend(request, products, suppliers, tracks);
      if (missingNow.length > 0 && recommendation.best) {
        const best = recommendation.best;
        recommendation.reasons = [
          `Best match found for "${request.item}"${partial.quantity ? ` (qty ${partial.quantity})` : ""}.`,
          `${formatNaira(best.total)} total (${formatNaira(best.unitPrice)} ? ${best.quantity} + ${formatNaira(best.deliveryFee)} delivery).`,
          `Supplier: ${best.supplierName}${best.supplierVerified ? " (verified)" : ""}. ${best.stock} in stock, delivers in ${best.deliveryDays} day(s).`,
          "Confirm or edit the details, then continue to pay.",
        ];
      }
      setRec(recommendation);
      setTrend(null);
      void store.priceTrend(request.item).then(setTrend, () => setTrend(null));
      // Buy together: open groups for this item and area, or a bulk offer to start one.
      setGroupsHere([]);
      setStartOffer(null);
      setStartedGroup(null);
      void store.listGroups().then((groups) => {
        const here = groups.filter(
          (g) =>
            g.status === "open" &&
            itemMatchScore(request.item, g.item) >= MIN_MATCH &&
            (request.deliveryArea === "nationwide" || g.area.toLowerCase().includes(request.deliveryArea.toLowerCase()) || request.deliveryArea.toLowerCase().includes(g.area.toLowerCase())),
        );
        setGroupsHere(here);
        const offer = suggestGroupStart(request, products, suppliers, (p) => itemMatchScore(request.item, p.name) >= MIN_MATCH && (request.deliveryArea === "nationwide" || servesArea(p, request.deliveryArea)));
        setStartOffer(offer && !here.some((g) => g.productId === offer.product.id) ? offer : null);
      }, () => undefined);
      if (!recommendation.best) return;

      // Don't auto-pay or create a payable order until required details are confirmed.
      if (missingNow.length > 0) {
        setRuleCheck(null);
        setOrder(null);
        return;
      }

      const check = checkRules({ quote: recommendation.best, rules: business.rules, orders, agent: business.agent });
      setRuleCheck(check);
      const created = await store.createOrder({
        status: check.withinRules ? "quoted" : "awaiting_approval",
        request,
        chosen: recommendation.best,
        alternatives: recommendation.ranked.filter((q) => q.productId !== recommendation.best!.productId),
        reasons: recommendation.reasons,
        ruleCheck: check,
        amount: recommendation.best.total,
      });
      setOrder(created);
      if (check.withinRules && readiness.length === 0 && setupDone) startAutoPay(created);
    } catch (e) {
      setError(errorText(e));
    }
  }

  function startAutoPay(target: Order) {
    setCountdown(AUTO_PAY_SECONDS);
    let left = AUTO_PAY_SECONDS;
    timer.current = setInterval(() => {
      left -= 1;
      setCountdown(left);
      if (left <= 0) {
        clearInterval(timer.current!);
        timer.current = null;
        setCountdown(null);
        void runPayment(target, "agent");
      }
    }, 1000);
  }

  async function cancelAutoPay() {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    setCountdown(null);
    if (order) setOrder(await store.updateOrder(order.id, { status: "awaiting_approval" }));
  }

  /** Save a price alert for this item on the shop's profile. */
  async function watchPrice(item: string, target: string) {
    if (!business) return;
    const watches = [...(business.watches ?? []).filter((w) => w.item !== item), { item, target, createdAt: new Date().toISOString() }];
    try {
      setBusiness(await store.saveBusiness({ ...business, watches }));
    } catch (e) {
      setError(errorText(e));
    }
  }

  /** Mark the supplier just paid as trusted, so Emporos can pay them on its own next time. */
  async function trustSupplier() {
    if (!business || !order) return;
    const wallet = order.chosen.supplierWallet;
    const agent = business.agent && wallet && !business.agent.allowlist.some((a) => a.toLowerCase() === wallet.toLowerCase())
      ? { ...business.agent, allowlist: [...business.agent.allowlist, wallet as `0x${string}`] }
      : business.agent;
    try {
      setBusiness(await store.saveBusiness({
        ...business,
        rules: { ...business.rules, approvedSupplierIds: [...new Set([...business.rules.approvedSupplierIds, order.chosen.supplierId])] },
        ...(agent ? { agent } : {}),
      }));
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function runPayment(target: Order, by: "agent" | "owner") {
    setError("");
    try {
      setOrder(await pay(target, by));
    } catch (e) {
      setError(errorText(e));
      setOrder(await store.getOrder(target.id));
    }
  }

  const missing = fields ? missingFields(fields) : [];
  const best = rec?.best ?? null;
  const visible = rec?.ranked ?? [];
  const [allReasons, setAllReasons] = useState(false);

  return (
    <>
      <section className="page-head">
        <h1>What do you need?</h1>
        <p>Item, quantity, budget, place, deadline.</p>
      </section>

      <SetupChecklist steps={setup} />
      {!rec && !fields && <GroupsNear />}
      {!rec && !fields && (
        <HomeCards
          onReorder={(sentence) => {
            setText(sentence);
            void understand(sentence);
          }}
        />
      )}
      {readiness.length > 0 && (
        <div className="notice warn" style={{ marginTop: 12 }}>
          Payments are off until configured: {readiness.join("; ")}.
        </div>
      )}

      <section className="panel accent">
        <form onSubmit={(e) => { e.preventDefault(); void understand(); }} className="stack">
          <label className="field">
            <span>Request</span>
            <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Name the product you need, e.g. parboiled rice 50kg. You can add details, or I'll ask." maxLength={600} />
          </label>
          <button className="btn primary block" type="submit" disabled={parsing}>
            {parsing ? "Reading…" : "Find supplier →"}
          </button>
          <VoiceButton
            disabled={parsing}
            onError={(message) => setError(message)}
            onResult={(voice) => {
              reset();
              setHeard({ transcript: voice.transcript, language: voice.language });
              setText(voice.english);
              setParseSource(voice.parsed.source);
              setFields(voice.parsed.request);
              if (voice.parsed.request.item?.trim()) void findSuppliers(voice.parsed.request);
            }}
          />
          {heard && (
            <div className="heard">
              <span className="small muted">You said{heard.language ? ` (${heard.language})` : ""}:</span>
              <q>{heard.transcript}</q>
            </div>
          )}
        </form>
      </section>

      {error && <div className="notice error" style={{ marginTop: 12 }}>{error}</div>}

      {fields && (
        <section className="panel">
          <div className="row between">
            <h2>Understood</h2>
          </div>
          
          <form
            className="grid-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (isCompleteRequest(fields)) void findSuppliers(fields);
            }}
          >
            {(Object.keys(FIELD_LABEL) as (keyof PurchaseRequest)[]).map((key) => (
              <label key={key} className="field">
                <span>
                  {FIELD_LABEL[key]} {missing.includes(key) && <span style={{ color: "var(--amber)" }}>· needed</span>}
                </span>
                <input
                  value={fields[key] ?? ""}
                  inputMode={key === "item" || key === "deliveryArea" ? "text" : "numeric"}
                  onChange={(e) => {
                    const v = e.target.value;
                    const next = { ...fields };
                    if (key === "quantity" || key === "deadlineDays") {
                      if (v === "") delete next[key];
                      else next[key] = Number(v.replace(/\D/g, ""));
                    } else if (key === "maxBudget") {
                      const cleaned = v.replace(/[\u20A6,\s]/g, "");
                      if (cleaned === "" || !isNaira(cleaned)) delete next.maxBudget;
                      else next.maxBudget = cleaned;
                    } else next[key] = v;
                    setFields(next);
                  }}
                />
              </label>
            ))}
            <button className="btn block" type="submit" disabled={missing.length > 0}>
              {missing.length ? `Add ${missing.map((m) => FIELD_LABEL[m].toLowerCase()).join(", ")}` : "Search again"}
            </button>
          </form>
        </section>
      )}

      {rec && (
        <section className="panel">
          <h2>{best ? "Recommendation" : "No supplier fits yet"}</h2>
          {best && (
            <div className="item best" style={{ marginTop: 10 }}>
              <div className="row between">
                <div>
                  <div className="item-title">{best.supplierName}</div>
                  <div className="small muted">{best.itemName}</div>
                </div>
                <div className="big">{formatNaira(best.total)}</div>
              </div>
              <div className="row small muted" style={{ marginTop: 6 }}>
                <span>{best.deliveryDays} day(s)</span>·<span>{best.stock} in stock</span>·
                {best.supplierVerified ? <span className="badge green">Verified</span> : <span className="badge amber">Unverified</span>}
                <span className={`badge ${hasHistory(best.track) ? "" : "amber"}`} title="Delivery record kept on Celo by the pay-on-delivery escrow">{trackLabel(best.track)}</span>
              </div>
            </div>
          )}
          <ul className="reasons">
            {(allReasons ? rec.reasons : rec.reasons.slice(0, 2)).map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
          {rec.reasons.length > 2 && (
            <button className="link-btn small" type="button" onClick={() => setAllReasons(!allReasons)}>
              {allReasons ? "Fewer reasons" : "Why? See all reasons"}
            </button>
          )}
          {(groupsHere.length > 0 || startOffer || startedGroup) && fields && isCompleteRequest(fields) && (
            <div className="stack" style={{ marginTop: 14 }}>
              <h3 className="small muted" style={{ margin: 0 }}>Or buy together</h3>
              {[...(startedGroup ? [startedGroup] : []), ...groupsHere].map((g) => (
                <GroupCard key={g.id} group={g} suggestedQuantity={fields.quantity} deliveryArea={fields.deliveryArea} />
              ))}
              {startOffer && !startedGroup && (
                <div className="group-start">
                  <div className="item-title">{startOffer.supplier.name} sells at {formatNaira(startOffer.product.bulkPrice)} per {startOffer.product.unit} when shops order {startOffer.product.bulkMin} together.</div>
                  <p className="small muted" style={{ margin: "4px 0 10px" }}>
                    Start a group with your {fields.quantity}, share the link with nearby shops, and save {formatNaira(startOffer.savings)} if it fills. Nothing is paid until it does.
                  </p>
                  <button
                    className="btn"
                    type="button"
                    disabled={startingGroup}
                    onClick={() => {
                      setStartingGroup(true);
                      void store
                        .startGroup({ productId: startOffer.product.id, quantity: fields.quantity!, deliveryArea: fields.deliveryArea!, closesInDays: 3 })
                        .then(setStartedGroup, (e) => setError(errorText(e)))
                        .finally(() => setStartingGroup(false));
                    }}
                  >
                    {startingGroup ? "Starting…" : "Start a group (closes in 3 days)"}
                  </button>
                </div>
              )}
            </div>
          )}
          {best && !order && missing.length > 0 && (
            <div className="notice" style={{ marginTop: 12 }}>
              Fill the remaining details above, then press <strong>Confirm &amp; continue to pay</strong>.
            </div>
          )}
          {trend && trend.series.length > 1 && (
            <PriceTile
              trend={trend}
              {...(watchedTarget ? { watchTarget: watchedTarget } : {})}
              onWatch={(target) => void watchPrice(trend.item, target)}
            />
          )}

          {rec.ranked.length > 1 && (
            <>
              <button className="link-btn small" type="button" onClick={() => setShowAll(!showAll)} style={{ marginTop: 14 }}>
                {showAll ? "Hide other quotes" : `Compare all ${rec.ranked.length} quotes`}
              </button>
              {showAll && (
                <ul className="list" style={{ marginTop: 8 }}>
                  {visible.map((q) => (
                    <li key={q.productId} className={`item ${q.eligible ? "" : "out"}`}>
                      <div className="row between">
                        <span className="item-title">{q.supplierName}</span>
                        <strong>{formatNaira(q.total)}</strong>
                      </div>
                      <div className="small muted">
                        Arrives in {q.deliveryDays} day{q.deliveryDays === 1 ? "" : "s"} · {q.stock} in stock · {trackLabel(q.track)}
                      </div>
                      {!q.eligible && <div className="small" style={{ color: "var(--danger)" }}>Not chosen: {q.failures.join("; ")}</div>}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      )}

      {order && ruleCheck && (
        <section className={`panel ${order.status === "failed" ? "error" : ruleCheck.withinRules ? "accent" : "warn"}`}>
          {order.status === "paid" || order.status === "delivered" ? (
            <>
              <h2>Paid {formatNaira(order.amount)} to {order.chosen.supplierName}</h2>
              <p className="sub">
                {order.paidBy === "agent" ? "Paid automatically, within your limit." : "You approved this payment."}
              </p>
              <StepList steps={steps} />
              {order.paidBy === "owner" && business && !business.rules.approvedSupplierIds.includes(order.chosen.supplierId) && (
                <button className="btn block" type="button" style={{ marginTop: 14 }} onClick={() => void trustSupplier()}>
                  Trust {order.chosen.supplierName} for automatic payments
                </button>
              )}
              <div className="row" style={{ marginTop: 14 }}>
                <Link className="btn primary" href={`/app/orders/${order.id}`}>View receipt</Link>
                <button className="btn" type="button" onClick={() => { setText(""); setFields(null); reset(); }}>New request</button>
              </div>
            </>
          ) : running || order.status === "paying" ? (
            <>
              <h2>Paying {order.chosen.supplierName}…</h2>
              <p className="sub">{order.paidBy === "owner" ? "Confirm with your fingerprint or wallet." : "This takes a few seconds."}</p>
              <StepList steps={steps} />
            </>
          ) : ruleCheck.withinRules && countdown !== null ? (
            <>
              <h2>Paying automatically in {countdown}s</h2>
              <p className="sub">{formatNaira(order.amount)} cNGN to {order.chosen.supplierName}.</p>
              <button className="btn block" type="button" onClick={() => void cancelAutoPay()}>Stop</button>
            </>
          ) : (
            <>
              <h2>{ruleCheck.withinRules ? "Ready to pay" : "Emporos needs your OK"}</h2>
              {ruleCheck.violations.length > 0 && (
                <ul className="reasons">
                  {ruleCheck.violations.map((v) => <li key={v}>{v.charAt(0).toUpperCase() + v.slice(1)}</li>)}
                </ul>
              )}
              {order.error && <div className="notice error" style={{ margin: "10px 0" }}>{order.error}</div>}
              {order.status === "failed" && steps.some((s) => s.status !== "pending") && <StepList steps={steps} />}
              <div className="stack" style={{ marginTop: 12 }}>
                <button
                  className="btn primary block"
                  type="button"
                  disabled={readiness.length > 0 || !setupDone || !ownerConnected}
                  onClick={() => void runPayment(order, "owner")}
                >
                  Approve &amp; pay {formatNaira(order.amount)}
                </button>
                {!setupDone && <p className="small muted">Finish setup above to unlock payments.</p>}
                {setupDone && !ownerConnected && <p className="small muted">Connect your wallet to approve.</p>}
                <Link className="btn block" href={`/app/orders/${order.id}`}>Save for later</Link>
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}
