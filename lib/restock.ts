// "Never run out": learn each item's reorder rhythm from past orders and say when it's due.
import { tokens } from "./ranking.ts";
import type { Order, PurchaseRequest } from "./types.ts";

export interface RestockHint {
  key: string;
  item: string;
  /** Average days between orders of this item. */
  everyDays: number;
  lastOrderedAt: string;
  /** Days until the next order is due (negative = overdue). */
  dueInDays: number;
  orders: number;
  /** The most recent request, to reorder in one tap. */
  last: PurchaseRequest;
}

const DAY = 86_400_000;
const COUNTED = new Set<Order["status"]>(["paid", "delivered", "paying"]);

/** Items ordered at least twice, with their rhythm and how soon the next order is due. */
export function restockHints(orders: Order[], now = Date.now()): RestockHint[] {
  const groups = new Map<string, Order[]>();
  for (const order of orders) {
    if (!COUNTED.has(order.status)) continue;
    const key = [...new Set(tokens(order.request.item))].sort().join(" ");
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), order]);
  }

  const hints: RestockHint[] = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    const times = list.map((o) => new Date(o.paidAt ?? o.createdAt).getTime()).sort((a, b) => a - b);
    const gaps = times.slice(1).map((t, i) => t - times[i]!).filter((g) => g > DAY / 2);
    if (gaps.length === 0) continue;
    const every = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const last = times[times.length - 1]!;
    const latest = list.reduce((a, b) => (new Date(a.createdAt) > new Date(b.createdAt) ? a : b));
    hints.push({
      key,
      item: latest.request.item,
      everyDays: Math.max(1, Math.round(every / DAY)),
      lastOrderedAt: new Date(last).toISOString(),
      dueInDays: Math.round((last + every - now) / DAY),
      orders: list.length,
      last: latest.request,
    });
  }
  return hints.sort((a, b) => a.dueInDays - b.dueInDays);
}

/** The request as a sentence, ready to put back in the Buy box. */
export function requestSentence(r: PurchaseRequest): string {
  // Items are stored as "rice (bags)"; say it as "50 bags of rice".
  const m = r.item.match(/^(.*?)\s*\(([^)]+)\)$/);
  const what = m ? `${m[2]} of ${m[1]}` : r.item;
  return `${r.quantity} ${what}, under ₦${Number(r.maxBudget).toLocaleString("en-NG")}, ${r.deliveryArea}, ${r.deadlineDays} days`;
}
