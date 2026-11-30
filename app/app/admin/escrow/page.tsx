"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useEffect, useState } from "react";
import { encodeDeployData, formatUnits, getAddress, isAddress, type Address } from "viem";
import { useApp } from "@/components/AppContext.tsx";
import { useCeloPublicClient, useOwnerSigner } from "@/components/hooks.ts";
import { errorText, TxLink } from "@/components/ui.tsx";
import { addressUrl, CELO_CHAIN_ID, CNGN_ADDRESS, shortAddress } from "@/lib/chain/config.ts";
import { tag } from "@/lib/chain/tx.ts";
import { ESCROW_COMPILER, escrowAbi, escrowBytecode } from "@/lib/escrow/artifact.ts";
import { ESCROW_ADDRESS } from "@/lib/escrow/index.ts";

interface Live {
  token: Address;
  arbiter: Address;
  totalLocked: bigint;
}

/** Admin-only: deploy the pay-on-delivery escrow from the connected wallet, and inspect the live one. */
export default function EscrowAdminPage() {
  const { user, mode } = useApp();
  const signer = useOwnerSigner();
  const publicClient = useCeloPublicClient();
  const [arbiter, setArbiter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deployed, setDeployed] = useState<{ address: Address; hash: `0x${string}` } | null>(null);
  const [live, setLive] = useState<Live | null>(null);

  useEffect(() => {
    if (signer && !arbiter) setArbiter(signer.account.address);
  }, [signer, arbiter]);

  useEffect(() => {
    if (!ESCROW_ADDRESS || !publicClient) return;
    void Promise.all([
      publicClient.readContract({ address: ESCROW_ADDRESS, abi: escrowAbi, functionName: "token" }),
      publicClient.readContract({ address: ESCROW_ADDRESS, abi: escrowAbi, functionName: "arbiter" }),
      publicClient.readContract({ address: ESCROW_ADDRESS, abi: escrowAbi, functionName: "totalLocked" }),
    ]).then(([token, arb, totalLocked]) => setLive({ token, arbiter: arb, totalLocked }), () => setLive(null));
  }, [publicClient]);

  async function deploy() {
    setError("");
    setBusy(true);
    try {
      if (!signer || !publicClient) throw new Error("Connect your wallet first.");
      if ((await signer.getChainId()) !== CELO_CHAIN_ID) throw new Error("Switch your wallet to Celo mainnet.");
      if (!CNGN_ADDRESS) throw new Error("Set NEXT_PUBLIC_CNGN_ADDRESS first.");
      if (!isAddress(arbiter)) throw new Error("Arbiter must be a wallet address.");
      if (!window.confirm(`Deploy the escrow on Celo mainnet?\n\nToken: cNGN ${CNGN_ADDRESS}\nArbiter (settles disputes): ${arbiter}\n\nThis costs a small CELO fee.`)) return;
      const data = encodeDeployData({ abi: escrowAbi, bytecode: escrowBytecode, args: [CNGN_ADDRESS, getAddress(arbiter)] });
      // Trailing attribution bytes are ignored by the constructor (it decodes two fixed-size args).
      const hash = await signer.sendTransaction({ account: signer.account, chain: signer.chain, data: tag(data) });
      const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
      if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`Deployment failed. Check ${hash} on Celoscan.`);
      setDeployed({ address: receipt.contractAddress, hash });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (mode !== "live" || !user?.isAdmin) {
    return (
      <section className="page-head">
        <h1>Admin</h1>
        <p>Only Emporos admins can open this page. Add your wallet to <code>ADMIN_WALLETS</code> in Vercel and sign in with it.</p>
      </section>
    );
  }

  return (
    <>
      <section className="page-head">
        <h1>Pay-on-delivery escrow</h1>
        <p>Deploy and check the EmporosEscrow contract on Celo mainnet.</p>
      </section>

      {ESCROW_ADDRESS && (
        <section className="panel accent">
          <h2>Live contract</h2>
          <dl className="kv" style={{ marginTop: 10 }}>
            <dt>Address</dt><dd className="mono"><a href={addressUrl(ESCROW_ADDRESS)} target="_blank" rel="noreferrer">{shortAddress(ESCROW_ADDRESS)} ↗</a></dd>
            {live && (
              <>
                <dt>Token</dt><dd className="mono">{live.token.toLowerCase() === CNGN_ADDRESS?.toLowerCase() ? "cNGN ✓" : `⚠ ${live.token}`}</dd>
                <dt>Arbiter</dt><dd className="mono">{shortAddress(live.arbiter)}</dd>
                <dt>Locked now</dt><dd>₦{Number(formatUnits(live.totalLocked, 6)).toLocaleString("en-NG")}</dd>
              </>
            )}
          </dl>
        </section>
      )}

      <section className="panel">
        <h2>{ESCROW_ADDRESS ? "Deploy a new one" : "Deploy"}</h2>
        <p className="sub">Deploys from the wallet connected here. The arbiter settles disputes; use a wallet you control.</p>
        <div className="stack">
          <div className="row"><ConnectButton /></div>
          <label className="field">
            <span>Arbiter address</span>
            <input className="mono" value={arbiter} onChange={(e) => setArbiter(e.target.value.trim())} placeholder="0x…" />
          </label>
          <dl className="kv">
            <dt>Token</dt><dd className="mono">{CNGN_ADDRESS ? `cNGN ${shortAddress(CNGN_ADDRESS)}` : "not set"}</dd>
            <dt>Compiler</dt><dd className="mono">solc {ESCROW_COMPILER.split("+")[0]}, optimizer 200, EVM paris</dd>
          </dl>
          <button className="btn primary block" disabled={busy || !signer} onClick={() => void deploy()}>
            {busy ? "Deploying… confirm in your wallet" : "Deploy escrow on Celo"}
          </button>
          {error && <div className="notice error">{error}</div>}
          {deployed && (
            <div className="notice ok">
              <strong>Deployed.</strong> Address: <span className="mono">{deployed.address}</span> · <TxLink hash={deployed.hash} label="View transaction" />
              <br />Next: in Vercel add <code>NEXT_PUBLIC_ESCROW_ADDRESS={deployed.address}</code> and redeploy. Payments then go through the escrow.
            </div>
          )}
        </div>
      </section>
    </>
  );
}
