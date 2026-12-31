"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { shortAddress, txUrl } from "@/lib/chain/config.ts";
import type { PayStep } from "@/lib/payments.ts";
import type { SetupStep } from "@/lib/setup.ts";
import type { OrderStatus } from "@/lib/types.ts";

// Technical messages -> plain words with a next step. Order matters: first match wins.
const FRIENDLY: [RegExp, string][] = [
  [/user (rejected|denied)|rejected the request|request rejected|cancelled|canceled|NotAllowedError/i, "Cancelled. Nothing was sent. Tap the button again when you're ready."],
  [/insufficient funds|exceeds balance|not enough (celo|gas)|gas required exceeds/i, "Not enough balance to cover this, including the small network fee. Add money and try again."],
  [/failed to fetch|networkerror|network request failed|load failed|ECONNRESET|ETIMEDOUT/i, "Couldn't reach the network. Check your internet connection and try again."],
  [/timed? ?out|timeout/i, "That took too long. Check your connection and try again. If you were paying, check Orders first so nothing is paid twice."],
  [/chain mismatch|wrong network|switch (your )?(wallet|network)|chain id/i, "Your wallet is on the wrong network. Switch it to Celo and try again."],
  [/connector not connected|no wallet|connect (a|your) wallet/i, "Connect your wallet first (top right)."],
  [/sign in to continue|unauthori[sz]ed|401/i, "Please sign in again."],
  [/HTTP 5\d\d|internal server error|something went wrong/i, "Something went wrong on our side. Try again in a moment."],
];

export function errorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  for (const [pattern, friendly] of FRIENDLY) if (pattern.test(raw)) return raw.length > 60 ? `${friendly} (${raw.slice(0, 240)})` : friendly;
  // Long technical dumps (stack traces, hex, JSON) are cut to their first sentence.
  const first = raw.split(/\n|(?<=\.)\s+(?=[A-Z])|Request Arguments:|Details:|Version:/)[0]!.trim();
  // Keep a trailing "(detail)" — it carries the root cause for fee errors.
  const detail = /\(([^)]{8,})\)\s*$/.exec(raw.trim())?.[1];
  const shown = detail && !first.includes(detail) ? `${first} (${detail})` : first;
  return shown.length > 420 ? `${shown.slice(0, 400)}…` : shown || "Something went wrong. Try again.";
}

export function TxLink({ hash, label }: { hash?: string | undefined; label?: string }) {
  if (!hash) return <span className="muted">—</span>;
  return (
    <a className="mono" href={txUrl(hash)} target="_blank" rel="noreferrer">
      {label ?? shortAddress(hash)} ↗
    </a>
  );
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  quoted: "Quoted",
  awaiting_approval: "Needs approval",
  paying: "Paying",
  paid: "Paid",
  delivered: "Delivered",
  failed: "Failed",
  cancelled: "Cancelled",
};

export function StatusBadge({ status }: { status: OrderStatus }) {
  return (
    <span className={`badge status-${status}`}>
      <span className="dot" /> {STATUS_LABEL[status]}
    </span>
  );
}

/** quoted → paid → delivered progress bar. */
export function OrderTimeline({ status }: { status: OrderStatus }) {
  const level = status === "delivered" ? 3 : status === "paid" ? 2 : status === "failed" || status === "cancelled" ? 0 : 1;
  return (
    <div className="timeline" aria-label={`Progress: ${STATUS_LABEL[status]}`}>
      <span className={level >= 1 ? "on" : ""} />
      <span className={level >= 2 ? "on" : ""} />
      <span className={level >= 3 ? "on" : ""} />
    </div>
  );
}

const STEP_ICON: Record<PayStep["status"], string> = { pending: "", active: "…", done: "✓", skipped: "–", error: "!" };

export function StepList({ steps }: { steps: PayStep[] }) {
  return (
    <ol className="steps">
      {steps.filter((step) => step.status !== "skipped").map((step) => (
        <li key={step.id} data-status={step.status}>
          <span className="s-icon" aria-hidden="true">{STEP_ICON[step.status]}</span>
          <div>
            <div>{step.label}</div>
            {step.detail && <div className="small muted">{step.detail}</div>}
            {step.hash && <div className="small"><TxLink hash={step.hash} /></div>}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: { href: string; label: string } }) {
  return (
    <div className="panel">
      <p className="muted" style={{ marginBottom: action ? 12 : 0 }}>{children}</p>
      {action && <Link className="btn" href={action.href}>{action.label}</Link>}
    </div>
  );
}

/** Setup progress shown until a live shop has finished all four steps. */
export function SetupChecklist({ steps }: { steps: SetupStep[] }) {
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const next = steps.find((s) => !s.done)!;
  return (
    <section className="panel accent setup">
      <div className="row between">
        <h2>Almost ready</h2>
        <span className="badge">{done} of {steps.length}</span>
      </div>
      <p className="sub">You can already search and compare suppliers. Payments switch on when these are done.</p>
      <div className="timeline">{steps.map((s) => <span key={s.id} className={s.done ? "on" : ""} />)}</div>
      <ol className="setup-steps">
        {steps.map((s) => (
          <li key={s.id} className={s.done ? "done" : s.id === next.id ? "next" : ""}>
            <Link href={s.href}>
              <span className="setup-icon" aria-hidden="true">{s.done ? "✓" : ""}</span>
              <span><b>{s.label}</b><small>{s.hint}</small></span>
              {!s.done && s.id === next.id && <span className="setup-go">Next →</span>}
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

export const ESCROW_LABEL = { locked: "Locked in escrow", released: "Released to supplier", refunded: "Refunded", disputed: "In dispute" } as const;
