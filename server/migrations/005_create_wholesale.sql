-- Wholesale order management: customers, orders (with auto invoice numbers),
-- payments recorded separately, and a basic change history.
-- Run this once in the Supabase SQL editor. Safe to re-run.
--
-- Balances are maintained by the database itself (triggers below), so an
-- order's paidAmount/dueAmount and every customer's outstanding balance are
-- always recalculated when orders or payments change.

-- ---------------------------------------------------------------------------
-- Customers (phone number is the unique identifier; stored digits-only)
-- ---------------------------------------------------------------------------
create table if not exists public.wiz_wholesale_customer (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  name text not null,
  "businessName" text,
  phone text not null,
  city text,
  address text,
  notes text
);

create unique index if not exists wiz_wholesale_customer_phone_key
  on public.wiz_wholesale_customer (phone);

-- ---------------------------------------------------------------------------
-- Orders. Order and invoice numbers come from sequences, so they are unique
-- and never reused. All amounts are NPR.
-- ---------------------------------------------------------------------------
create sequence if not exists public.wiz_wholesale_order_number_seq;
create sequence if not exists public.wiz_wholesale_invoice_number_seq;

create table if not exists public.wiz_wholesale_order (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  "orderNumber" text not null
    default ('WO-' || lpad(nextval('public.wiz_wholesale_order_number_seq')::text, 5, '0')),
  "invoiceNumber" text not null
    default ('INV-' || lpad(nextval('public.wiz_wholesale_invoice_number_seq')::text, 5, '0')),
  "customerId" bigint not null references public.wiz_wholesale_customer (id) on delete restrict,
  "orderDate" date not null default current_date,
  -- [{ "brand", "size", "quantity", "rate", "lineTotal", "photoUrl", "photoPath", "photoBucket" }]
  items jsonb not null default '[]'::jsonb,
  "totalQuantity" integer not null default 0,
  "grandTotal" numeric not null default 0,
  -- Maintained by triggers from wiz_wholesale_payment; never written by the app.
  "paidAmount" numeric not null default 0,
  "dueAmount" numeric not null default 0,
  status text not null default 'active',
  "cancelledAt" timestamptz,
  "cancelReason" text,
  notes text
);

alter table public.wiz_wholesale_order
  drop constraint if exists wiz_wholesale_order_status_check;

alter table public.wiz_wholesale_order
  add constraint wiz_wholesale_order_status_check
  check (status in ('active', 'cancelled'));

create unique index if not exists wiz_wholesale_order_number_key
  on public.wiz_wholesale_order ("orderNumber");

create unique index if not exists wiz_wholesale_order_invoice_number_key
  on public.wiz_wholesale_order ("invoiceNumber");

create index if not exists wiz_wholesale_order_customer_idx
  on public.wiz_wholesale_order ("customerId", "orderDate" desc);

create index if not exists wiz_wholesale_order_date_idx
  on public.wiz_wholesale_order ("orderDate" desc, id desc);

-- ---------------------------------------------------------------------------
-- Payments: recorded separately from orders; many per order.
-- ---------------------------------------------------------------------------
create table if not exists public.wiz_wholesale_payment (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  "orderId" bigint not null references public.wiz_wholesale_order (id) on delete restrict,
  "customerId" bigint not null references public.wiz_wholesale_customer (id) on delete restrict,
  amount numeric not null check (amount > 0),
  "paymentDate" date not null default current_date,
  method text not null default 'cash',
  reference text,
  note text
);

create index if not exists wiz_wholesale_payment_order_idx
  on public.wiz_wholesale_payment ("orderId");

create index if not exists wiz_wholesale_payment_customer_idx
  on public.wiz_wholesale_payment ("customerId", "paymentDate" desc);

create index if not exists wiz_wholesale_payment_date_idx
  on public.wiz_wholesale_payment ("paymentDate" desc, id desc);

-- ---------------------------------------------------------------------------
-- Change history (who/what changed; admin console has a single shared login,
-- so entries record the action and the before/after values).
-- ---------------------------------------------------------------------------
create table if not exists public.wiz_wholesale_history (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  "entityType" text not null check ("entityType" in ('customer', 'order', 'payment')),
  "entityId" bigint not null,
  "customerId" bigint,
  "orderId" bigint,
  action text not null,
  summary text not null,
  changes jsonb
);

create index if not exists wiz_wholesale_history_customer_idx
  on public.wiz_wholesale_history ("customerId", created_at desc);

create index if not exists wiz_wholesale_history_order_idx
  on public.wiz_wholesale_history ("orderId", created_at desc);

-- ---------------------------------------------------------------------------
-- Balance maintenance
-- ---------------------------------------------------------------------------
create or replace function public.wiz_wholesale_refresh_order_balance(target_order_id bigint)
returns void
language sql
as $$
  update public.wiz_wholesale_order o
  set "paidAmount" = coalesce(p.total, 0),
      "dueAmount" = case
        when o.status = 'cancelled' then 0
        else greatest(o."grandTotal" - coalesce(p.total, 0), 0)
      end
  from (
    select sum(amount) as total
    from public.wiz_wholesale_payment
    where "orderId" = target_order_id
  ) p
  where o.id = target_order_id;
$$;

create or replace function public.wiz_wholesale_payment_changed()
returns trigger
language plpgsql
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.wiz_wholesale_refresh_order_balance(old."orderId");
  end if;

  if tg_op in ('INSERT', 'UPDATE') then
    perform public.wiz_wholesale_refresh_order_balance(new."orderId");
  end if;

  return null;
end;
$$;

drop trigger if exists wiz_wholesale_payment_balance on public.wiz_wholesale_payment;
create trigger wiz_wholesale_payment_balance
  after insert or update or delete on public.wiz_wholesale_payment
  for each row execute function public.wiz_wholesale_payment_changed();

-- Keeps dueAmount right when the order total or status changes.
create or replace function public.wiz_wholesale_order_set_due()
returns trigger
language plpgsql
as $$
begin
  new."dueAmount" := case
    when new.status = 'cancelled' then 0
    else greatest(new."grandTotal" - new."paidAmount", 0)
  end;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists wiz_wholesale_order_due on public.wiz_wholesale_order;
create trigger wiz_wholesale_order_due
  before insert or update on public.wiz_wholesale_order
  for each row execute function public.wiz_wholesale_order_set_due();

-- ---------------------------------------------------------------------------
-- Customer list with live totals (outstanding = sum of dues on active orders).
-- ---------------------------------------------------------------------------
create or replace view public.wiz_wholesale_customer_summary as
select
  c.*,
  coalesce(o.order_count, 0)::integer as "orderCount",
  coalesce(o.billed, 0) as "totalBilled",
  coalesce(o.paid, 0) as "totalPaid",
  coalesce(o.due, 0) as "outstanding",
  o.last_order_date as "lastOrderDate"
from public.wiz_wholesale_customer c
left join (
  select
    "customerId",
    count(*) filter (where status = 'active') as order_count,
    sum("grandTotal") filter (where status = 'active') as billed,
    sum("paidAmount") as paid,
    sum("dueAmount") as due,
    max("orderDate") filter (where status = 'active') as last_order_date
  from public.wiz_wholesale_order
  group by "customerId"
) o on o."customerId" = c.id;
