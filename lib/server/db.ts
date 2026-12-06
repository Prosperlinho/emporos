// Postgres (Neon, via Vercel Marketplace). Tables are created on first use, so connecting the
// database in Vercel is the only setup step. Every statement is idempotent.
import "server-only";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || "";
export const dbConfigured = Boolean(url);

const NAIRA = `'^(0|[1-9][0-9]*)(\\.[0-9]{1,2})?$'`;

const SCHEMA = [
  `create extension if not exists pgcrypto`,
  `create table if not exists users (
     id uuid primary key default gen_random_uuid(),
     email text unique,
     wallet text unique,
     account_type text not null default 'buyer' check (account_type in ('buyer', 'supplier')),
     created_at timestamptz not null default now()
   )`,
  `alter table users add column if not exists account_type text not null default 'buyer'`,
  `create table if not exists businesses (
     id uuid primary key default gen_random_uuid(),
     owner_id uuid not null unique references users (id) on delete cascade,
     doc jsonb not null,
     updated_at timestamptz not null default now()
   )`,
  `create table if not exists agent_id_sponsor_claims (
     business_id uuid primary key references businesses (id) on delete cascade,
     user_id uuid not null unique references users (id) on delete cascade,
     recipient text not null check (recipient ~ '^0x[0-9a-fA-F]{40}$'),
     amount_wei numeric(78, 0) not null default 0 check (amount_wei >= 0),
     status text not null check (status in ('pending', 'confirmed', 'failed')),
     transaction_hash text,
     created_at timestamptz not null default now(),
     updated_at timestamptz not null default now()
   )`,
  `create table if not exists suppliers (
     id uuid primary key default gen_random_uuid(),
     owner_id uuid references users (id) on delete set null,
     name text not null check (length(name) between 1 and 120),
     location text not null default '',
     wallet_address text not null default '' check (wallet_address = '' or wallet_address ~ '^0x[0-9a-fA-F]{40}$'),
     currency text not null default 'cNGN' check (currency in ('cNGN', 'USDT')),
     verified boolean not null default false,
     contact text,
     created_at timestamptz not null default now()
   )`,
  `create table if not exists products (
     id uuid primary key default gen_random_uuid(),
     supplier_id uuid not null references suppliers (id) on delete cascade,
     name text not null check (length(name) between 1 and 160),
     unit text not null default 'unit',
     unit_price text not null check (unit_price ~ ${NAIRA}),
     delivery_fee text not null default '0' check (delivery_fee ~ ${NAIRA}),
     stock integer not null check (stock >= 0),
     delivery_days integer not null check (delivery_days >= 0),
     delivery_areas text[] not null default '{}',
     updated_at timestamptz not null default now()
   )`,
  `create index if not exists products_supplier_idx on products (supplier_id)`,
  `create table if not exists orders (
     id uuid primary key default gen_random_uuid(),
     business_id uuid not null references businesses (id) on delete cascade,
     status text not null,
     doc jsonb not null,
     created_at timestamptz not null default now()
   )`,
  `create index if not exists orders_business_idx on orders (business_id, created_at desc)`,
  `create table if not exists order_messages (
     id uuid primary key default gen_random_uuid(),
     order_id uuid not null references orders (id) on delete cascade,
     sender_id uuid not null references users (id) on delete cascade,
     sender_role text not null check (sender_role in ('buyer', 'supplier')),
     body text not null check (length(body) between 1 and 2000),
     created_at timestamptz not null default now()
   )`,
  `create index if not exists order_messages_order_idx on order_messages (order_id, created_at)`,
  `create table if not exists email_codes (
     email text primary key,
     code_hash text not null,
     attempts integer not null default 0,
     expires_at timestamptz not null,
     sent_at timestamptz not null default now()
   )`,
  `create table if not exists passkeys (
     id text primary key,
     user_id uuid not null references users (id) on delete cascade,
     public_key text not null,
     counter bigint not null default 0,
     transports text[] not null default '{}',
     created_at timestamptz not null default now(),
     last_used_at timestamptz
   )`,
  `create index if not exists passkeys_user_idx on passkeys (user_id)`,
  `create table if not exists price_history (
     product_id uuid not null references products (id) on delete cascade,
     unit_price text not null,
     recorded_at timestamptz not null default now()
   )`,
  `create index if not exists price_history_idx on price_history (product_id, recorded_at)`,
  `alter table products add column if not exists bulk_price text`,
  `alter table products add column if not exists bulk_min integer`,
  `create table if not exists groups (
     id uuid primary key default gen_random_uuid(),
     slug text not null unique,
     product_id uuid not null references products (id) on delete cascade,
     bulk_price text not null,
     normal_price text not null,
     target integer not null check (target > 1),
     area text not null,
     closes_at timestamptz not null,
     filled_at timestamptz,
     created_by uuid not null references businesses (id) on delete cascade,
     created_at timestamptz not null default now()
   )`,
  `create table if not exists group_members (
     group_id uuid not null references groups (id) on delete cascade,
     business_id uuid not null references businesses (id) on delete cascade,
     quantity integer not null check (quantity > 0),
     delivery_area text not null,
     status text not null default 'pledged' check (status in ('pledged', 'charged', 'dropped')),
     order_id uuid,
     created_at timestamptz not null default now(),
     primary key (group_id, business_id)
   )`,
];

let client: NeonQueryFunction<false, false> | null = null;
let ready: Promise<void> | null = null;

async function migrate(sql: NeonQueryFunction<false, false>): Promise<void> {
  for (const statement of SCHEMA) await sql.query(statement);
}

/** A ready-to-use query function. Throws if no database is connected. */
export async function db(): Promise<NeonQueryFunction<false, false>> {
  if (!url) throw new Error("No database connected. Add Neon Postgres to the project in Vercel (Storage tab).");
  client ??= neon(url);
  ready ??= migrate(client).catch((error) => {
    ready = null;
    throw error;
  });
  await ready;
  return client;
}

export type DbRow = Record<string, unknown>;
