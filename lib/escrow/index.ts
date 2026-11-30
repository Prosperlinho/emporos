// Pay-on-delivery escrow: shared helpers (browser + server safe).
import { encodeFunctionData, getAddress, isAddress, keccak256, toHex, type Address, type Hex, type PublicClient } from "viem";
import type { TrackRecord } from "../reputation.ts";
import { escrowAbi } from "./artifact.ts";

export { reliability, trackLabel, type TrackRecord } from "../reputation.ts";

const raw = process.env.NEXT_PUBLIC_ESCROW_ADDRESS?.trim();
/** Deployed EmporosEscrow on Celo mainnet. Without it, payments go straight to suppliers. */
export const ESCROW_ADDRESS: Address | null = raw && isAddress(raw) ? getAddress(raw) : null;

export const GRACE_DAYS = 2;
const DAY = 86_400;

/** On-chain id for an Emporos order. */
export function escrowOrderId(orderId: string): Hex {
  return keccak256(toHex(`emporos:${orderId}`));
}

/** Release time: promised delivery days plus a grace period, between 1 and 60 days from now. */
export function releaseAtFor(deliveryDays: number, now = Date.now()): bigint {
  const days = Math.min(58, Math.max(1, Math.round(deliveryDays))) + GRACE_DAYS;
  return BigInt(Math.floor(now / 1000) + days * DAY);
}

export function openCalls(escrow: Address, token: Address, orderKey: Hex, supplier: Address, amount: bigint, releaseAt: bigint) {
  return [
    { to: token, value: 0n, data: encodeFunctionData({ abi: transferAbi, functionName: "transfer", args: [escrow, amount] }) },
    { to: escrow, value: 0n, data: encodeFunctionData({ abi: escrowAbi, functionName: "open", args: [orderKey, supplier, amount, releaseAt] }) },
  ];
}

export const encodeEscrow = {
  fund: (orderKey: Hex, supplier: Address, amount: bigint, releaseAt: bigint) =>
    encodeFunctionData({ abi: escrowAbi, functionName: "fund", args: [orderKey, supplier, amount, releaseAt] }),
  confirmDelivery: (orderKey: Hex) => encodeFunctionData({ abi: escrowAbi, functionName: "confirmDelivery", args: [orderKey] }),
  dispute: (orderKey: Hex) => encodeFunctionData({ abi: escrowAbi, functionName: "dispute", args: [orderKey] }),
  claim: (orderKey: Hex) => encodeFunctionData({ abi: escrowAbi, functionName: "claim", args: [orderKey] }),
  cancelBySupplier: (orderKey: Hex) => encodeFunctionData({ abi: escrowAbi, functionName: "cancelBySupplier", args: [orderKey] }),
};

const transferAbi = [
  { type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] },
] as const;

export const DEAL_STATUS = ["none", "locked", "released", "refunded", "disputed"] as const;
export type DealStatus = (typeof DEAL_STATUS)[number];

export interface DealView {
  buyer: Address;
  supplier: Address;
  amount: bigint;
  fundedAt: number;
  releaseAt: number;
  status: DealStatus;
}

export async function readDeal(client: PublicClient, orderKey: Hex, escrow = ESCROW_ADDRESS): Promise<DealView | null> {
  if (!escrow) return null;
  const [buyer, supplier, amount, fundedAt, releaseAt, status] = await client.readContract({
    address: escrow,
    abi: escrowAbi,
    functionName: "deals",
    args: [orderKey],
  });
  return { buyer, supplier, amount, fundedAt: Number(fundedAt), releaseAt: Number(releaseAt), status: DEAL_STATUS[Number(status)] ?? "none" };
}

export async function readTrackRecords(client: PublicClient, suppliers: Address[], escrow = ESCROW_ADDRESS): Promise<Record<string, TrackRecord>> {
  if (!escrow || suppliers.length === 0) return {};
  const results = await client.multicall({
    allowFailure: true,
    contracts: suppliers.map((supplier) => ({ address: escrow, abi: escrowAbi, functionName: "reputation" as const, args: [supplier] as const })),
  });
  const out: Record<string, TrackRecord> = {};
  results.forEach((result, i) => {
    if (result.status !== "success") return;
    const [completed, confirmed, disputed, refunded] = result.result as readonly [number, number, number, number, bigint];
    out[suppliers[i]!.toLowerCase()] = { completed: Number(completed), confirmed: Number(confirmed), disputed: Number(disputed), refunded: Number(refunded) };
  });
  return out;
}
