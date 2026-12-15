-- ============================================================
-- 109 · Job Work Out: what came back is OK and Rejection, per item
-- ============================================================
-- In "Received back", each item now says how many came back OK (received_qty, as before) and how many were REJECTED (rejected_qty), next to what was sent.
-- Needs 102, 103. Safe to run twice.

alter table job_work_out_items add column if not exists rejected_qty numeric(12, 3) check (rejected_qty is null or rejected_qty >= 0);

-- helper (same as in 37)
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

do $$ begin
  perform _patch_fn('receive_job_work_out',
    $f$update job_work_out_items set received_qty = v_q where out_id = j.id$f$,
    $f$update job_work_out_items set received_qty = v_q, rejected_qty = nullif(l ->> 'rejected_qty', '')::numeric where out_id = j.id$f$);
end $$;

-- the read model: the items carry rejected_qty (everything else as in 103)
create or replace view v_job_work_out as
select id, out_no, out_date, mask_text(vendor, 'party_names') as vendor, contact, phone, job_no, item, process, qty, uom, challan_no, due_date, remind_days,
       mask_num(charges, 'purchase_rates') as charges, status, received_on, received_qty, remarks, created_by, created_at, updated_at,
       crates_sent, boxes_sent, crates_returned, boxes_returned, party_return_challan,
       coalesce((select jsonb_agg(jsonb_build_object('line', i.line_no, 'item', i.item, 'qty', i.qty, 'uom', i.uom, 'received_qty', i.received_qty, 'rejected_qty', i.rejected_qty,
                                                     'pack_no', i.pack_no, 'weight_kg', i.weight_kg) order by i.line_no)
                   from job_work_out_items i where i.out_id = j.id), '[]'::jsonb) as items,
       coalesce((select jsonb_agg(jsonb_build_object('pack_no', k.pack_no, 'pack_type', k.pack_type, 'weight_kg', k.weight_kg) order by k.pack_no)
                   from job_work_out_packs k where k.out_id = j.id), '[]'::jsonb) as packs
  from job_work_out j where is_active_user();
grant select on v_job_work_out to authenticated;
revoke all on v_job_work_out from anon;
