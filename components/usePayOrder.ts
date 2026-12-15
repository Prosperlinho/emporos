"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { providerFor } from "@/lib/agent-wallet.ts";
import { PaymentError } from "@/lib/chain/tx.ts";
import { fromKobo, toKobo } from "@/lib/money.ts";
import { escrowOrderId, ESCROW_ADDRESS, releaseAtFor } from "@/lib/escrow/index.ts";
import { initialSteps, payInCngn, type PayStep, type StepId } from "@/lib/payments.ts";
import type { Order } from "@/lib/types.ts";
import { useApp } from "./AppContext.tsx";
import { useCeloPublicClient, useOwnerSigner } from "./hooks.ts";

export function usePayOrder() {
  const { store, business, setBusiness } = useApp();
  const ownerSigner = useOwnerSigner();
  const publicClient = useCeloPublicClient();
  const queryClient = useQueryClient();
  const [steps, setSteps] = useState<PayStep[]>(initialSteps());
  const [running, setRunning] = useState(false);

  const onStep = useCallback((id: StepId, patch: Partial<PayStep>) => {
    setSteps((current) => current.map((step) => (step.id === id ? { ...step, ...patch } : step)));
  }, []);

  const pay = useCallback(
    async (order: Order, by: "agent" | "owner"): Promise<Order> => {
      if (!business) throw new Error("Set up your business profile first.");
      setSteps(initialSteps());
      setRunning(true);
      try {
        if (!order.chosen.supplierWallet) throw new Error("This supplier has no payout wallet.");

        // Pay on delivery: lock the money in escrow until the shop confirms the goods arrived.
        const orderKey = escrowOrderId(order.id);
        const releaseAt = releaseAtFor(order.chosen.deliveryDays);
        const escrowArgs = ESCROW_ADDRESS ? { orderKey, releaseAt } : undefined;
        const escrowRecord = (buyer: string): Partial<Order> =>
          ESCROW_ADDRESS
            ? { escrow: { contract: ESCROW_ADDRESS, orderKey, releaseAt: new Date(Number(releaseAt) * 1000).toISOString(), status: "locked", buyer } }
            : {};

        if (!publicClient) throw new Error("Celo RPC is not available.");

        if (by === "agent" && business.agent?.provider === "altana") {
          const agent = business.agent;
          await store.updateOrder(order.id, { status: "paying", paidBy: "agent", payer: agent.address });
          onStep("check", { status: "done", detail: "Altana wallet; limits enforced on-chain" });
          for (const id of ["fx", "approve", "swap"] as const) onStep(id, { status: "skipped", detail: "Paid from cNGN balance" });
          onStep("transfer", { status: "active", detail: "Agent session key signing" });
          try {
            const { payWithAltana } = await import("@/lib/altana.ts");
            const hash = await payWithAltana(business.id, order.chosen.supplierWallet, order.amount, escrowArgs);
            onStep("transfer", { status: "done", hash, ...(escrowArgs ? { detail: "Locked until you confirm delivery" } : {}) });
            const paid = await store.updateOrder(order.id, { status: "paid", paymentTxHash: hash, paidAt: new Date().toISOString(), error: "", ...escrowRecord(agent.address) });
            const spent = fromKobo(toKobo(agent.spent) + toKobo(order.amount));
            setBusiness(await store.saveBusiness({ ...business, agent: { ...agent, spent } }));
            return paid;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            onStep("transfer", { status: "error", detail: message });
            // Submitted but unconfirmed: keep "paying" so it is never paid twice.
            const unconfirmed = error instanceof PaymentError && error.code === "unconfirmed";
            await store.updateOrder(order.id, { status: unconfirmed ? "paying" : "failed", error: message });
            throw error;
          }
        }

        // Owner approval from the Emporos balance: confirmed with fingerprint / Face ID.
        if (by === "owner" && business.altanaWallet && !ownerSigner) {
          const wallet = business.altanaWallet;
          await store.updateOrder(order.id, { status: "paying", paidBy: "owner", payer: wallet });
          onStep("check", { status: "done", detail: "Paying from your Emporos balance" });
          for (const id of ["fx", "approve", "swap"] as const) onStep(id, { status: "skipped" });
          onStep("transfer", { status: "active", detail: "Confirm with your fingerprint or Face ID" });
          try {
            const { payAsOwnerWithAltana } = await import("@/lib/altana.ts");
            const hash = await payAsOwnerWithAltana(wallet, order.chosen.supplierWallet, order.amount, escrowArgs);
            onStep("transfer", { status: "done", hash, ...(escrowArgs ? { detail: "Locked until you confirm delivery" } : {}) });
            return await store.updateOrder(order.id, { status: "paid", paymentTxHash: hash, paidAt: new Date().toISOString(), error: "", ...escrowRecord(wallet) });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            onStep("transfer", { status: "error", detail: message });
            const code = error instanceof PaymentError ? error.code : "unknown";
            await store.updateOrder(order.id, { status: code === "unconfirmed" ? "paying" : code === "rejected" ? "awaiting_approval" : "failed", error: message });
            throw error;
          }
        }

        const signer = by === "agent" ? providerFor(business.agent).signer(business.id, business.agent!) : ownerSigner;
        if (!signer) throw new Error("Connect your wallet to approve this payment.");

        let current = await store.updateOrder(order.id, { status: "paying", paidBy: by, payer: signer.account.address });
        let transferStarted = false;
        const track = (id: StepId, patch: Partial<PayStep>) => {
          if (id === "transfer" && patch.status === "active") transferStarted = true;
          onStep(id, patch);
        };
        try {
          // Connected-wallet payments get the same gas sponsorship as the
          // Emporos balance: top up CELO from the pool before paying, so a
          // wallet holding cNGN but no CELO isn't told to go buy gas.
          const celoBalance = await publicClient.getBalance({ address: signer.account.address });
          if (celoBalance < 5_000_000_000_000_000n) {
            onStep("check", { status: "active", detail: "Covering your network fee" });
            const { sponsorCeloShortfall } = await import("@/lib/altana.ts");
            await sponsorCeloShortfall(20_000_000_000_000_000n, signer.account.address);
          }
          const result = await payInCngn({
            signer,
            publicClient,
            recipient: order.chosen.supplierWallet,
            amountNaira: order.amount,
            onStep: track,
            ...(escrowArgs ? { escrow: escrowArgs } : {}),
          });
          current = await store.updateOrder(order.id, {
            status: "paid",
            paymentTxHash: result.transferHash,
            ...(result.fx ? { fx: result.fx } : {}),
            paidAt: new Date().toISOString(),
            error: "",
            ...(result.escrowed ? escrowRecord(signer.account.address) : {}),
          });
          if (by === "agent" && business.agent) {
            const spent = fromKobo(toKobo(business.agent.spent) + toKobo(order.amount));
            setBusiness(await store.saveBusiness({ ...business, agent: { ...business.agent, spent } }));
          }
          return current;
        } catch (error) {
          const pe = error instanceof PaymentError ? error : null;
          // A sent-but-unconfirmed supplier transfer stays "paying" with its hash so it is never paid twice.
          const transferPending = pe?.code === "unconfirmed" && transferStarted && Boolean(pe.hash);
          const patch: Partial<Order> = transferPending
            ? { status: "paying", paymentTxHash: pe!.hash!, error: pe!.message }
            : { status: pe?.code === "rejected" ? "awaiting_approval" : "failed", error: error instanceof Error ? error.message : String(error) };
          await store.updateOrder(order.id, patch);
          throw error;
        }
      } finally {
        setRunning(false);
        void queryClient.invalidateQueries({ queryKey: ["balances"] });
      }
    },
    [business, onStep, ownerSigner, publicClient, queryClient, setBusiness, store],
  );

  // The owner can approve with a connected wallet, or with fingerprint from their Emporos balance.
  return { pay, steps, running, ownerConnected: Boolean(ownerSigner || business?.altanaWallet) };
}
