"use client";

import { useEffect, useState } from "react";
import { formatNaira } from "@/lib/money.ts";
import type { PriceTrend } from "@/lib/prices.ts";
import { requestSentence, restockHints, type RestockHint } from "@/lib/restock.ts";
import type { Order } from "@/lib/types.ts";
import { useApp } from "./AppContext.tsx";

const dueText = (h: RestockHint) =>
  h.dueInDays < 0 ? `${-h.dueInDays} day${h.dueInDays === -1 ? "" : "s"} overdue` : h.dueInDays === 0 ? "due today" : `due in ${h.dueInDays} day${h.dueInDays === 1 ? "" : "s"}`;

/** "Never run out" and price alerts, shown above the Buy box. */
export function HomeCards({ onReorder }: { onReorder: (sentence: string) => void }) {
  const { store, business, setBusiness } = useApp();
  const [hints, setHints] = useState<RestockHint[]>([]);
  const [alerts, setAlerts] = useState<{ item: string; target: string; trend: PriceTrend | null }[]>([]);

  useEffect(() => {
    if (!business) return;
    store.listOrders().then((orders: Order[]) => setHints(restockHints(orders).filter((h) => h.dueInDays <= 3)), () => setHints([]));
  }, [store, business]);

  useEffect(() => {
    const watches = business?.watches ?? [];
    if (watches.length === 0) return setAlerts([]);
    void Promise.all(watches.map(async (w) => ({ ...w, trend: await store.priceTrend(w.item).catch(() => null) }))).then(setAlerts);
  }, [store, business]);

  async function removeWatch(item: string) {
    if (!business) return;
    setBusiness(await store.saveBusiness({ ...business, watches: (business.watches ?? []).filter((w) => w.item !== item) }));
  }

  if (hints.length === 0 && alerts.length === 0) return null;

  return (
    <section className="home-cards">
      {hints.length > 0 && (
        <div className="panel">
          <h2>Restock soon</h2>
          <p className="sub">Based on how often you usually order.</p>
          <ul className="list">
            {hints.map((h) => (
              <li key={h.key} className="item row between">
                <div>
                  <div className="item-title">{h.item.replace(/\s*\(.*\)$/, "")}</div>
                  <div className="small muted">Every ~{h.everyDays} days · <span className={h.dueInDays <= 0 ? "due-now" : ""}>{dueText(h)}</span></div>
                </div>
                <button className="btn small primary" type="button" onClick={() => onReorder(requestSentence(h.last))}>Reorder</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {alerts.length > 0 && (
        <div className="panel">
          <h2>Price alerts</h2>
          <ul className="list">
            {alerts.map((a) => {
              const hit = a.trend !== null && a.trend.current <= Number(a.target);
              return (
                <li key={a.item} className={`item ${hit ? "best" : ""}`}>
                  <div className="row between">
                    <span className="item-title">{a.item}</span>
                    {hit ? <span className="badge green">✓ Below your target</span> : <span className="badge">Watching</span>}
                  </div>
                  <div className="small muted">
                    Now {a.trend ? formatNaira(String(Math.round(a.trend.current))) : "—"} · alert below {formatNaira(a.target)}
                  </div>
                  <div className="row" style={{ marginTop: 8 }}>
                    {hit && <button className="btn small primary" type="button" onClick={() => onReorder(`${a.item}, `)}>Buy now</button>}
                    <button className="link-btn small" type="button" onClick={() => void removeWatch(a.item)}>Stop watching</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
