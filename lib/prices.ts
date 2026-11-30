// Price watch: the best (lowest) unit price for an item over time, across matching suppliers.
// Pure functions, shared by the server API, sample mode and tests.
import { toKobo } from "./money.ts";

export interface PricePoint {
  productId: string;
  unitPrice: string;
  /** ISO time the price was set. */
  at: string;
}

export interface PriceTrend {
  item: string;
  /** One point per day, oldest first: the lowest price any matching supplier listed that day. */
  series: { date: string; best: number }[];
  current: number;
  /** % change of today's best price vs 7 and 30 days ago (null when there's no history that far back). */
  change7: number | null;
  change30: number | null;
  low: number;
  high: number;
  suppliers: number;
}

const DAY = 86_400_000;
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * Daily best price over `days` days ending `now`. Each product's price carries forward from
 * its last change; days before any history use nothing (the series starts when data does).
 */
export function bestPriceSeries(item: string, history: PricePoint[], days = 30, now = Date.now()): PriceTrend | null {
  if (history.length === 0) return null;
  const byProduct = new Map<string, { at: number; price: number }[]>();
  for (const point of history) {
    const list = byProduct.get(point.productId) ?? [];
    list.push({ at: new Date(point.at).getTime(), price: Number(toKobo(point.unitPrice)) / 100 });
    byProduct.set(point.productId, list);
  }
  for (const list of byProduct.values()) list.sort((a, b) => a.at - b.at);

  const end = Math.floor(now / DAY) * DAY + DAY - 1;
  const series: PriceTrend["series"] = [];
  for (let d = days - 1; d >= 0; d--) {
    const cutoff = end - d * DAY;
    let best = Infinity;
    for (const list of byProduct.values()) {
      let price: number | undefined;
      for (const p of list) {
        if (p.at <= cutoff) price = p.price;
        else break;
      }
      if (price !== undefined && price < best) best = price;
    }
    if (best !== Infinity) series.push({ date: dayKey(cutoff), best });
  }
  if (series.length === 0) return null;

  const current = series[series.length - 1]!.best;
  const back = (n: number) => (series.length > n ? series[series.length - 1 - n]!.best : null);
  const pct = (then: number | null) => (then ? Math.round(((current - then) / then) * 1000) / 10 : null);
  const values = series.map((p) => p.best);
  return {
    item,
    series,
    current,
    change7: pct(back(7)),
    change30: series.length >= days ? pct(series[0]!.best) : null,
    low: Math.min(...values),
    high: Math.max(...values),
    suppliers: byProduct.size,
  };
}

/** Plain-language summary for the trend. */
export function trendSentence(trend: PriceTrend): string {
  const c = trend.change30 ?? trend.change7;
  const span = trend.change30 !== null ? "30 days" : "7 days";
  if (c === null || Math.abs(c) < 1) return `Prices for ${trend.item} have been steady.`;
  return `${trend.item[0]!.toUpperCase()}${trend.item.slice(1)} is ${c > 0 ? "up" : "down"} ${Math.abs(c)}% in ${span}.`;
}
