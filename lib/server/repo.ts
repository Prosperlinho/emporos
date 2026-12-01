// Server-side data access. Every write is validated here and scoped to the signed-in user;
// this replaces database row-level security.
import "server-only";
import { getAddress, isAddress } from "viem";
import { z } from "zod";
import { isNaira } from "../money.ts";
import type { PricePoint } from "../prices.ts";
import { itemMatchScore, MIN_MATCH } from "../ranking.ts";
import { groupSlug, groupStatus, hasBulkOffer, type GroupSummary, type PledgeStatus } from "../groups.ts";
import type { Business, DeliveryChat, DeliveryMessage, DeliveryParticipant, Order, Product, Supplier } from "../types.ts";
import { db, type DbRow } from "./db.ts";
import { HttpError, type SessionUser } from "./session.ts";

const naira = z.string().trim().refine(isNaira, "must be a naira amount with at most 2 decimals");
const address = z.string().trim().refine((v) => isAddress(v), "must be a valid wallet address").transform((v) => getAddress(v));
const optionalAddress = z.union([z.literal(""), address]);

const RulesSchema = z.object({
  maxPerOrder: naira,
  periodCap: naira,
  period: z.enum(["daily", "weekly"]),
  requireApprovedSupplier: z.boolean(),
  approvedSupplierIds: z.array(z.string().max(80)).max(500),
});

const AgentSchema = z.object({
  provider: z.enum(["local-session-key", "altana"]),
  address,
  spendCap: naira,
  spent: naira,
  allowlist: z.array(address).max(500),
  createdAt: z.string().max(40),
  expiresAt: z.string().max(40),
  revokedAt: z.string().max(40).optional(),
  sessionPublicKey: z.string().regex(/^0x[0-9a-fA-F]{2,600}$/).optional(),
  period: z.enum(["day", "week"]).optional(),
  grantTx: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional(),
});

const BusinessSchema = z.object({
  name: z.string().trim().min(1).max(120),
  location: z.string().trim().max(120),
  ownerWallet: address.optional(),
  altanaWallet: address.optional(),
  agentId: z.string().regex(/^\d{1,78}$/).optional(),
  agentRegistrationTx: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional(),
  agentRegistry: address.optional(),
  listed: z.boolean().optional(),
  rulesSavedAt: z.string().max(40).optional(),
  watches: z.array(z.object({ item: z.string().trim().min(1).max(120), target: naira, createdAt: z.string().max(40) })).max(30).optional(),
  rules: RulesSchema,
  agent: AgentSchema.optional(),
});

const SupplierSchema = z.object({
  name: z.string().trim().min(1).max(120),
  location: z.string().trim().max(120),
  walletAddress: optionalAddress,
  currency: z.enum(["cNGN", "USDT"]),
  contact: z.string().trim().max(160).optional(),
});

const ProductSchema = z.object({
  supplierId: z.string().uuid(),
  name: z.string().trim().min(1).max(160),
  unit: z.string().trim().min(1).max(40),
  unitPrice: naira,
  deliveryFee: naira,
  stock: z.number().int().min(0).max(100_000_000),
  deliveryDays: z.number().int().min(0).max(365),
  deliveryAreas: z.array(z.string().trim().min(1).max(60)).min(1).max(50),
  bulkPrice: naira.optional(),
  bulkMin: z.number().int().min(2).max(10_000_000).optional(),
});

const ORDER_STATUSES = ["quoted", "awaiting_approval", "paying", "paid", "delivered", "failed", "cancelled"] as const;
// Orders are stored as a JSON document; validate the fields the server relies on and cap the size.
const OrderSchema = z.looseObject({
  status: z.enum(ORDER_STATUSES),
  amount: naira,
  request: z.looseObject({}),
  chosen: z.looseObject({}),
  alternatives: z.array(z.unknown()).max(200),
  reasons: z.array(z.string().max(500)).max(50),
  ruleCheck: z.object({ withinRules: z.boolean(), violations: z.array(z.string().max(300)).max(20) }),
});
const OrderPatchSchema = z.strictObject({
  status: z.enum(ORDER_STATUSES).optional(),
  paymentTxHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional(),
  paidBy: z.enum(["agent", "owner"]).optional(),
  payer: z.string().max(80).optional(),
  fx: z.looseObject({}).optional(),
  error: z.string().max(1000).optional(),
  simulated: z.boolean().optional(),
  paidAt: z.string().max(40).optional(),
  deliveredAt: z.string().max(40).optional(),
  groupId: z.string().uuid().optional(),
  escrow: z.strictObject({
    contract: address,
    orderKey: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
    releaseAt: z.string().max(40),
    status: z.enum(["locked", "released", "refunded", "disputed"]),
    buyer: address,
    releaseTxHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional(),
  }).optional(),
});

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new HttpError(400, result.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "));
  }
  return result.data;
}

// Strip undefined so stored JSON matches the optional-field types.
function clean<T extends object>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/* Mapping ------------------------------------------------------------------- */

const toSupplier = (r: DbRow): Supplier => ({
  id: r.id as string,
  name: r.name as string,
  location: r.location as string,
  walletAddress: r.wallet_address as Supplier["walletAddress"],
  currency: r.currency as Supplier["currency"],
  verified: r.verified as boolean,
  ...(r.contact ? { contact: r.contact as string } : {}),
  ...(r.owner_id ? { ownerId: r.owner_id as string } : {}),
});

const toProduct = (r: DbRow): Product => ({
  id: r.id as string,
  supplierId: r.supplier_id as string,
  name: r.name as string,
  unit: r.unit as string,
  unitPrice: r.unit_price as string,
  deliveryFee: r.delivery_fee as string,
  stock: r.stock as number,
  deliveryDays: r.delivery_days as number,
  deliveryAreas: (r.delivery_areas as string[] | null) ?? [],
  updatedAt: new Date(r.updated_at as string).toISOString(),
  ...(r.bulk_price ? { bulkPrice: r.bulk_price as string } : {}),
  ...(r.bulk_min ? { bulkMin: Number(r.bulk_min) } : {}),
});

const toOrder = (r: DbRow): Order => ({
  ...(r.doc as Omit<Order, "id" | "businessId" | "createdAt" | "status">),
  id: r.id as string,
  businessId: r.business_id as string,
  createdAt: new Date(r.created_at as string).toISOString(),
  status: r.status as Order["status"],
});

/* Business ------------------------------------------------------------------ */

async function businessRow(user: SessionUser): Promise<DbRow | null> {
  const sql = await db();
  const [row] = await sql`select id, doc from businesses where owner_id = ${user.id}`;
  return row ?? null;
}

export async function getBusiness(user: SessionUser): Promise<Business | null> {
  const row = await businessRow(user);
  return row ? { ...(row.doc as Omit<Business, "id">), id: row.id as string } : null;
}

export async function saveBusiness(user: SessionUser, input: unknown): Promise<Business> {
  const data = clean({ ...parse(BusinessSchema, input), defaultCurrency: "cNGN" as const });
  const sql = await db();
  const [row] = await sql`
    insert into businesses (owner_id, doc) values (${user.id}, ${JSON.stringify(data)}::jsonb)
    on conflict (owner_id) do update set doc = excluded.doc, updated_at = now()
    returning id, doc`;
  if (!row) throw new HttpError(500, "Could not save the business.");
  return { ...(row.doc as Omit<Business, "id">), id: row.id as string };
}

async function requireBusinessId(user: SessionUser): Promise<string> {
  const row = await businessRow(user);
  if (!row) throw new HttpError(400, "Set up your business profile first.");
  return row.id as string;
}

/* Suppliers ----------------------------------------------------------------- */

export async function listSuppliers(): Promise<Supplier[]> {
  const sql = await db();
  return (await sql`select * from suppliers order by name`).map(toSupplier);
}

export async function listMySuppliers(user: SessionUser): Promise<Supplier[]> {
  const sql = await db();
  return (await sql`select * from suppliers where owner_id = ${user.id} order by name`).map(toSupplier);
}

async function assertCanEditSupplier(user: SessionUser, supplierId: string): Promise<void> {
  const sql = await db();
  const [row] = await sql`select owner_id from suppliers where id = ${supplierId}`;
  if (!row) throw new HttpError(404, "Supplier not found.");
  if (row.owner_id !== user.id && !user.isAdmin) throw new HttpError(403, "You can only edit suppliers you manage.");
}

export async function createSupplier(user: SessionUser, input: unknown): Promise<Supplier> {
  const s = parse(SupplierSchema, input);
  const sql = await db();
  const [row] = await sql`
    insert into suppliers (owner_id, name, location, wallet_address, currency, contact)
    values (${user.id}, ${s.name}, ${s.location}, ${s.walletAddress}, ${s.currency}, ${s.contact ?? null})
    returning *`;
  if (!row) throw new HttpError(500, "Could not save the supplier.");
  return toSupplier(row);
}

export async function updateSupplier(user: SessionUser, id: string, input: unknown): Promise<Supplier> {
  await assertCanEditSupplier(user, id);
  const s = parse(SupplierSchema, input);
  const sql = await db();
  const [row] = await sql`
    update suppliers set name = ${s.name}, location = ${s.location}, wallet_address = ${s.walletAddress},
      currency = ${s.currency}, contact = ${s.contact ?? null}
    where id = ${id} returning *`;
  if (!row) throw new HttpError(404, "Supplier not found.");
  return toSupplier(row);
}

export async function deleteSupplier(user: SessionUser, id: string): Promise<void> {
  await assertCanEditSupplier(user, id);
  const sql = await db();
  await sql`delete from suppliers where id = ${id}`;
}

export async function setSupplierVerified(user: SessionUser, id: string, verified: boolean): Promise<Supplier> {
  if (!user.isAdmin) throw new HttpError(403, "Only admins can verify suppliers.");
  const sql = await db();
  const [row] = await sql`update suppliers set verified = ${verified} where id = ${id} returning *`;
  if (!row) throw new HttpError(404, "Supplier not found.");
  return toSupplier(row);
}

/* Products ------------------------------------------------------------------ */

export async function listProducts(supplierId?: string): Promise<Product[]> {
  const sql = await db();
  const rows = supplierId
    ? await sql`select * from products where supplier_id = ${supplierId} order by updated_at desc`
    : await sql`select * from products order by updated_at desc`;
  return rows.map(toProduct);
}

export async function saveProduct(user: SessionUser, id: string | null, input: unknown): Promise<Product> {
  const p = parse(ProductSchema, input);
  await assertCanEditSupplier(user, p.supplierId);
  const sql = await db();
  let previousPrice: string | null = null;
  if (id) {
    const [existing] = await sql`select supplier_id, unit_price from products where id = ${id}`;
    if (!existing) throw new HttpError(404, "Product not found.");
    await assertCanEditSupplier(user, existing.supplier_id as string);
    previousPrice = existing.unit_price as string;
  }
  const [row] = id
    ? await sql`
        update products set supplier_id = ${p.supplierId}, name = ${p.name}, unit = ${p.unit}, unit_price = ${p.unitPrice},
          delivery_fee = ${p.deliveryFee}, stock = ${p.stock}, delivery_days = ${p.deliveryDays},
          delivery_areas = ${p.deliveryAreas}, bulk_price = ${p.bulkPrice ?? null}, bulk_min = ${p.bulkMin ?? null}, updated_at = now()
        where id = ${id} returning *`
    : await sql`
        insert into products (supplier_id, name, unit, unit_price, delivery_fee, stock, delivery_days, delivery_areas, bulk_price, bulk_min)
        values (${p.supplierId}, ${p.name}, ${p.unit}, ${p.unitPrice}, ${p.deliveryFee}, ${p.stock}, ${p.deliveryDays}, ${p.deliveryAreas}, ${p.bulkPrice ?? null}, ${p.bulkMin ?? null})
        returning *`;
  if (!row) throw new HttpError(500, "Could not save the product.");
  // Price watch: record every new listing and every price change.
  if (previousPrice !== p.unitPrice) {
    await sql`insert into price_history (product_id, unit_price) values (${row.id}, ${p.unitPrice})`;
  }
  return toProduct(row);
}

/** Price history for every listed product matching `item` (falls back to the current price). */
export async function priceHistoryFor(item: string, days = 30): Promise<{ history: PricePoint[] }> {
  const products = (await listProducts()).filter((p) => itemMatchScore(item, p.name) >= MIN_MATCH);
  if (products.length === 0) return { history: [] };
  const ids = products.map((p) => p.id);
  const sql = await db();
  const rows = await sql`
    select product_id, unit_price, recorded_at from price_history
    where product_id = any(${ids}) and recorded_at > now() - make_interval(days => ${days + 60})
    order by recorded_at`;
  const history: PricePoint[] = rows.map((r) => ({
    productId: r.product_id as string,
    unitPrice: r.unit_price as string,
    at: new Date(r.recorded_at as string).toISOString(),
  }));
  // Products listed before price history existed: start from their current price.
  const seen = new Set(history.map((h) => h.productId));
  for (const p of products) if (!seen.has(p.id)) history.push({ productId: p.id, unitPrice: p.unitPrice, at: p.updatedAt });
  return { history };
}

export async function deleteProduct(user: SessionUser, id: string): Promise<void> {
  const sql = await db();
  const [existing] = await sql`select supplier_id from products where id = ${id}`;
  if (!existing) return;
  await assertCanEditSupplier(user, existing.supplier_id as string);
  await sql`delete from products where id = ${id}`;
}

/* Orders -------------------------------------------------------------------- */

export async function listOrders(user: SessionUser): Promise<Order[]> {
  const businessId = await requireBusinessId(user);
  const sql = await db();
  return (await sql`select * from orders where business_id = ${businessId} order by created_at desc limit 500`).map(toOrder);
}

async function orderRow(user: SessionUser, id: string): Promise<DbRow> {
  const businessId = await requireBusinessId(user);
  const sql = await db();
  const [row] = await sql`select * from orders where id = ${id} and business_id = ${businessId}`;
  if (!row) throw new HttpError(404, "Order not found.");
  return row;
}

export async function getOrder(user: SessionUser, id: string): Promise<Order> {
  return toOrder(await orderRow(user, id));
}

export async function createOrder(user: SessionUser, input: unknown): Promise<Order> {
  const order = parse(OrderSchema, input);
  const doc = JSON.stringify(order);
  if (doc.length > 200_000) throw new HttpError(413, "Order is too large.");
  const businessId = await requireBusinessId(user);
  const sql = await db();
  const [row] = await sql`
    insert into orders (business_id, status, doc) values (${businessId}, ${order.status}, ${doc}::jsonb) returning *`;
  if (!row) throw new HttpError(500, "Could not save the order.");
  return toOrder(row);
}

export async function updateOrder(user: SessionUser, id: string, input: unknown): Promise<Order> {
  const patch = parse(OrderPatchSchema, input);
  const current = toOrder(await orderRow(user, id));
  const next = { ...current, ...patch };
  const { id: _id, businessId: _b, createdAt: _c, status, ...doc } = next;
  const sql = await db();
  const [row] = await sql`
    update orders set status = ${status}, doc = ${JSON.stringify(doc)}::jsonb where id = ${id} returning *`;
  if (!row) throw new HttpError(404, "Order not found.");
  return toOrder(row);
}

/* Delivery chat -------------------------------------------------------------- */

const DeliveryMessageSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

type DeliveryChatContext = Omit<DeliveryChat, "messages">;

async function deliveryChatContext(user: SessionUser, id: string): Promise<DeliveryChatContext> {
  const sql = await db();
  const [row] = await sql`
    select o.id, o.status, o.doc, b.doc as buyer, s.name as supplier_name
    from orders o
    join businesses b on b.id = o.business_id
    left join suppliers s on s.id::text = o.doc->'chosen'->>'supplierId'
    where o.id = ${id} and (b.owner_id = ${user.id} or s.owner_id = ${user.id})`;
  if (!row) throw new HttpError(404, "Order not found.");
  const order = row.doc as Order;
  if (row.status !== "paid" || order.escrow?.status === "refunded") {
    throw new HttpError(409, "Chat is only available while delivery is in progress.");
  }
  return {
    orderId: row.id as string,
    item: order.chosen.itemName,
    quantity: order.request.quantity,
    deliveryArea: order.request.deliveryArea,
    buyerName: (row.buyer as Business).name,
    supplierName: (row.supplier_name as string | null) ?? order.chosen.supplierName,
  };
}

function toDeliveryMessage(row: DbRow, context: DeliveryChatContext): DeliveryMessage {
  const senderRole = row.sender_role as DeliveryParticipant;
  return {
    id: row.id as string,
    senderRole,
    senderName: senderRole === "buyer" ? context.buyerName : context.supplierName,
    body: row.body as string,
    createdAt: new Date(row.created_at as string).toISOString(),
  };
}

export async function getDeliveryChat(user: SessionUser, id: string): Promise<DeliveryChat> {
  const context = await deliveryChatContext(user, id);
  const sql = await db();
  const rows = await sql`
    select m.id, m.sender_role, m.body, m.created_at
    from order_messages m
    join orders o on o.id = m.order_id
    join businesses b on b.id = o.business_id
    left join suppliers s on s.id::text = o.doc->'chosen'->>'supplierId'
    where o.id = ${id} and o.status = 'paid'
      and o.doc->'escrow'->>'status' is distinct from 'refunded'
      and (b.owner_id = ${user.id} or s.owner_id = ${user.id})
    order by m.created_at desc
    limit 200`;
  return {
    ...context,
    messages: rows.reverse().map((row) => toDeliveryMessage(row, context)),
  };
}

export async function sendDeliveryMessage(user: SessionUser, id: string, input: unknown): Promise<DeliveryMessage> {
  const { body } = parse(DeliveryMessageSchema, input);
  const context = await deliveryChatContext(user, id);
  const sql = await db();
  const [row] = await sql`
    insert into order_messages (order_id, sender_id, sender_role, body)
    select o.id, ${user.id},
      case when b.owner_id = ${user.id} then 'buyer' else 'supplier' end,
      ${body}
    from orders o
    join businesses b on b.id = o.business_id
    left join suppliers s on s.id::text = o.doc->'chosen'->>'supplierId'
    where o.id = ${id} and o.status = 'paid'
      and o.doc->'escrow'->>'status' is distinct from 'refunded'
      and (b.owner_id = ${user.id} or s.owner_id = ${user.id})
    returning id, sender_role, body, created_at`;
  if (!row) {
    await deliveryChatContext(user, id);
    throw new HttpError(409, "Could not send this message. Refresh the chat and try again.");
  }
  return toDeliveryMessage(row, context);
}

/* Public agent directory ----------------------------------------------------- */

export interface PublicAgent {
  businessId: string;
  name: string;
  location: string;
  agentId: string;
  registrationTx?: string;
  /** The wallet the agent pays from, if it has an active agent wallet. */
  agentWallet?: string;
  walletType?: "altana" | "session-key";
  active: boolean;
  listedSince: string;
}

/** Opted-in businesses with an ERC-8004 agent ID. Only public, non-sensitive fields. */
export async function listPublicAgents(): Promise<PublicAgent[]> {
  const sql = await db();
  const rows = await sql`
    select id, doc, updated_at from businesses
    where doc->>'listed' = 'true' and doc ? 'agentId'
    order by updated_at desc
    limit 500`;
  const now = Date.now();
  return rows.map((r) => {
    const doc = r.doc as Business;
    const agent = doc.agent;
    const active = Boolean(agent && !agent.revokedAt && new Date(agent.expiresAt).getTime() > now);
    return {
      businessId: r.id as string,
      name: doc.name,
      location: doc.location,
      agentId: doc.agentId!,
      ...(doc.agentRegistrationTx ? { registrationTx: doc.agentRegistrationTx } : {}),
      ...(agent && active ? { agentWallet: agent.address, walletType: agent.provider === "altana" ? "altana" as const : "session-key" as const } : {}),
      active,
      listedSince: new Date(r.updated_at as string).toISOString(),
    };
  });
}

/** The registered agent whose owner or agent wallet is `wallet` (for the ERC-8004 document). */
export async function findAgentByWallet(wallet: string): Promise<{ agentId: string; registry?: string; name: string; location: string } | null> {
  const sql = await db();
  const w = wallet.toLowerCase();
  const [row] = await sql`
    select doc from businesses
    where doc ? 'agentId' and (
      lower(doc->>'ownerWallet') = ${w} or lower(doc->>'altanaWallet') = ${w} or lower(doc->'agent'->>'address') = ${w}
    )
    order by updated_at desc limit 1`;
  if (!row) return null;
  const doc = row.doc as Business;
  return { agentId: doc.agentId!, ...(doc.agentRegistry ? { registry: doc.agentRegistry } : {}), name: doc.name, location: doc.location };
}

/* Supplier view of pay-on-delivery orders ------------------------------------- */

export interface IncomingPayment {
  orderId: string;
  createdAt: string;
  shopName: string;
  shopArea: string;
  item: string;
  quantity: number;
  amount: string;
  deliveryArea: string;
  deliveryDays: number;
  supplierWallet: string;
  escrow: NonNullable<Order["escrow"]>;
  status: Order["status"];
  delivered: boolean;
}

/** Escrowed orders paying any supplier the user manages. Only what the supplier needs to deliver. */
export async function listIncomingPayments(user: SessionUser): Promise<IncomingPayment[]> {
  const sql = await db();
  const wallets = (await sql`select wallet_address from suppliers where owner_id = ${user.id} and wallet_address <> ''`)
    .map((r) => (r.wallet_address as string).toLowerCase());
  if (wallets.length === 0) return [];
  const rows = await sql`
    select o.id, o.created_at, o.status, o.doc, b.doc as shop
    from orders o join businesses b on b.id = o.business_id
    where o.doc ? 'escrow' and lower(o.doc->'chosen'->>'supplierWallet') = any(${wallets})
    order by o.created_at desc limit 200`;
  return rows.map((r) => {
    const doc = r.doc as Order;
    const shop = r.shop as Business;
    return {
      orderId: r.id as string,
      createdAt: new Date(r.created_at as string).toISOString(),
      shopName: shop.name,
      shopArea: shop.location,
      item: doc.chosen.itemName,
      quantity: doc.request.quantity,
      amount: doc.amount,
      deliveryArea: doc.request.deliveryArea,
      deliveryDays: doc.chosen.deliveryDays,
      supplierWallet: doc.chosen.supplierWallet,
      escrow: doc.escrow!,
      status: r.status as Order["status"],
      delivered: r.status === "delivered",
    };
  });
}

/* Buy together: group orders --------------------------------------------------- */

const GroupStart = z.object({
  productId: z.string().uuid(),
  quantity: z.number().int().positive().max(10_000_000),
  deliveryArea: z.string().trim().min(1).max(80),
  closesInDays: z.number().int().min(1).max(14),
});
const GroupJoin = z.object({
  quantity: z.number().int().positive().max(10_000_000),
  deliveryArea: z.string().trim().min(1).max(80),
});
const NO_BUSINESS = "00000000-0000-0000-0000-000000000000";

async function maybeBusinessId(user: SessionUser | null): Promise<string | null> {
  if (!user) return null;
  const row = await businessRow(user);
  return row ? (row.id as string) : null;
}

// $1 = the viewing shop's business id (for "mine"); further params are per query.
const GROUP_SELECT = `
  select g.id, g.slug, g.product_id, g.bulk_price, g.normal_price, g.target, g.area, g.closes_at, g.filled_at,
         p.name as item, p.unit, p.delivery_fee, p.delivery_days, p.supplier_id,
         s.name as supplier_name, s.wallet_address, s.verified,
         coalesce(sum(m.quantity) filter (where m.status <> 'dropped'), 0) as pledged,
         count(m.business_id) filter (where m.status <> 'dropped') as members,
         max(m.quantity) filter (where m.business_id = $1 and m.status <> 'dropped') as my_qty,
         max(m.status) filter (where m.business_id = $1 and m.status <> 'dropped') as my_status,
         max(m.order_id::text) filter (where m.business_id = $1) as my_order,
         max(m.delivery_area) filter (where m.business_id = $1) as my_area
  from groups g
  join products p on p.id = g.product_id
  join suppliers s on s.id = p.supplier_id
  left join group_members m on m.group_id = g.id`;

function toGroup(r: DbRow): GroupSummary {
  const pledged = Number(r.pledged);
  const target = Number(r.target);
  const closesAt = new Date(r.closes_at as string).toISOString();
  return {
    id: r.id as string,
    slug: r.slug as string,
    productId: r.product_id as string,
    supplierId: r.supplier_id as string,
    supplierName: r.supplier_name as string,
    supplierWallet: r.wallet_address as string,
    supplierVerified: Boolean(r.verified),
    item: r.item as string,
    unit: r.unit as string,
    bulkPrice: r.bulk_price as string,
    normalPrice: r.normal_price as string,
    deliveryFee: r.delivery_fee as string,
    deliveryDays: Number(r.delivery_days),
    target,
    pledged,
    members: Number(r.members),
    area: r.area as string,
    closesAt,
    status: groupStatus(Boolean(r.filled_at), pledged, target, closesAt),
    ...(r.my_qty
      ? {
          mine: {
            quantity: Number(r.my_qty),
            status: r.my_status as PledgeStatus,
            deliveryArea: (r.my_area as string) ?? "",
            ...(r.my_order ? { orderId: r.my_order as string } : {}),
          },
        }
      : {}),
  };
}

/** Open groups, plus recent groups the shop belongs to. Newest first. */
export async function listGroups(user: SessionUser | null): Promise<GroupSummary[]> {
  const businessId = await maybeBusinessId(user);
  const sql = await db();
  const rows = await sql.query(
    `${GROUP_SELECT}
     where g.closes_at > now() - interval '7 days'
     group by g.id, p.id, s.id
     order by g.created_at desc limit 100`,
    [businessId ?? NO_BUSINESS],
  );
  return rows.map(toGroup).filter((g) => g.status === "open" || g.mine);
}

export async function getGroup(user: SessionUser | null, slugOrId: string): Promise<GroupSummary | null> {
  const businessId = await maybeBusinessId(user);
  const sql = await db();
  const isId = /^[0-9a-f-]{36}$/i.test(slugOrId);
  const rows = await sql.query(
    `${GROUP_SELECT}
     where ${isId ? "g.id = $2::uuid" : "g.slug = $2"}
     group by g.id, p.id, s.id`,
    [businessId ?? NO_BUSINESS, slugOrId],
  );
  return rows[0] ? toGroup(rows[0]) : null;
}

async function refreshFilled(groupId: string): Promise<void> {
  const sql = await db();
  await sql`
    update groups g set filled_at = now()
    where g.id = ${groupId} and g.filled_at is null
      and (select coalesce(sum(quantity), 0) from group_members where group_id = g.id and status <> 'dropped') >= g.target`;
}

export async function startGroup(user: SessionUser, input: unknown): Promise<GroupSummary> {
  const g = parse(GroupStart, input);
  const businessId = await requireBusinessId(user);
  const sql = await db();
  const [product] = await sql`select * from products where id = ${g.productId}`;
  if (!product) throw new HttpError(404, "Product not found.");
  const p = toProduct(product);
  if (!hasBulkOffer(p)) throw new HttpError(400, "This supplier doesn't offer a bulk price for this item.");
  if (g.quantity > p.stock) throw new HttpError(400, `Only ${p.stock} in stock.`);
  let id: string | null = null;
  for (let attempt = 0; attempt < 4 && !id; attempt++) {
    const [row] = await sql`
      insert into groups (slug, product_id, bulk_price, normal_price, target, area, closes_at, created_by)
      values (${groupSlug(p.name, g.deliveryArea)}, ${p.id}, ${p.bulkPrice}, ${p.unitPrice}, ${p.bulkMin}, ${g.deliveryArea},
              now() + make_interval(days => ${g.closesInDays}), ${businessId})
      on conflict (slug) do nothing returning id`;
    id = (row?.id as string | undefined) ?? null;
  }
  if (!id) throw new HttpError(500, "Couldn't start the group. Try again.");
  await sql`insert into group_members (group_id, business_id, quantity, delivery_area) values (${id}, ${businessId}, ${g.quantity}, ${g.deliveryArea})`;
  await refreshFilled(id);
  return (await getGroup(user, id))!;
}

export async function joinGroup(user: SessionUser, groupId: string, input: unknown): Promise<GroupSummary> {
  const j = parse(GroupJoin, input);
  const businessId = await requireBusinessId(user);
  const group = await getGroup(user, groupId);
  if (!group) throw new HttpError(404, "Group not found.");
  if (group.status !== "open") throw new HttpError(400, group.status === "filled" ? "This group is already full." : "This group has closed.");
  const sql = await db();
  const [stock] = await sql`select stock from products where id = ${group.productId}`;
  const others = group.pledged - (group.mine?.quantity ?? 0);
  if (stock && others + j.quantity > Number(stock.stock)) {
    throw new HttpError(400, `The supplier only has ${Math.max(0, Number(stock.stock) - others)} left for this group.`);
  }
  await sql`
    insert into group_members (group_id, business_id, quantity, delivery_area) values (${groupId}, ${businessId}, ${j.quantity}, ${j.deliveryArea})
    on conflict (group_id, business_id) do update set quantity = excluded.quantity, delivery_area = excluded.delivery_area, status = 'pledged'`;
  await refreshFilled(groupId);
  return (await getGroup(user, groupId))!;
}

export async function leaveGroup(user: SessionUser, groupId: string): Promise<void> {
  const businessId = await requireBusinessId(user);
  const group = await getGroup(user, groupId);
  if (!group) return;
  if (group.mine?.status === "charged") throw new HttpError(400, "You've already paid your share. Cancel it from the order instead.");
  const sql = await db();
  await sql`update group_members set status = 'dropped' where group_id = ${groupId} and business_id = ${businessId}`;
}

/** Record that the shop has paid (locked) its share as order `orderId`. */
export async function markGroupCharged(user: SessionUser, groupId: string, input: unknown): Promise<void> {
  const { orderId } = parse(z.object({ orderId: z.string().uuid() }), input);
  const businessId = await requireBusinessId(user);
  const sql = await db();
  const [order] = await sql`select id from orders where id = ${orderId} and business_id = ${businessId}`;
  if (!order) throw new HttpError(404, "Order not found.");
  await sql`update group_members set status = 'charged', order_id = ${orderId} where group_id = ${groupId} and business_id = ${businessId}`;
}

/** Groups for products sold by suppliers this user manages. */
export async function listSupplierGroups(user: SessionUser): Promise<GroupSummary[]> {
  const sql = await db();
  const rows = await sql.query(
    `${GROUP_SELECT}
     where s.owner_id = $2 and g.closes_at > now() - interval '14 days'
     group by g.id, p.id, s.id
     order by g.created_at desc limit 100`,
    [NO_BUSINESS, user.id],
  );
  return rows.map(toGroup);
}
