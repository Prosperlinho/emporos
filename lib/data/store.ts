import type { IncomingPayment } from "../server/repo.ts";
import type { GroupSummary } from "../groups.ts";
import type { PriceTrend } from "../prices.ts";
import type { Business, DeliveryChat, DeliveryMessage, DeliveryParticipant, Order, Product, Supplier } from "../types.ts";

export type { IncomingPayment };

export type StoreMode = "demo" | "live";

export interface Store {
  mode: StoreMode;
  getBusiness(): Promise<Business | null>;
  saveBusiness(business: Omit<Business, "id"> & { id?: string }): Promise<Business>;

  listSuppliers(): Promise<Supplier[]>;
  /** Suppliers the current user manages from the supplier portal. */
  listMySuppliers(): Promise<Supplier[]>;
  /** Pay-on-delivery orders paying the suppliers this user manages. */
  listIncomingPayments(): Promise<IncomingPayment[]>;
  saveSupplier(supplier: Omit<Supplier, "id" | "verified"> & { id?: string }): Promise<Supplier>;
  deleteSupplier(id: string): Promise<void>;
  /** Admins only in live mode. */
  setSupplierVerified(id: string, verified: boolean): Promise<Supplier>;

  listProducts(supplierId?: string): Promise<Product[]>;
  saveProduct(product: Omit<Product, "id" | "updatedAt"> & { id?: string }): Promise<Product>;
  deleteProduct(id: string): Promise<void>;

  listOrders(): Promise<Order[]>;
  /** Daily best price for an item over the last 30 days. */
  priceTrend(item: string): Promise<PriceTrend | null>;

  /** Buy together. */
  listGroups(): Promise<GroupSummary[]>;
  getGroup(slugOrId: string): Promise<GroupSummary | null>;
  startGroup(input: { productId: string; quantity: number; deliveryArea: string; closesInDays: number }): Promise<GroupSummary>;
  joinGroup(id: string, input: { quantity: number; deliveryArea: string }): Promise<GroupSummary>;
  leaveGroup(id: string): Promise<void>;
  markGroupCharged(id: string, orderId: string): Promise<void>;
  listSupplierGroups(): Promise<GroupSummary[]>;
  getOrder(id: string): Promise<Order | null>;
  createOrder(order: Omit<Order, "id" | "createdAt" | "businessId">): Promise<Order>;
  updateOrder(id: string, patch: Partial<Order>): Promise<Order>;
  getDeliveryChat(orderId: string): Promise<DeliveryChat | null>;
  sendDeliveryMessage(orderId: string, body: string, actorRole: DeliveryParticipant): Promise<DeliveryMessage>;
}

export function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}
