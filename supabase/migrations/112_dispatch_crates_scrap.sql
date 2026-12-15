-- ============================================================
-- 112 · Dispatch: empty crates (weighed separately) and scrap (added separately)
-- ============================================================
-- The per-bag "empty crate" weight is gone. A dispatch has:
--   · bags: bag number, quantity (nags) and weight (the gross weight on the scale) — as before, the bags table
--   · EMPTY CRATES (optional): lines of crate quantity (nags) and weight; the crates are weighed on their own because one crate holds several bags
--     NET WEIGHT = total gross weight of the bags − total weight of the empty crates      (the dispatch weight is saved as this net weight)
--   · SCRAP (optional): per scrap type (End Piece, Bhukki, Babri … any new type), lines of bag and weight, with a subtotal per type.
--     Scrap is ADDED, not subtracted: it is a separate Scrap Total beside the item's net weight.
-- Needs 100 (dispatch bags). Safe to run twice.

create table if not exists dispatch_crates (
  id          bigint generated always as identity primary key,
  dispatch_no text not null references dispatches (dispatch_no) on delete cascade,
  line_no     int  not null check (line_no > 0),
  qty         int  not null default 0 check (qty >= 0),
  weight      numeric(12, 3) not null check (weight >= 0),
  unique (dispatch_no, line_no)
);
create table if not exists dispatch_scrap (
  id          bigint generated always as identity primary key,
  dispatch_no text not null references dispatches (dispatch_no) on delete cascade,
  scrap_type  text not null check (btrim(scrap_type) <> ''),
  line_no     int  not null check (line_no > 0),
  bag_no      int,
  weight      numeric(12, 3) not null check (weight > 0)
);
create index if not exists dispatch_scrap_idx on dispatch_scrap (dispatch_no);
alter table dispatch_crates enable row level security;
alter table dispatch_scrap enable row level security;
revoke all on dispatch_crates, dispatch_scrap from anon, authenticated;

-- one row per dispatch that has crates or scrap: the totals and the lines
create or replace view v_dispatch_extras as
select d.dispatch_no,
       coalesce((select sum(c.qty) from dispatch_crates c where c.dispatch_no = d.dispatch_no), 0)::int as crates_qty,
       coalesce((select sum(c.weight) from dispatch_crates c where c.dispatch_no = d.dispatch_no), 0) as crates_weight,
       coalesce((select sum(s.weight) from dispatch_scrap s where s.dispatch_no = d.dispatch_no), 0) as scrap_weight,
       coalesce((select jsonb_agg(jsonb_build_object('qty', c.qty, 'weight', c.weight) order by c.line_no) from dispatch_crates c where c.dispatch_no = d.dispatch_no), '[]'::jsonb) as crates,
       coalesce((select jsonb_agg(jsonb_build_object('type', s.scrap_type, 'bag', s.bag_no, 'weight', s.weight) order by s.scrap_type, s.line_no) from dispatch_scrap s where s.dispatch_no = d.dispatch_no), '[]'::jsonb) as scrap
  from dispatches d
 where is_active_user() and (exists (select 1 from dispatch_crates c where c.dispatch_no = d.dispatch_no) or exists (select 1 from dispatch_scrap s where s.dispatch_no = d.dispatch_no));
grant select on v_dispatch_extras to authenticated;
revoke all on v_dispatch_extras from anon;

-- p_crates = [{qty, weight}, …]; p_scrap = [{type, bag, weight}, …]; both replace what was saved. The dispatch weight becomes gross − crates.
create or replace function save_dispatch_extras(p_dispatch_no text, p_crates jsonb, p_scrap jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_gross numeric;
  v_cr    numeric;
  x       jsonb;
  i       int := 0;
begin
  perform _require_user();
  perform _require_write('dispatch');
  if not exists (select 1 from dispatches where dispatch_no = p_dispatch_no) then raise exception 'Dispatch % does not exist.', p_dispatch_no; end if;
  delete from dispatch_crates where dispatch_no = p_dispatch_no;
  delete from dispatch_scrap where dispatch_no = p_dispatch_no;
  for x in select * from jsonb_array_elements(coalesce(p_crates, '[]'::jsonb)) loop
    i := i + 1;
    if coalesce(nullif(x ->> 'weight', '')::numeric, -1) < 0 then raise exception 'Crate %: enter the weight.', i; end if;
    insert into dispatch_crates (dispatch_no, line_no, qty, weight) values (p_dispatch_no, i, coalesce(nullif(x ->> 'qty', '')::int, 0), round((x ->> 'weight')::numeric, 3));
  end loop;
  i := 0;
  for x in select * from jsonb_array_elements(coalesce(p_scrap, '[]'::jsonb)) loop
    i := i + 1;
    if btrim(coalesce(x ->> 'type', '')) = '' then raise exception 'Scrap line %: choose or type the scrap type.', i; end if;
    if not (coalesce(nullif(x ->> 'weight', '')::numeric, 0) > 0) then raise exception 'Scrap line %: enter the weight.', i; end if;
    insert into dispatch_scrap (dispatch_no, scrap_type, line_no, bag_no, weight) values (p_dispatch_no, btrim(x ->> 'type'), i, nullif(x ->> 'bag', '')::int, round((x ->> 'weight')::numeric, 3));
  end loop;
  select coalesce(sum(weight), 0) into v_gross from dispatch_bags where dispatch_no = p_dispatch_no;
  select coalesce(sum(weight), 0) into v_cr from dispatch_crates where dispatch_no = p_dispatch_no;
  update dispatches set weight = greatest(0, round(v_gross - v_cr, 3)) where dispatch_no = p_dispatch_no;
end $$;

revoke all on function save_dispatch_extras(text, jsonb, jsonb) from public, anon;
grant execute on function save_dispatch_extras(text, jsonb, jsonb) to authenticated;
