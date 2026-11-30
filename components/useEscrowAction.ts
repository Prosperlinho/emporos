"use client";

import { useCallback } from "react";
import type { Hex } from "viem";
import { localSessionKeyProvider } from "@/lib/agent-wallet.ts";
import { sendTagged } from "@/lib/chain/tx.ts";
import { encodeEscrow, readDeal } from "@/lib/escrow/index.ts";
import type { Order } from "@/lib/types.ts";
import { useApp } from "./AppContext.tsx";
import { useCeloPublicClient, useOwnerSigner } from "./hooks.ts";

export type BuyerAction = "confirmDelivery" | "dispute";

/** Shop-side escrow actions, signed by whichever account locked the money. */
export function useEscrowAction() {
  const { mode, store, business } = useApp();
  const ownerSigner = useOwnerSigner();
  const publicClient = useCeloPublicClient();

  const run = useCallback(
    async (order: Order, action: BuyerAction): Promise<Order> => {
      const escrow = order.escrow;
      if (!escrow) throw new Error("This order wasn't paid on delivery.");
      const done: Partial<Order> =
        action === "confirmDelivery"
          ? { status: "delivered", deliveredAt: new Date().toISOString() }
          : {};
      const nextStatus = action === "confirmDelivery" ? "released" : "disputed";

      if (mode === "demo" || order.simulated) {
        return store.updateOrder(order.id, { ...done, escrow: { ...escrow, status: nextStatus } });
      }
      if (!business || !publicClient) throw new Error("Not ready yet. Try again in a moment.");

      const buyer = escrow.buyer.toLowerCase();
      const key = escrow.orderKey as Hex;
      let hash: Hex;
      if (business.altanaWallet && buyer === business.altanaWallet.toLowerCase()) {
        const { escrowActionWithAltana } = await import("@/lib/altana.ts");
        hash = await escrowActionWithAltana(business.altanaWallet, action, key);
      } else {
        const agent = business.agent;
        const signer =
          agent && agent.provider === "local-session-key" && buyer === agent.address.toLowerCase()
            ? localSessionKeyProvider.signer(business.id, agent)
            : ownerSigner && ownerSigner.account.address.toLowerCase() === buyer
              ? ownerSigner
              : null;
        if (!signer) throw new Error("This order was paid from a different wallet. Connect that wallet to continue.");
        hash = await sendTagged(signer, publicClient, { to: escrow.contract as `0x${string}`, data: encodeEscrow[action](key) });
      }
      return store.updateOrder(order.id, {
        ...done,
        escrow: { ...escrow, status: nextStatus, ...(action === "confirmDelivery" ? { releaseTxHash: hash } : {}) },
      });
    },
    [business, mode, ownerSigner, publicClient, store],
  );

  /** Bring the order in line with the contract (the supplier may have claimed or cancelled). */
  const sync = useCallback(
    async (order: Order): Promise<Order> => {
      if (!order.escrow || order.simulated || mode === "demo" || !publicClient) return order;
      const deal = await readDeal(publicClient, order.escrow.orderKey as Hex, order.escrow.contract as `0x${string}`).catch(() => null);
      if (!deal || deal.status === "none") return order;
      const status = deal.status === "locked" ? "locked" : deal.status;
      if (status === order.escrow.status) return order;
      return store.updateOrder(order.id, {
        escrow: { ...order.escrow, status },
        ...(status === "refunded" ? { status: "cancelled" as const, error: "The supplier cancelled and your money was refunded." } : {}),
      });
    },
    [mode, publicClient, store],
  );

  return { run, sync };
}
