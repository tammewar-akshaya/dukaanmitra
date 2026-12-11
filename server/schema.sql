-- DukaanMitra PostgreSQL / Supabase Schema
-- Run this in Supabase SQL Editor. All tables have RLS enabled with NO public policies.
-- Only the backend connects using SUPABASE_SERVICE_ROLE_KEY.

create extension if not exists pgcrypto;

-- 1. Shop owners
create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null unique,
  password_hash text not null,
  google_email text,
  google_refresh_token text,
  created_at timestamptz not null default now()
);

-- Safe idempotent migration for existing databases
alter table public.users add column if not exists google_email text;
alter table public.users add column if not exists google_refresh_token text;

-- 2. Shop inventory
create table if not exists public.inventory (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  name text not null,
  qty numeric(12, 3) not null default 0 check (qty >= 0),
  unit text not null default 'pcs',
  reorder_level numeric(12, 3) not null default 5 check (reorder_level >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_inventory_user_id on public.inventory(user_id);
create unique index if not exists idx_inventory_user_name_unique
  on public.inventory(user_id, lower(trim(name)));

-- 3. Shop suppliers
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  name text not null,
  email text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_suppliers_user_id on public.suppliers(user_id);

-- Optional linked supplier on inventory items for automatic reorder lookup
alter table public.inventory add column if not exists supplier_id uuid references public.suppliers(id) on delete set null;

-- 4. Agent runs
create table if not exists public.runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  goal text,
  input_type text not null check (input_type in ('image', 'pdf', 'audio', 'text')),
  extracted jsonb not null default '{}'::jsonb,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'waiting_for_user', 'waiting_for_approval', 'completed', 'failed')),
  pending_question text,
  result text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_runs_user_created on public.runs(user_id, created_at desc);

-- 5. Trace steps (plan, tool calls, retries, questions, answers, errors)
create table if not exists public.steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.runs(id) on delete cascade,
  kind text not null check (kind in ('plan', 'tool', 'retry', 'question', 'answer', 'error', 'summary')),
  tool text,
  input jsonb,
  observation jsonb,
  status text not null default 'done' check (status in ('running', 'done', 'retrying', 'failed', 'waiting')),
  created_at timestamptz not null default now()
);

create index if not exists idx_steps_run_created on public.steps(run_id, created_at asc);

-- 6. Pending approval actions (stock_update, supplier_order)
create table if not exists public.actions (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.runs(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  type text not null check (type in ('stock_update', 'supplier_order', 'sale')),
  payload jsonb not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'approved', 'sent', 'failed', 'unknown', 'rejected')),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_actions_run_id on public.actions(run_id);
create index if not exists idx_actions_user_status on public.actions(user_id, status);

-- Enable RLS on all tables with NO public policies (backend uses service_role key only)
alter table public.users enable row level security;
alter table public.inventory enable row level security;
alter table public.suppliers enable row level security;
alter table public.runs enable row level security;
alter table public.steps enable row level security;
alter table public.actions enable row level security;

revoke all on public.users, public.inventory, public.suppliers, public.runs, public.steps, public.actions from anon, authenticated;

-- Atomic stock update function: all items succeed or none do.
create or replace function public.apply_stock_update(
  p_user_id uuid,
  p_items jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_item jsonb;
  v_inv_id uuid;
  v_name text;
  v_unit text;
  v_qty numeric;
  v_existing record;
  v_results jsonb := '[]'::jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Stock update requires a non-empty items array';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_inv_id := nullif(v_item->>'inventoryId', '')::uuid;
    v_name := trim(coalesce(v_item->>'name', ''));
    v_unit := coalesce(nullif(trim(v_item->>'unit'), ''), 'pcs');
    v_qty := (v_item->>'qty')::numeric;

    if v_qty is null or v_qty <= 0 then
      raise exception 'Invalid quantity for item "%": must be > 0', v_name;
    end if;

    if v_inv_id is not null then
      select id, name, qty, unit into v_existing
      from public.inventory
      where id = v_inv_id and user_id = p_user_id
      for update;

      if not found then
        raise exception 'Inventory item % not found for user', v_inv_id;
      end if;
    else
      if v_name = '' then
        raise exception 'Item name is required when inventoryId is omitted';
      end if;

      select id, name, qty, unit into v_existing
      from public.inventory
      where user_id = p_user_id and lower(trim(name)) = lower(v_name)
      for update;
    end if;

    if found then
      update public.inventory
      set qty = qty + v_qty,
          updated_at = now()
      where id = v_existing.id and user_id = p_user_id;

      v_results := v_results || jsonb_build_object(
        'inventoryId', v_existing.id,
        'name', v_existing.name,
        'previousQty', v_existing.qty,
        'addedQty', v_qty,
        'newQty', v_existing.qty + v_qty,
        'unit', v_existing.unit
      );
    else
      insert into public.inventory (user_id, name, qty, unit, reorder_level)
      values (p_user_id, v_name, v_qty, v_unit, 5)
      returning id, name, qty, unit into v_existing;

      v_results := v_results || jsonb_build_object(
        'inventoryId', v_existing.id,
        'name', v_existing.name,
        'previousQty', 0,
        'addedQty', v_qty,
        'newQty', v_existing.qty,
        'unit', v_existing.unit
      );
    end if;
  end loop;

  return v_results;
end;
$$;

revoke all on function public.apply_stock_update(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.apply_stock_update(uuid, jsonb) to service_role;

-- Atomic sale function: reduces all sold items or none, never allowing stock below 0.
create or replace function public.apply_sale(
  p_user_id uuid,
  p_items jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_item jsonb;
  v_inv_id uuid;
  v_name text;
  v_qty numeric;
  v_existing record;
  v_new_qty numeric;
  v_results jsonb := '[]'::jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Sale requires a non-empty items array';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_inv_id := nullif(v_item->>'inventoryId', '')::uuid;
    v_name := trim(coalesce(v_item->>'name', ''));
    v_qty := (v_item->>'qty')::numeric;

    if v_qty is null or v_qty <= 0 then
      raise exception 'Invalid sold quantity for item "%": must be > 0', v_name;
    end if;

    if v_inv_id is not null then
      select id, name, qty, unit, reorder_level into v_existing
      from public.inventory
      where id = v_inv_id and user_id = p_user_id
      for update;
    else
      if v_name = '' then
        raise exception 'Item name is required when inventoryId is omitted';
      end if;

      select id, name, qty, unit, reorder_level into v_existing
      from public.inventory
      where user_id = p_user_id and lower(trim(name)) = lower(v_name)
      for update;
    end if;

    if not found then
      raise exception 'Item "%" not found in inventory', coalesce(nullif(v_name, ''), v_inv_id::text);
    end if;

    v_new_qty := v_existing.qty - v_qty;
    if v_new_qty < 0 then
      raise exception 'Insufficient stock for "%": have % %, tried to sell %', v_existing.name, v_existing.qty, v_existing.unit, v_qty;
    end if;

    update public.inventory
    set qty = v_new_qty,
        updated_at = now()
    where id = v_existing.id and user_id = p_user_id;

    v_results := v_results || jsonb_build_object(
      'inventoryId', v_existing.id,
      'name', v_existing.name,
      'previousQty', v_existing.qty,
      'soldQty', v_qty,
      'newQty', v_new_qty,
      'unit', v_existing.unit,
      'reorderLevel', v_existing.reorder_level,
      'isLow', (v_new_qty <= v_existing.reorder_level)
    );
  end loop;

  return v_results;
end;
$$;

revoke all on function public.apply_sale(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.apply_sale(uuid, jsonb) to service_role;
