-- SlotBite initial schema (Supabase / Postgres)
-- Money is stored as integer cents. Times are stored as timestamptz (UTC).

create extension if not exists pgcrypto;

create table menu_items (
  id           text primary key,
  name         text not null,
  price_cents  integer not null check (price_cents >= 0),
  vat_rate     smallint not null check (vat_rate in (7, 19)),
  category     text not null check (category in ('main', 'side', 'drink')),
  active       boolean not null default true
);

create type order_status as enum ('pending_payment', 'paid', 'picked_up', 'cancelled');

create table orders (
  id                 uuid primary key default gen_random_uuid(),
  slot_start         timestamptz not null,
  status             order_status not null default 'pending_payment',
  total_cents        integer not null check (total_cents >= 0),
  stripe_payment_id  text unique,
  qr_token           text not null unique default encode(gen_random_bytes(16), 'hex'),
  created_at         timestamptz not null default now(),
  picked_up_at       timestamptz
);
create index orders_slot_start_idx on orders (slot_start) where status <> 'cancelled';

create table order_items (
  order_id    uuid not null references orders (id) on delete cascade,
  item_id     text not null references menu_items (id),
  qty         integer not null check (qty between 1 and 50),
  unit_cents  integer not null check (unit_cents >= 0),
  primary key (order_id, item_id)
);

-- Create an order without ever overbooking a slot.
-- The advisory lock serialises bookings for the SAME slot, so two customers
-- clicking "pay" at the same moment cannot both get the last place.
-- Bookings for different slots do not block each other.
create or replace function book_order(
  p_slot_start timestamptz,
  p_total_cents integer,
  p_capacity integer,
  p_lines jsonb  -- [{ "item_id": "burger", "qty": 2, "unit_cents": 890 }, ...]
) returns table (order_id uuid, qr_token text)
language plpgsql
as $$
declare
  v_booked integer;
  v_order orders%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_slot_start::text, 0));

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

-- Staff check-in by scanning the QR code.
create or replace function check_in(p_token text) returns text
language plpgsql
as $$
declare
  v_order orders%rowtype;
begin
  select * into v_order from orders where qr_token = p_token for update;
  if not found then return 'not_found'; end if;
  if v_order.status = 'picked_up' then return 'already_checked_in'; end if;
  if v_order.status <> 'paid' then return 'not_paid'; end if;
  update orders set status = 'picked_up', picked_up_at = now() where id = v_order.id;
  return 'ok';
end;
$$;

-- Row Level Security: the API talks to the database with the service role key,
-- so we lock tables down for anonymous clients.
alter table menu_items enable row level security;
alter table orders enable row level security;
alter table order_items enable row level security;
create policy "menu is public" on menu_items for select using (active);
