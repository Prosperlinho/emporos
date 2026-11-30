"use client";

import { useState } from "react";
import type { PriceTrend } from "@/lib/prices.ts";

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-NG", { day: "numeric", month: "short" });

const W = 280;
const H = 56;
const PAD = 6;

/**
 * Stat tile: best price now, change vs 30 (or 7) days ago, and a 30-day sparkline.
 * Up is bad for a buyer, so "up" reads as a warning; direction is always written, not colour-only.
 */
export function PriceTile({
  trend,
  watchTarget,
  onWatch,
}: {
  trend: PriceTrend;
  watchTarget?: string;
  onWatch?: (target: string) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [target, setTarget] = useState(watchTarget ?? String(Math.round(trend.current * 0.95)));
  const pts = trend.series;
  const min = Math.min(...pts.map((p) => p.best));
  const max = Math.max(...pts.map((p) => p.best));
  const x = (i: number) => PAD + (pts.length === 1 ? (W - 2 * PAD) / 2 : (i * (W - 2 * PAD)) / (pts.length - 1));
  const y = (v: number) => (max === min ? H / 2 : PAD + ((max - v) * (H - 2 * PAD)) / (max - min));
  const path = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.best).toFixed(1)}`).join(" ");
  const last = pts.length - 1;

  const change = trend.change30 ?? trend.change7;
  const span = trend.change30 !== null ? "30 days" : "7 days";
  const flat = change === null || Math.abs(change) < 1;
  const up = !flat && change! > 0;

  const shown = hover ?? last;
  const label = `Lowest listed price for ${trend.item} over ${pts.length} days: from ${naira(pts[0]!.best)} to ${naira(trend.current)}.`;

  return (
    <div className="price-tile">
      <div className="row between">
        <span className="small muted">Best price for {trend.item}</span>
        {!flat && (
          <span className={`price-delta ${up ? "up" : "down"}`}>
            {up ? "▲ up" : "▼ down"} {Math.abs(change!)}% in {span}
          </span>
        )}
        {flat && <span className="price-delta">Steady</span>}
      </div>
      <div className="price-value">{naira(trend.current)}<span className="small muted"> per unit today</span></div>

      <div className="spark-wrap">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="spark"
          role="img"
          aria-label={label}
          onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const rel = ((e.clientX - box.left) / box.width) * W;
            const i = Math.round(((rel - PAD) / (W - 2 * PAD)) * (pts.length - 1));
            setHover(Math.max(0, Math.min(last, i)));
          }}
        >
          {/* Invisible hit area larger than the line */}
          <rect x="0" y="0" width={W} height={H} fill="transparent" />
          <path d={path} fill="none" stroke="var(--spark-line)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {hover !== null && (
            <line x1={x(hover)} x2={x(hover)} y1="0" y2={H} stroke="var(--line-strong)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          )}
          <circle cx={x(shown)} cy={y(pts[shown]!.best)} r="4.5" fill="var(--spark-dot)" stroke="var(--panel)" strokeWidth="2" />
        </svg>
        <div className="spark-tip" aria-hidden="true">
          {day(pts[shown]!.date)} · {naira(pts[shown]!.best)}
        </div>
      </div>
      <div className="row between small muted">
        <span>30-day low {naira(trend.low)}</span>
        <span>high {naira(trend.high)}</span>
      </div>

      <table className="sr-only">
        <caption>{label}</caption>
        <thead><tr><th>Date</th><th>Lowest price</th></tr></thead>
        <tbody>{pts.map((p) => <tr key={p.date}><td>{day(p.date)}</td><td>{naira(p.best)}</td></tr>)}</tbody>
      </table>

      {onWatch && (
        <form
          className="row price-watch"
          onSubmit={(e) => {
            e.preventDefault();
            if (Number(target) > 0) onWatch(target);
          }}
        >
          <label className="field" style={{ flex: 1 }}>
            <span>Alert me when it drops below (₦)</span>
            <input inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value.replace(/\D/g, ""))} />
          </label>
          <button className="btn small" type="submit" style={{ alignSelf: "end", minHeight: 46 }}>{watchTarget ? "Update alert" : "Set alert"}</button>
        </form>
      )}
    </div>
  );
}
