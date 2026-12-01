// Browser-only demo store seeded with fictional suppliers. Everything stays in localStorage.
import { bestPriceSeries } from "../prices.ts";
import { itemMatchScore, MIN_MATCH } from "../ranking.ts";
import { DEMO_PRODUCTS, DEMO_SUPPLIERS, demoBusiness, demoGroups, demoPastOrders, demoPriceHistory } from "../seed.ts";
import { groupSlug, groupStatus, hasBulkOffer, type GroupSummary } from "../groups.ts";
import type { Business, DeliveryChat, DeliveryMessage, DeliveryParticipant, Order, Product, Supplier } from "../types.ts";
import { newId, type Store } from "./store.ts";

const KEY = "emporos.demo.v4";

interface DemoState {
  business: Business;
  suppliers: Supplier[];
  products: Product[];
  orders: Order[];
  groups: GroupSummary[];
  deliveryMessages: Record<string, DeliveryMessage[]>;
}

function load(): DemoState {
  const raw = localStorage.getItem(KEY);
  if (raw) {
    try {
      const state = JSON.parse(raw) as DemoState;
      if (!state.deliveryMessages) {
        state.deliveryMessages = {};
        save(state);
      }
      return state;
    } catch {
      // fall through to a fresh seed
    }
  }
  const fresh: DemoState = { business: demoBusiness(), suppliers: DEMO_SUPPLIERS, products: DEMO_PRODUCTS, orders: demoPastOrders(), groups: demoGroups(), deliveryMessages: {} };
  save(fresh);
  return fresh;
}

function save(state: DemoState): void {
  localStorage.setItem(KEY, JSON.stringify(state));
}

function mutate<T>(fn: (state: DemoState) => T): T {
  const state = load();
  const result = fn(state);
  save(state);
  return result;
}

function refresh(g: GroupSummary): GroupSummary {
  const mine = g.mine && g.mine.status === "dropped" ? undefined : g.mine;
  const { mine: _old, ...rest } = g;
  return { ...rest, ...(mine ? { mine } : {}), status: groupStatus(g.status === "filled", g.pledged, g.target, g.closesAt) };
}

export function resetDemo(): void {
  localStorage.removeItem(KEY);
}

export const demoStore: Store = {
  mode: "demo",
  async getBusiness() {
    return load().business;
  },
  async saveBusiness(business) {
    return mutate((state) => (state.business = { ...business, id: state.business.id }));
  },
  async listSuppliers() {
    return load().suppliers;
  },
  async listMySuppliers() {
    return load().suppliers;
  },
  async listIncomingPayments() {
    const state = load();
    return state.orders
      .filter((o) => o.escrow)
      .map((o) => ({
        orderId: o.id,
        createdAt: o.createdAt,
        shopName: state.business.name,
        shopArea: state.business.location,
        item: o.chosen.itemName,
        quantity: o.request.quantity,
        amount: o.amount,
        deliveryArea: o.request.deliveryArea,
        deliveryDays: o.chosen.deliveryDays,
        supplierWallet: o.chosen.supplierWallet,
        escrow: o.escrow!,
        status: o.status,
        delivered: o.status === "delivered",
      }));
  },
  async saveSupplier(input) {
    return mutate((state) => {
      const existing = input.id ? state.suppliers.find((s) => s.id === input.id) : undefined;
      const supplier: Supplier = { ...input, id: existing?.id ?? newId("sup"), verified: existing?.verified ?? false };
      state.suppliers = existing ? state.suppliers.map((s) => (s.id === supplier.id ? supplier : s)) : [...state.suppliers, supplier];
      return supplier;
    });
  },
  async deleteSupplier(id) {
    mutate((state) => {
      state.suppliers = state.suppliers.filter((s) => s.id !== id);
      state.products = state.products.filter((p) => p.supplierId !== id);
    });
  },
  async setSupplierVerified(id, verified) {
    return mutate((state) => {
      const supplier = state.suppliers.find((s) => s.id === id);
      if (!supplier) throw new Error("Supplier not found.");
      supplier.verified = verified;
      return supplier;
    });
  },
  async listProducts(supplierId) {
    const products = load().products;
    return supplierId ? products.filter((p) => p.supplierId === supplierId) : products;
  },
  async saveProduct(input) {
    return mutate((state) => {
      const product: Product = { ...input, id: input.id ?? newId("prd"), updatedAt: new Date().toISOString() };
      const exists = state.products.some((p) => p.id === product.id);
      state.products = exists ? state.products.map((p) => (p.id === product.id ? product : p)) : [...state.products, product];
      return product;
    });
  },
  async deleteProduct(id) {
    mutate((state) => {
      state.products = state.products.filter((p) => p.id !== id);
    });
  },
  async priceTrend(item) {
    const ids = new Set(load().products.filter((p) => itemMatchScore(item, p.name) >= MIN_MATCH).map((p) => p.id));
    return bestPriceSeries(item.replace(/\s*\(.*\)$/, ""), demoPriceHistory().filter((h) => ids.has(h.productId)));
  },
  async listGroups() {
    return load().groups.map(refresh).filter((g) => g.status === "open" || g.mine);
  },
  async getGroup(slugOrId) {
    const g = load().groups.find((x) => x.id === slugOrId || x.slug === slugOrId);
    return g ? refresh(g) : null;
  },
  async startGroup(input) {
    return mutate((state) => {
      const product = state.products.find((p) => p.id === input.productId);
      const supplier = product && state.suppliers.find((s) => s.id === product.supplierId);
      if (!product || !supplier || !hasBulkOffer(product)) throw new Error("This supplier doesn't offer a bulk price for this item.");
      const group: GroupSummary = {
        id: newId("grp"),
        slug: groupSlug(product.name, input.deliveryArea),
        productId: product.id,
        supplierId: supplier.id,
        supplierName: supplier.name,
        supplierWallet: supplier.walletAddress,
        supplierVerified: supplier.verified,
        item: product.name,
        unit: product.unit,
        bulkPrice: product.bulkPrice,
        normalPrice: product.unitPrice,
        deliveryFee: product.deliveryFee,
        deliveryDays: product.deliveryDays,
        target: product.bulkMin,
        pledged: input.quantity,
        members: 1,
        area: input.deliveryArea,
        closesAt: new Date(Date.now() + input.closesInDays * 86_400_000).toISOString(),
        status: "open",
        mine: { quantity: input.quantity, status: "pledged", deliveryArea: input.deliveryArea },
      };
      state.groups.unshift(group);
      return refresh(group);
    });
  },
  async joinGroup(id, input) {
    return mutate((state) => {
      const g = state.groups.find((x) => x.id === id);
      if (!g) throw new Error("Group not found.");
      if (refresh(g).status !== "open") throw new Error("This group has closed.");
      const before = g.mine && g.mine.status !== "dropped" ? g.mine.quantity : 0;
      g.pledged += input.quantity - before;
      if (!before) g.members += 1;
      g.mine = { quantity: input.quantity, status: "pledged", deliveryArea: input.deliveryArea };
      return refresh(g);
    });
  },
  async leaveGroup(id) {
    mutate((state) => {
      const g = state.groups.find((x) => x.id === id);
      if (!g?.mine || g.mine.status === "dropped") return;
      g.pledged -= g.mine.quantity;
      g.members -= 1;
      g.mine = { ...g.mine, status: "dropped" };
    });
  },
  async markGroupCharged(id, orderId) {
    mutate((state) => {
      const g = state.groups.find((x) => x.id === id);
      if (g?.mine) g.mine = { ...g.mine, status: "charged", orderId };
    });
  },
  async listSupplierGroups() {
    return load().groups.map(refresh);
  },
  async listOrders() {
    return [...load().orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
  async getOrder(id) {
    return load().orders.find((o) => o.id === id) ?? null;
  },
  async createOrder(input) {
    return mutate((state) => {
      const order: Order = { ...input, id: newId("ord"), createdAt: new Date().toISOString(), businessId: state.business.id };
      state.orders.push(order);
      return order;
    });
  },
  async updateOrder(id, patch) {
    return mutate((state) => {
      const index = state.orders.findIndex((o) => o.id === id);
      if (index < 0) throw new Error("Order not found.");
      const updated = { ...state.orders[index]!, ...patch, id };
      state.orders[index] = updated;
      return updated;
    });
  },
  async getDeliveryChat(orderId) {
    const state = load();
    const order = state.orders.find((candidate) => candidate.id === orderId);
    if (!order) return null;
    if (order.status !== "paid" || order.escrow?.status === "refunded") {
      throw new Error("Chat is only available while delivery is in progress.");
    }
    return {
      orderId,
      item: order.chosen.itemName,
      quantity: order.request.quantity,
      deliveryArea: order.request.deliveryArea,
      buyerName: state.business.name,
      supplierName: order.chosen.supplierName,
      messages: state.deliveryMessages[orderId] ?? [],
    };
  },
  async sendDeliveryMessage(orderId, body, actorRole: DeliveryParticipant) {
    return mutate((state) => {
      const order = state.orders.find((candidate) => candidate.id === orderId);
      if (!order) throw new Error("Order not found.");
      if (order.status !== "paid" || order.escrow?.status === "refunded") {
        throw new Error("Chat is only available while delivery is in progress.");
      }
      const message: DeliveryMessage = {
        id: newId("msg"),
        senderRole: actorRole,
        senderName: actorRole === "buyer" ? state.business.name : order.chosen.supplierName,
        body,
        createdAt: new Date().toISOString(),
      };
      state.deliveryMessages[orderId] = [...(state.deliveryMessages[orderId] ?? []), message];
      return message;
    });
  },
};
