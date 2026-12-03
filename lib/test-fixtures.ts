import { DEFAULT_RULES } from "./rules.ts";
import type { GroupSummary } from "./groups.ts";
import type { Business, Product, Supplier } from "./types.ts";

const wallet = (digit: string) => `0x${digit.repeat(40)}` as `0x${string}`;
const now = "2026-11-22T00:00:00.000Z";

export const TEST_SUPPLIERS: Supplier[] = [
  { id: "test-sup-ada", name: "Ada Grains", location: "Lagos", walletAddress: wallet("1"), currency: "cNGN", verified: true },
  { id: "test-sup-okon", name: "Okon Wholesale", location: "Lagos", walletAddress: wallet("2"), currency: "cNGN", verified: true },
  { id: "test-sup-sahel", name: "Sahel Foods", location: "Kano", walletAddress: wallet("3"), currency: "cNGN", verified: false },
  { id: "test-sup-delta", name: "Delta Provisions", location: "Port Harcourt", walletAddress: wallet("4"), currency: "cNGN", verified: true },
];

export const TEST_PRODUCTS: Product[] = [
  { id: "test-p-ada-rice", supplierId: "test-sup-ada", name: "Long grain parboiled rice 50kg bag", unit: "50kg bag", unitPrice: "36500", deliveryFee: "15000", stock: 400, bulkPrice: "34000", bulkMin: 200, deliveryDays: 2, deliveryAreas: ["Lagos", "Ogun"], updatedAt: now },
  { id: "test-p-okon-rice", supplierId: "test-sup-okon", name: "Parboiled rice 50kg bag", unit: "50kg bag", unitPrice: "35800", deliveryFee: "40000", stock: 60, deliveryDays: 4, deliveryAreas: ["Lagos"], updatedAt: now },
  { id: "test-p-sahel-rice", supplierId: "test-sup-sahel", name: "Local rice 50kg bag", unit: "50kg bag", unitPrice: "32000", deliveryFee: "90000", stock: 300, deliveryDays: 7, deliveryAreas: ["nationwide"], updatedAt: now },
  { id: "test-p-delta-rice", supplierId: "test-sup-delta", name: "Premium rice 50kg bag", unit: "50kg bag", unitPrice: "38000", deliveryFee: "20000", stock: 40, deliveryDays: 3, deliveryAreas: ["Port Harcourt", "Lagos"], updatedAt: now },
  { id: "test-p-ada-beans", supplierId: "test-sup-ada", name: "Honey beans 50kg bag", unit: "50kg bag", unitPrice: "52000", deliveryFee: "15000", stock: 45, deliveryDays: 2, deliveryAreas: ["Lagos"], updatedAt: now },
  { id: "test-p-okon-oil", supplierId: "test-sup-okon", name: "Groundnut oil 25 litre jerrycan", unit: "25L jerrycan", unitPrice: "48000", deliveryFee: "10000", stock: 300, bulkPrice: "45000", bulkMin: 100, deliveryDays: 1, deliveryAreas: ["Lagos"], updatedAt: now },
  { id: "test-p-sahel-oil", supplierId: "test-sup-sahel", name: "Groundnut oil 25 litre jerrycan", unit: "25L jerrycan", unitPrice: "44000", deliveryFee: "60000", stock: 200, deliveryDays: 6, deliveryAreas: ["nationwide"], updatedAt: now },
  { id: "test-p-delta-noodles", supplierId: "test-sup-delta", name: "Instant noodles carton (40 packs)", unit: "carton", unitPrice: "9800", deliveryFee: "8000", stock: 500, deliveryDays: 2, deliveryAreas: ["Port Harcourt", "Lagos"], updatedAt: now },
  { id: "test-p-okon-noodles", supplierId: "test-sup-okon", name: "Instant noodles carton (40 packs)", unit: "carton", unitPrice: "10200", deliveryFee: "5000", stock: 150, deliveryDays: 1, deliveryAreas: ["Lagos"], updatedAt: now },
  { id: "test-p-ada-sugar", supplierId: "test-sup-ada", name: "Granulated sugar 50kg bag", unit: "50kg bag", unitPrice: "61000", deliveryFee: "15000", stock: 30, deliveryDays: 2, deliveryAreas: ["Lagos"], updatedAt: now },
];

export function testBusiness(): Business {
  return {
    id: "test-business",
    name: "Test Shop",
    location: "Lagos",
    defaultCurrency: "cNGN",
    rules: { ...DEFAULT_RULES, maxPerOrder: "2500000", periodCap: "5000000", approvedSupplierIds: ["test-sup-ada", "test-sup-okon"] },
  };
}

export function testGroups(now = Date.now()): GroupSummary[] {
  const product = TEST_PRODUCTS.find((p) => p.id === "test-p-ada-rice")!;
  const supplier = TEST_SUPPLIERS.find((s) => s.id === product.supplierId)!;
  return [{
    id: "test-group-rice",
    slug: "rice-lagos-test",
    productId: product.id,
    supplierId: supplier.id,
    supplierName: supplier.name,
    supplierWallet: supplier.walletAddress,
    supplierVerified: supplier.verified,
    item: product.name,
    unit: product.unit,
    bulkPrice: product.bulkPrice!,
    normalPrice: product.unitPrice,
    deliveryFee: product.deliveryFee,
    deliveryDays: product.deliveryDays,
    target: product.bulkMin!,
    pledged: 160,
    members: 4,
    area: "Lagos",
    closesAt: new Date(now + 3 * 86_400_000).toISOString(),
    status: "open",
  }];
}
