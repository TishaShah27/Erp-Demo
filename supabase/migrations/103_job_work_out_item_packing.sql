-- ============================================================
-- 103 · Job Work Out: bags and cartons that hold items
-- ============================================================
-- A challan can now be packed into BAGS or CARTONS (or another kind of pack): each pack is the main thing and holds one or more items
-- (the sub things). An item can also stay loose, not in any pack. Each item may carry its weight in KG, and each pack its own weight.
--   · job_work_out_packs        the packs of a challan: number (1, 2, 3 …), kind (Bag / Carton / other word), weight
--   · job_work_out_items.pack_no   which pack an item is in (empty = loose); weight_kg = the item's weight
-- The items stay one list per challan, so what came back (per item) and the totals work as before.
-- Needs 102 (challan items). If an earlier version of this file was run (per-item packing columns), this replaces it. Safe to run twice.

-- ---------------------------------------------------------------- tables
create table if not exists job_work_out_packs (
  out_id    bigint not null references job_work_out (id) on delete cascade,
  pack_no   int    not null check (pack_no > 0),
  pack_type text   not null default 'Bag',
  weight_kg numeric(12, 3) check (weight_kg is null or weight_kg >= 0),
  primary key (out_id, pack_no)
);
alter table job_work_out_packs enable row level security;
revoke all on job_work_out_packs from anon, authenticated;     -- read through v_job_work_out, written through save_job_work_out

-- the view of an earlier run of this file reads the columns dropped below: it is dropped here and made again at the end of the file
drop view if exists v_job_work_out;

alter table job_work_out_items add column if not exists pack_no   int check (pack_no is null or pack_no > 0);
alter table job_work_out_items add column if not exists weight_kg numeric(12, 3) check (weight_kg is null or weight_kg >= 0);
-- the first version of this file put the packing on the item itself
alter table job_work_out_items drop column if exists pack_type;
alter table job_work_out_items drop column if exists pack_qty;

-- helper (same as in 37): replace text inside the CURRENT definition of every function with this name
create or replace function _patch_fn(p_name text, p_from text, p_to text) returns void
language plpgsql as $$
declare
  r      record;
  d      text;
  v_hit  boolean := false;
begin
  for r in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = p_name loop
    d := pg_get_functiondef(r.oid);
    if position(p_to in d) > 0 then v_hit := true; continue; end if;
    if position(p_from in d) = 0 then continue; end if;
    execute replace(d, p_from, p_to);
    v_hit := true;
  end loop;
  if not v_hit then raise exception 'Could not patch function % (text not found).', p_name; end if;
end $$;

-- ---------------------------------------------------------------- the items of a payload, checked
-- [{item, qty, uom, pack_no, weight_kg}, …]; pack_no must be one of the packs sent with it (p_packs)
create or replace function _jwo_items(p_payload jsonb) returns jsonb
language plpgsql immutable as $$
declare
  v_in    jsonb := p_payload -> 'items';
  v_packs jsonb := coalesce(p_payload -> 'packs', '[]'::jsonb);
  v_out   jsonb := '[]'::jsonb;
  l       jsonb;
  i       int := 0;
  v_q     numeric;
  v_w     numeric;
  v_pn    int;
begin
  if v_in is null or jsonb_typeof(v_in) <> 'array' then
    v_in := jsonb_build_array(jsonb_build_object('item', p_payload ->> 'item', 'qty', p_payload ->> 'qty', 'uom', p_payload ->> 'uom'));
  end if;
  for l in select * from jsonb_array_elements(v_in) loop
    i := i + 1;
    if btrim(coalesce(l ->> 'item', '')) = '' then raise exception 'Item %: enter the item name.', i; end if;
    begin
      v_q := nullif(l ->> 'qty', '')::numeric;
    exception when others then
      raise exception 'Item %: the quantity must be a number.', i;
    end;
    if not (coalesce(v_q, 0) > 0) then raise exception 'Item %: enter the quantity.', i; end if;
    begin
      v_w  := nullif(l ->> 'weight_kg', '')::numeric;
      v_pn := nullif(l ->> 'pack_no', '')::int;
    exception when others then
      raise exception 'Item %: the weight and the pack number must be numbers.', i;
    end;
    if v_w is not null and v_w < 0 then raise exception 'Item %: the weight cannot be negative.', i; end if;
    if v_pn is not null and not exists (select 1 from jsonb_array_elements(v_packs) p where (p ->> 'pack_no')::int = v_pn) then
      raise exception 'Item %: it is in pack % which is not on the challan.', i, v_pn;
    end if;
    v_out := v_out || jsonb_build_object('line', i, 'item', btrim(l ->> 'item'), 'qty', round(v_q, 3), 'uom', coalesce(nullif(btrim(l ->> 'uom'), ''), 'PCS'),
                                         'pack_no', v_pn, 'weight_kg', case when v_w is null then null else round(v_w, 3) end);
  end loop;
  if i = 0 then raise exception 'Add at least one item.'; end if;
  return v_out;
end $$;

-- ---------------------------------------------------------------- the save function writes the packs and the new item fields
do $$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'save_job_work_out' limit 1;
  if position('job_work_out_packs' in d) = 0 then
    if position('pack_type, pack_qty, weight_kg' in d) > 0 then
      -- the first version of this file had been run
      perform _patch_fn('save_job_work_out',
        $f$insert into job_work_out_items (out_id, line_no, item, qty, uom, pack_type, pack_qty, weight_kg, received_qty)$f$,
        $f$insert into job_work_out_items (out_id, line_no, item, qty, uom, pack_no, weight_kg, received_qty)$f$);
      perform _patch_fn('save_job_work_out',
        $f$x ->> 'uom', coalesce(x ->> 'pack_type', ''), coalesce(nullif(x ->> 'pack_qty', '')::int, 0), nullif(x ->> 'weight_kg', '')::numeric,$f$,
        $f$x ->> 'uom', nullif(x ->> 'pack_no', '')::int, nullif(x ->> 'weight_kg', '')::numeric,$f$);
    else
      perform _patch_fn('save_job_work_out',
        $f$insert into job_work_out_items (out_id, line_no, item, qty, uom, received_qty)$f$,
        $f$insert into job_work_out_items (out_id, line_no, item, qty, uom, pack_no, weight_kg, received_qty)$f$);
      perform _patch_fn('save_job_work_out',
        $f$(x ->> 'qty')::numeric, x ->> 'uom',$f$,
        $f$(x ->> 'qty')::numeric, x ->> 'uom', nullif(x ->> 'pack_no', '')::int, nullif(x ->> 'weight_kg', '')::numeric,$f$);
    end if;
    -- the packs: replaced by the ones on the form, written just before the received total is worked out
    perform _patch_fn('save_job_work_out',
      $f$update job_work_out set received_qty = case when status = 'Received'$f$,
      $f$delete from job_work_out_packs where out_id = v_id;
  insert into job_work_out_packs (out_id, pack_no, pack_type, weight_kg)
  select v_id, (x ->> 'pack_no')::int, coalesce(nullif(btrim(x ->> 'pack_type'), ''), 'Bag'), nullif(x ->> 'weight_kg', '')::numeric
    from jsonb_array_elements(coalesce(p_payload -> 'packs', '[]'::jsonb)) x;
  update job_work_out set received_qty = case when status = 'Received'$f$);
  end if;
end $$;

-- ---------------------------------------------------------------- the read model: the items carry pack_no and weight, and the packs come with the challan
create or replace view v_job_work_out as
select id, out_no, out_date, mask_text(vendor, 'party_names') as vendor, contact, phone, job_no, item, process, qty, uom, challan_no, due_date, remind_days,
       mask_num(charges, 'purchase_rates') as charges, status, received_on, received_qty, remarks, created_by, created_at, updated_at,
       crates_sent, boxes_sent, crates_returned, boxes_returned, party_return_challan,
       coalesce((select jsonb_agg(jsonb_build_object('line', i.line_no, 'item', i.item, 'qty', i.qty, 'uom', i.uom, 'received_qty', i.received_qty,
                                                     'pack_no', i.pack_no, 'weight_kg', i.weight_kg) order by i.line_no)
                   from job_work_out_items i where i.out_id = j.id), '[]'::jsonb) as items,
       coalesce((select jsonb_agg(jsonb_build_object('pack_no', k.pack_no, 'pack_type', k.pack_type, 'weight_kg', k.weight_kg) order by k.pack_no)
                   from job_work_out_packs k where k.out_id = j.id), '[]'::jsonb) as packs
  from job_work_out j where is_active_user();
grant select on v_job_work_out to authenticated;
revoke all on v_job_work_out from anon;
