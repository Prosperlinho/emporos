"use client";

import { useEffect, useState } from "react";
import { formatUnits, isAddress, parseUnits } from "viem";
import { CNGN_ADDRESS, shortAddress, USDT_ADDRESS } from "@/lib/chain/config.ts";
import { useBalances, useCeloPublicClient } from "./hooks.ts";
import { errorText, TxLink } from "./ui.tsx";

/**
 * Send money out of an Emporos balance or supplier payout account to any Celo address,
 * e.g. an exchange deposit address to turn it into naira in a bank account.
 */
export function WithdrawPanel({
  wallet,
  title = "Send money out",
  intro,
  testOnly = false,
  sponsorActivationFee = true,
  requireRecoveryCheck = false,
  onRecoveryVerified,
  onSuccessfulSend,
}: {
  wallet: `0x${string}`;
  title?: string;
  intro?: string;
  testOnly?: boolean;
  /** When true (default), request a CELO gas-fee top-up from the Emporos pool if needed. */
  sponsorActivationFee?: boolean;
  requireRecoveryCheck?: boolean;
  onRecoveryVerified?: (walletActivated: boolean) => void;
  onSuccessfulSend?: () => void;
}) {
  const { data: balances, refetch } = useBalances(wallet);
  const publicClient = useCeloPublicClient();
  const [asset, setAsset] = useState<"cngn" | "usdt">("cngn");
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean; hash?: string } | null>(null);
  const [recoveryVerified, setRecoveryVerified] = useState(false);
  const [walletActivated, setWalletActivated] = useState(false);
  const [walletCheckLoaded, setWalletCheckLoaded] = useState(!requireRecoveryCheck);
  const [walletCheckError, setWalletCheckError] = useState("");

  useEffect(() => {
    if (!requireRecoveryCheck) return;
    setWalletCheckLoaded(false);
    setWalletCheckError("");
    setRecoveryVerified(false);
    setWalletActivated(false);
    if (!publicClient) {
      setWalletCheckError("Can't check wallet activation right now. Refresh and try again.");
      setWalletCheckLoaded(true);
      return;
    }
    let active = true;
    void publicClient.getCode({ address: wallet }).then((code) => {
      if (active) setWalletActivated(Boolean(code && code !== "0x"));
    }).catch(() => {
      if (active) setWalletCheckError("Couldn't verify wallet activation. Refresh before sending money.");
    }).finally(() => {
      if (active) setWalletCheckLoaded(true);
    });
    return () => { active = false; };
  }, [publicClient, requireRecoveryCheck, wallet]);

  const decimals = asset === "cngn" ? (balances?.cngnDecimals ?? 6) : 6;
  const available = asset === "cngn" ? (balances?.cngn ?? 0n) : (balances?.usdt ?? 0n);
  const label = asset === "cngn" ? "₦" : "$";
  const shown = Number(formatUnits(available, decimals)).toLocaleString("en-NG", { maximumFractionDigits: 2 });
  const restrictedTest = testOnly || (requireRecoveryCheck && !walletActivated);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      const token = asset === "cngn" ? CNGN_ADDRESS : USDT_ADDRESS;
      if (!token) throw new Error("Naira payments aren't switched on yet.");
      if (!isAddress(to.trim())) throw new Error("That address doesn't look right. It should start with 0x and be 42 characters long.");
      if (to.trim().toLowerCase() === wallet.toLowerCase()) throw new Error("That's this same account. Enter where the money should go.");
      if (!/^\d+(\.\d{1,2})?$/.test(amount)) throw new Error("Enter an amount, like 5000.");
      const units = parseUnits(amount, decimals);
      if (units <= 0n) throw new Error("Enter an amount above zero.");
      if (restrictedTest && (asset !== "cngn" || units > parseUnits("500", decimals))) {
        throw new Error("For this first check, withdraw no more than ₦500 of cNGN.");
      }
      if (units > available) throw new Error(`You only have ${label}${shown}.`);
      if (!window.confirm(`Send ${label}${Number(amount).toLocaleString("en-NG")} to ${shortAddress(to.trim())}?\n\nCheck the address carefully. Money sent to a wrong address can't be recovered.`)) return;
      setBusy(true);
      setMsg({ text: "Confirm with your fingerprint or Face ID…" });
      const { sendFromAltana } = await import("@/lib/altana.ts");
      const hash = await sendFromAltana(wallet, token, to.trim(), units, sponsorActivationFee);
      if (restrictedTest) setWalletActivated(true);
      onSuccessfulSend?.();
      setMsg({ text: `Sent ${label}${Number(amount).toLocaleString("en-NG")}.`, hash });
      setAmount("");
      void refetch();
    } catch (err) {
      setMsg({ text: errorText(err), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function verifyRecovery() {
    setBusy(true);
    setMsg({ text: "Verify the passkey for this payout account…" });
    try {
      const { verifyAltanaRecovery } = await import("@/lib/altana.ts");
      await verifyAltanaRecovery(wallet);
      setRecoveryVerified(true);
      onRecoveryVerified?.(walletActivated);
      setMsg({ text: walletActivated ? "Passkey verified. You can withdraw." : "Passkey verified. Start with a small test withdrawal." });
    } catch (error) {
      setMsg({ text: errorText(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function refreshWalletActivation() {
    if (!publicClient) return;
    setWalletCheckLoaded(false);
    setWalletCheckError("");
    try {
      const code = await publicClient.getCode({ address: wallet });
      setWalletActivated(Boolean(code && code !== "0x"));
    } catch {
      setWalletCheckError("Couldn't verify wallet activation. Refresh before sending money.");
    } finally {
      setWalletCheckLoaded(true);
    }
  }

  if (requireRecoveryCheck && !walletCheckLoaded) {
    return <section className="panel"><h2>{title}</h2><p className="sub">Checking payout-wallet activation…</p></section>;
  }

  if (requireRecoveryCheck && !recoveryVerified) {
    return (
      <section className="panel">
        <h2>{title}</h2>
        <p className="sub">{intro ?? "Verify this payout account's passkey on this device before withdrawing."}</p>
        {walletCheckError && <div className="notice warn">{walletCheckError}</div>}
        <button className="btn primary block" disabled={busy || Boolean(walletCheckError)} onClick={() => void verifyRecovery()}>
          {busy ? "Checking passkey…" : "Verify payout passkey"}
        </button>
        {walletCheckError && <button className="btn block" onClick={() => void refreshWalletActivation()}>Check wallet status again</button>}
        {msg && <div className={`notice ${msg.error ? "error" : "ok"}`}>{msg.text}</div>}
      </section>
    );
  }

  return (
    <section className="panel">
      <h2>{title}</h2>
      <p className="sub">
        {restrictedTest && requireRecoveryCheck && !testOnly
          ? "This payout wallet hasn't completed its first on-chain action. Send only a small test withdrawal (up to ₦500) before using it normally."
          : intro ?? "Send to your exchange account to turn it into naira in your bank, or to any wallet on the Celo network."}
      </p>
      <form className="stack" onSubmit={(e) => void send(e)}>
        {!restrictedTest && (
          <div className="choice">
            <button type="button" className={`choice-item ${asset === "cngn" ? "on" : ""}`} onClick={() => setAsset("cngn")}>Naira (cNGN)</button>
            <button type="button" className={`choice-item ${asset === "usdt" ? "on" : ""}`} onClick={() => setAsset("usdt")}>USD₮</button>
          </div>
        )}
        <label className="field">
          <span>{restrictedTest ? `Test withdrawal (up to ₦500) · you have ₦${shown}` : `Amount (${label}) · you have ${label}${shown}`}</span>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} placeholder="5000" />
            <button
              type="button"
              className="btn small"
              onClick={() => {
                const max = restrictedTest ? (available < parseUnits("500", decimals) ? available : parseUnits("500", decimals)) : available;
                setAmount(formatUnits(max, decimals).replace(/(\.\d{2})\d+$/, "$1"));
              }}
            >
              {restrictedTest ? "Test max" : "Max"}
            </button>
          </div>
        </label>
        <label className="field">
          <span>Send to (Celo address)</span>
          <input className="mono" value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="0x… (from your exchange's cNGN deposit page)" />
        </label>
        <button className="btn primary block" disabled={busy || available === 0n}>{busy ? "Sending…" : "Send"}</button>
        {available === 0n && <p className="small muted" style={{ margin: 0 }}>Nothing to send yet.</p>}
        {msg && (
          <div className={`notice ${msg.error ? "error" : "ok"}`}>
            {msg.text} {msg.hash && <TxLink hash={msg.hash} label="View" />}
          </div>
        )}
      </form>
      {requireRecoveryCheck && recoveryVerified && (
        <p className="small muted" style={{ marginTop: 10 }}>
          {walletActivated ? "Passkey verified on this device." : "The first confirmed withdrawal activates this payout wallet; keep the first amount at or below ₦500."}
        </p>
      )}
    </section>
  );
}
