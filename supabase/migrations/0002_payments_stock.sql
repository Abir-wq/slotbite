-- SlotBite migration 2: payments, demo data, stock and goods receipts.
-- Run after 0001_init.sql (Supabase: SQL Editor -> paste -> Run).

------------------------------------------------------------------------
-- Demo menu (must match apps/api/src/config.ts; order_items references it)
------------------------------------------------------------------------
insert into menu_items (id, name, price_cents, vat_rate, category) values
  ('burger', 'Crispy Chicken Burger', 890, 7, 'main'),
  ('wrap',   'Chicken Wrap',          790, 7, 'main'),
  ('wings',  'Hot Wings (6)',         750, 7, 'main'),
  ('fries',  'Fries',                 350, 7, 'side'),
  ('slaw',   'Coleslaw',              290, 7, 'side'),
  ('cola',   'Cola 0.33l',            290, 19, 'drink'),
  ('water',  'Still Water 0.5l',      250, 19, 'drink')
on conflict (id) do update
  set name = excluded.name, price_cents = excluded.price_cents,
      vat_rate = excluded.vat_rate, category = excluded.category;

------------------------------------------------------------------------
-- Unpaid orders must not block a slot forever.
-- An order that is still 'pending_payment' after 15 minutes no longer counts
-- towards capacity, and book_order cancels such orders for the slot first.
------------------------------------------------------------------------
create or replace function book_order(
  p_slot_start timestamptz,
  p_total_cents integer,
  p_capacity integer,
  p_lines jsonb
) returns table (order_id uuid, qr_token text)
language plpgsql
as $$
declare
  v_booked integer;
  v_order orders%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_slot_start::text, 0));

  update orders set status = 'cancelled'
  where slot_start = p_slot_start
    and status = 'pending_payment'
    and created_at < now() - interval '15 minutes';

  select count(*) into v_booked
  from orders
  where slot_start = p_slot_start
    and status <> 'cancelled';

  if v_booked >= p_capacity then
    raise exception 'SLOT_FULL' using errcode = 'P0001';
  end if;

  insert into orders (slot_start, total_cents)
  values (p_slot_start, p_total_cents)
  returning * into v_order;

  insert into order_items (order_id, item_id, qty, unit_cents)
  select v_order.id, l->>'item_id', (l->>'qty')::int, (l->>'unit_cents')::int
  from jsonb_array_elements(p_lines) as l;

  return query select v_order.id, v_order.qr_token;
end;
$$;

------------------------------------------------------------------------
-- Stock: ingredients in whole units (pieces or grams), recipes per menu item,
-- goods receipts with an optional delivery-note photo.
------------------------------------------------------------------------
create table if not exists stock_items (
  id         text primary key,
  name       text not null,
  unit       text not null check (unit in ('pcs', 'g', 'ml')),
  qty        integer not null default 0,           -- may go negative: shows a shortage
  min_qty    integer not null default 0 check (min_qty >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists recipe_items (
  menu_item_id  text not null references menu_items (id) on delete cascade,
  stock_item_id text not null references stock_items (id) on delete cascade,
  qty           integer not null check (qty > 0),  -- per one menu item
  primary key (menu_item_id, stock_item_id)
);

create table if not exists goods_receipts (
  id          uuid primary key default gen_random_uuid(),
  supplier    text not null,
  photo_path  text,                                -- path in the 'delivery-notes' storage bucket
  created_at  timestamptz not null default now()
);

create table if not exists goods_receipt_lines (
  receipt_id    uuid not null references goods_receipts (id) on delete cascade,
  stock_item_id text not null references stock_items (id),
  qty           integer not null check (qty > 0),
  primary key (receipt_id, stock_item_id)
);

alter table stock_items enable row level security;
alter table recipe_items enable row level security;
alter table goods_receipts enable row level security;
alter table goods_receipt_lines enable row level security;

insert into stock_items (id, name, unit, qty, min_qty) values
  ('bun',      'Burger buns',       'pcs',  40,   20),
  ('chicken',  'Chicken fillets',   'pcs',  60,   30),
  ('wings',    'Chicken wings',     'pcs',  120,  60),
  ('tortilla', 'Tortillas',         'pcs',  30,   15),
  ('potato',   'Fries (frozen)',    'g',    10000, 5000),
  ('cabbage',  'Coleslaw mix',      'g',    3000, 1500),
  ('cola',     'Cola 0.33l',        'pcs',  48,   24),
  ('water',    'Still water 0.5l',  'pcs',  48,   24)
on conflict (id) do nothing;

insert into recipe_items (menu_item_id, stock_item_id, qty) values
  ('burger', 'bun', 1), ('burger', 'chicken', 1),
  ('wrap', 'tortilla', 1), ('wrap', 'chicken', 1),
  ('wings', 'wings', 6),
  ('fries', 'potato', 150),
  ('slaw', 'cabbage', 120),
  ('cola', 'cola', 1),
  ('water', 'water', 1)
on conflict do nothing;

------------------------------------------------------------------------
-- Payment confirmed by Stripe: mark the order paid and take the
-- ingredients out of stock, in one transaction. Safe to call twice
-- (Stripe can send the same webhook more than once).
------------------------------------------------------------------------
create or replace function mark_paid(p_payment_id text) returns text
language plpgsql
as $$
declare
  v_order orders%rowtype;
begin
  select * into v_order from orders where stripe_payment_id = p_payment_id for update;
  if not found then return 'not_found'; end if;
  if v_order.status in ('paid', 'picked_up') then return 'already_paid'; end if;

  -- A late payment for an expired order still counts: the guest paid.
  update orders set status = 'paid' where id = v_order.id;

  update stock_items s
  set qty = s.qty - used.total, updated_at = now()
  from (
    select r.stock_item_id, sum(oi.qty * r.qty)::int as total
    from order_items oi
    join recipe_items r on r.menu_item_id = oi.item_id
    where oi.order_id = v_order.id
    group by r.stock_item_id
  ) used
  where s.id = used.stock_item_id;

  return 'ok';
end;
$$;

-- Payment failed or was cancelled: free the place in the slot.
create or replace function cancel_unpaid(p_payment_id text) returns text
language plpgsql
as $$
begin
  update orders set status = 'cancelled'
  where stripe_payment_id = p_payment_id and status = 'pending_payment';
  return case when found then 'ok' else 'not_changed' end;
end;
$$;

-- Goods receipt: record the delivery and add it to stock, in one transaction.
create or replace function receive_goods(p_supplier text, p_photo_path text, p_lines jsonb)
returns uuid
language plpgsql
as $$
declare
  v_id uuid;
begin
  insert into goods_receipts (supplier, photo_path) values (p_supplier, p_photo_path)
  returning id into v_id;

  insert into goods_receipt_lines (receipt_id, stock_item_id, qty)
  select v_id, l->>'stock_item_id', (l->>'qty')::int
  from jsonb_array_elements(p_lines) as l;

  update stock_items s
  set qty = s.qty + (l->>'qty')::int, updated_at = now()
  from jsonb_array_elements(p_lines) as l
  where s.id = l->>'stock_item_id';

  return v_id;
end;
$$;

------------------------------------------------------------------------
-- Private storage bucket for delivery-note photos (only the API's service key can read/write).
------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('delivery-notes', 'delivery-notes', false)
on conflict (id) do nothing;
