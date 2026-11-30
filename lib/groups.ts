// "Buy together": shops pledge to a group order at a supplier's bulk price. When pledges reach
// the bulk minimum, each shop pays its own share (locked in the pay-on-delivery escrow).
// Pure helpers shared by the server, sample mode and tests.
import { fromKobo, toKobo } from "./money.ts";
import type { Product, PurchaseRequest, RankedQuote, Supplier } from "./types.ts";

export type GroupStatus = "open" | "filled" | "expired";
export type PledgeStatus = "pledged" | "charged" | "dropped";

export interface GroupSummary {
  id: string;
  /** Short code for the share link: /g/<slug>. */
  slug: string;
  productId: string;
  supplierId: string;
  supplierName: string;
  supplierWallet: string;
  supplierVerified: boolean;
  item: string;
  unit: string;
  bulkPrice: string;
  normalPrice: string;
  deliveryFee: string;
  deliveryDays: number;
  target: number;
  pledged: number;
  members: number;
  area: string;
  closesAt: string;
  status: GroupStatus;
  /** The signed-in shop's pledge, if any. */
  mine?: { quantity: number; status: PledgeStatus; orderId?: string; deliveryArea: string };
}

/** Raw stored status + numbers -> what the group is now. */
export function groupStatus(storedFilled: boolean, pledged: number, target: number, closesAt: string, now = Date.now()): GroupStatus {
  if (storedFilled || pledged >= target) return "filled";
  return new Date(closesAt).getTime() <= now ? "expired" : "open";
}

/** Naira saved on `quantity` units vs the normal price. */
export function groupSavings(group: Pick<GroupSummary, "bulkPrice" | "normalPrice">, quantity: number): string {
  const diff = toKobo(group.normalPrice) - toKobo(group.bulkPrice);
  return fromKobo(diff > 0n ? diff * BigInt(quantity) : 0n);
}

export function hasBulkOffer(product: Product): product is Product & { bulkPrice: string; bulkMin: number } {
  return Boolean(product.bulkPrice && product.bulkMin && product.bulkMin > 1 && toKobo(product.bulkPrice) < toKobo(product.unitPrice));
}

/** The quote a member pays for their share: bulk unit price × their quantity, plus the normal delivery fee. */
export function groupShareQuote(group: GroupSummary, request: PurchaseRequest): RankedQuote {
  const total = toKobo(group.bulkPrice) * BigInt(request.quantity) + toKobo(group.deliveryFee);
  return {
    productId: group.productId,
    supplierId: group.supplierId,
    supplierName: group.supplierName,
    supplierWallet: group.supplierWallet as RankedQuote["supplierWallet"],
    supplierVerified: group.supplierVerified,
    itemName: `${group.item} (group order)`,
    unit: group.unit,
    unitPrice: group.bulkPrice,
    deliveryFee: group.deliveryFee,
    quantity: request.quantity,
    total: fromKobo(total),
    stock: group.target,
    deliveryDays: group.deliveryDays,
    matchScore: 1,
    eligible: true,
    failures: [],
    score: 100,
  };
}

/** Short, readable share code: "rice-surulere-7k2f". */
export function groupSlug(item: string, area: string, random = Math.random): string {
  const word = (s: string) => {
    const w = s.toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (w.length <= 18) return w;
    // Trim at a word boundary, never mid-word.
    const cut = w.slice(0, 19);
    return cut.slice(0, Math.max(cut.lastIndexOf("-"), 1)).replace(/-$/, "");
  };
  const tail = Array.from({ length: 4 }, () => "abcdefghjkmnpqrstuvwxyz23456789"[Math.floor(random() * 31)]).join("");
  return [word(item), word(area), tail].filter(Boolean).join("-");
}

export interface GroupSuggestion {
  supplier: Supplier;
  product: Product & { bulkPrice: string; bulkMin: number };
  /** Naira the requester would save on their own quantity. */
  savings: string;
}

/** A bulk offer the requester could start a group for (their quantity alone is below the minimum). */
export function suggestGroupStart(request: PurchaseRequest, products: Product[], suppliers: Supplier[], matches: (p: Product) => boolean): GroupSuggestion | null {
  const byId = new Map(suppliers.map((s) => [s.id, s]));
  let best: GroupSuggestion | null = null;
  for (const product of products) {
    if (!hasBulkOffer(product) || !matches(product)) continue;
    if (request.quantity >= product.bulkMin) continue;
    const supplier = byId.get(product.supplierId);
    if (!supplier?.walletAddress) continue;
    const savings = fromKobo((toKobo(product.unitPrice) - toKobo(product.bulkPrice)) * BigInt(request.quantity));
    if (!best || toKobo(savings) > toKobo(best.savings)) best = { supplier, product, savings };
  }
  return best;
}
