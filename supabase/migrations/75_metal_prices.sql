-- ============================================================
-- 75 · Metal price on the Dashboard (NALCO aluminium ingot)
-- ============================================================
-- One row per published price: the metal, the grade (e.g. IE07), the price per tonne, the date it is effective from, and where it came from.
-- The Dashboard card shows the newest row by effective date, with the change from the one before it. Today the price is entered by hand
-- (Director / Plant Head); a fetch from the supplier's site can write into the same table later (source = 'NALCO site').
-- Everybody who can open the Dashboard can read it. Safe to run twice.

create table if not exists metal_prices (
  id             bigint generated always as identity primary key,
  metal          text not null default 'Aluminium',
  grade          text not null default 'IE07' check (btrim(grade) <> ''),
  price_per_mt   numeric(14, 2) not null check (price_per_mt > 0),    -- ₹ per metric tonne
  effective_date date not null,
  source         text not null default 'Entered by hand',
  note           text not null default '',
  created_by     text not null default '',
  created_at     timestamptz not null default now(),
  unique (metal, grade, effective_date)
);
create index if not exists metal_prices_latest_idx on metal_prices (metal, grade, effective_date desc);
alter table metal_prices enable row level security;
revoke all on metal_prices from anon, authenticated;

create or replace view v_metal_prices as
select id, metal, grade, price_per_mt, effective_date, source, note, created_by, created_at
  from metal_prices where is_active_user();
grant select on v_metal_prices to authenticated;
revoke all on v_metal_prices from anon;

-- adds the price, or corrects it when one already exists for that grade and date
create or replace function save_metal_price(p_grade text, p_price_per_mt numeric, p_effective date, p_source text, p_note text, p_user text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  perform _require_user();
  if not _is_full_access() then raise exception 'Only the Director or the Plant Head can enter the metal price.' using errcode = '42501'; end if;
  if btrim(coalesce(p_grade, '')) = '' then raise exception 'Enter the grade (for example IE07).'; end if;
  if not (coalesce(p_price_per_mt, 0) > 0) then raise exception 'Enter the price per tonne.'; end if;
  if p_effective is null then raise exception 'Enter the date the price is effective from.'; end if;
  if p_effective > current_date + 7 then raise exception 'The effective date is too far ahead.'; end if;
  insert into metal_prices (grade, price_per_mt, effective_date, source, note, created_by)
  values (upper(btrim(p_grade)), round(p_price_per_mt, 2), p_effective, coalesce(nullif(btrim(p_source), ''), 'Entered by hand'), btrim(coalesce(p_note, '')), coalesce(p_user, ''))
  on conflict (metal, grade, effective_date) do update
     set price_per_mt = excluded.price_per_mt, source = excluded.source, note = excluded.note, created_by = excluded.created_by, created_at = now()
  returning id into v_id;
  return v_id;
end $$;

create or replace function delete_metal_price(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_user();
  if not _is_full_access() then raise exception 'Only the Director or the Plant Head can delete a metal price.' using errcode = '42501'; end if;
  delete from metal_prices where id = p_id;
end $$;

revoke all on function save_metal_price(text, numeric, date, text, text, text), delete_metal_price(bigint) from public, anon;
grant execute on function save_metal_price(text, numeric, date, text, text, text), delete_metal_price(bigint) to authenticated;
