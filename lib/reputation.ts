// Supplier track record, as kept by the pay-on-delivery escrow contract. Pure functions only.

export interface TrackRecord {
  /** Orders paid out to the supplier (confirmed, auto-released or won disputes). */
  completed: number;
  /** Orders the shop explicitly confirmed as delivered. */
  confirmed: number;
  disputed: number;
  refunded: number;
}

/** 0–1 with a gentle prior: one bad deal doesn't sink a new supplier, and no history isn't "perfect". */
export function reliability(record: TrackRecord | undefined): number {
  if (!record) return 0.6;
  const good = record.confirmed + Math.max(0, record.completed - record.confirmed) * 0.8;
  const bad = record.disputed + record.refunded;
  return (good + 1.2) / (good + bad + 2);
}

export function hasHistory(record: TrackRecord | undefined): record is TrackRecord {
  return Boolean(record && record.completed + record.refunded + record.disputed > 0);
}

export function trackLabel(record: TrackRecord | undefined): string {
  if (!hasHistory(record)) return "New supplier";
  const total = record.completed + record.refunded;
  const pct = record.completed ? Math.round((record.confirmed / record.completed) * 100) : 0;
  return `${total} deliver${total === 1 ? "y" : "ies"} · ${pct}% confirmed${record.disputed ? ` · ${record.disputed} disputed` : ""}`;
}
