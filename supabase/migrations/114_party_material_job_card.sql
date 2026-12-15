-- ============================================================
-- 114 · New Job Card on the PARTY'S material (Job Work / Party Material)
-- ============================================================
-- Receive Material (Job Work In) only adds to Party Inventory (a receipt waits; nothing is cut until a person does it). A job card on a party's
-- material is made from + New Job Card -> "Job Work / Party Material": the party, the bar size (with the KG left), the item. Its Total Weight (KG)
-- — and the End Piece (KG), if any — are deducted from THAT PARTY'S stock by weight (qty is only the count of pieces). Nothing comes off our Raw Inventory.
--
--   party_stock_use           one row per KG taken from a party's stock by a job card (kind 'cut' = Total Weight, 'end_piece' = End Piece)
--   v_party_stock_use         the read model (party name masked)
--   _party_balance(...)       KG left of a party's material in one size: received (released job work + receipts still waiting) − used
--   create_job_party_stock    makes the job card (job work on the customer's material) and takes the weight from the party's stock
--   record_cutting_end_piece  (replaces 111) an end piece of a party job comes off the party's stock; of our own job, off Raw Inventory
-- Needs 26 / 91 / 99 (job work), 105 (receipts) and 111. Safe to run twice.

create table if not exists party_stock_use (
  id         bigint generated always as identity primary key,
  job_no     text not null references jobs (job_no) on delete cascade,
  party      text not null,                                          -- CONFIDENTIAL (party names)
  material   text not null,
  size_mm    numeric,
  kg         numeric(12, 3) not null check (kg > 0),
  kind       text not null check (kind in ('cut', 'end_piece')),
  created_by text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists party_stock_use_job_idx on party_stock_use (job_no);
create index if not exists party_stock_use_party_idx on party_stock_use (lower(party), lower(material));
alter table party_stock_use enable row level security;
revoke all on party_stock_use from anon, authenticated;

create or replace view v_party_stock_use as
select u.id, u.job_no, mask_text(u.party, 'party_names') as party, u.material, u.size_mm, u.kg, u.kind, u.created_at
  from party_stock_use u where is_active_user();
grant select on v_party_stock_use to authenticated;
revoke all on v_party_stock_use from anon;

-- ---------------------------------------------------------------- the KG of a party's material that is left
create or replace function _party_balance(p_party text, p_material text, p_size numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select
    -- received: job work already added to the workflow (a job card that took its weight from the stock below is not a receipt) …
    coalesce((select sum(w.received_weight)
                from job_work w
                join jobs j on j.job_no = w.job_no
                join products p on p.id = j.product_id
               where w.material_source = 'customer'
                 and not exists (select 1 from party_stock_use u where u.job_no = w.job_no and u.kind = 'cut')
                 and lower(btrim(j.customer)) = lower(btrim(p_party))
                 and lower(btrim(coalesce(w.material, p.material))) = lower(btrim(p_material))
                 and coalesce(w.size_mm, case when w.material is null then p.od end) is not distinct from p_size), 0)
    -- … and receipts that are still waiting
    + coalesce((select sum(nullif(l ->> 'received_weight', '')::numeric)
                  from job_work_receipts r, jsonb_array_elements(r.lines) l
                 where r.status = 'Waiting'
                   and lower(btrim(r.customer)) = lower(btrim(p_party))
                   and lower(btrim(coalesce(l ->> 'material', ''))) = lower(btrim(p_material))
                   and nullif(l ->> 'size_mm', '')::numeric is not distinct from p_size), 0)
    -- used: the weight cut on those job cards (or, where nothing was cut by weight, what went back to the customer) …
    - coalesce((select sum(coalesce(
                  nullif((select (sr.params ->> 'weightKg')::numeric from stage_records sr
                           where sr.job_no = w.job_no and sr.stage = 'cutting' and sr.status = 'Completed' and coalesce(sr.params ->> 'skipped', '') = '' limit 1), 0),
                  (select coalesce(sum(d.weight), 0) from dispatches d where d.job_no = w.job_no and d.status = 'Dispatched')))
                from job_work w
                join jobs j on j.job_no = w.job_no
                join products p on p.id = j.product_id
               where w.material_source = 'customer'
                 and not exists (select 1 from party_stock_use u where u.job_no = w.job_no and u.kind = 'cut')
                 and lower(btrim(j.customer)) = lower(btrim(p_party))
                 and lower(btrim(coalesce(w.material, p.material))) = lower(btrim(p_material))
                 and coalesce(w.size_mm, case when w.material is null then p.od end) is not distinct from p_size), 0)
    -- … and what job cards took from the stock when they were made (Total Weight and End Piece)
    - coalesce((select sum(u.kg) from party_stock_use u
                 where lower(btrim(u.party)) = lower(btrim(p_party)) and lower(btrim(u.material)) = lower(btrim(p_material))
                   and u.size_mm is not distinct from p_size), 0)
$$;
revoke all on function _party_balance(text, text, numeric) from public, anon, authenticated;

-- ---------------------------------------------------------------- the job card on the party's material
create or replace function create_job_party_stock(
  p_product_id     text,
  p_planned_qty    int,                       -- Qty to Cut: counted by hand, display only (the stock goes by weight)
  p_party          text,
  p_material       text,
  p_size_mm        numeric,
  p_weight         numeric,                   -- Total Weight (KG) taken from the party's stock
  p_end_piece      numeric default 0,         -- End Piece (KG), also from the party's stock
  p_processes      jsonb   default '{"cutting": true, "forging": true, "trimming": true, "heatTreatment": true}'::jsonb,
  p_cutting_length numeric default null,
  p_due_date       date    default null,
  p_die_no         text    default null,
  p_machine_no     text    default null,
  p_user           text    default '',
  p_ts             timestamptz default now()
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_ts   timestamptz := coalesce(p_ts, now());
  v_job  text;
  v_w    numeric := round(coalesce(p_weight, 0), 3);
  v_e    numeric := round(coalesce(p_end_piece, 0), 3);
  v_left numeric;
begin
  perform _require_user();
  perform _require_write('cutting');
  if btrim(coalesce(p_party, '')) = '' then raise exception 'Choose the party whose material this is.'; end if;
  if not (v_w > 0) then raise exception 'Enter the total weight (KG) to take from the party''s stock.'; end if;
  if v_e < 0 then raise exception 'The end piece cannot be negative.'; end if;
  v_left := _party_balance(p_party, p_material, p_size_mm);
  if v_w + v_e > v_left + 0.0005 then
    raise exception 'Only % KG of %''s % % is left in Party Inventory — this job card needs % KG.',
      trim_scale(round(v_left, 3)), p_party, p_material, coalesce('Ø' || trim_scale(p_size_mm) || ' mm', ''), trim_scale(v_w + v_e);
  end if;

  v_job := create_job_work(
    jsonb_build_object('customer', p_party, 'product_id', p_product_id, 'received_qty', p_planned_qty, 'received_weight', v_w,
                       'material_source', 'customer', 'item_description', '', 'due_date', p_due_date, 'die_no', p_die_no,
                       'processes', coalesce(p_processes, '{}'::jsonb) || jsonb_build_object('cutting', true), 'qc_required', true),
    v_ts);
  update job_work set material = nullif(btrim(p_material), ''), size_mm = p_size_mm where job_no = v_job;
  if nullif(btrim(coalesce(p_machine_no, '')), '') is not null then update jobs set machine_no = btrim(p_machine_no) where job_no = v_job; end if;
  update stage_records set params = coalesce(params, '{}'::jsonb) || jsonb_build_object('weightPlanned', v_w)
   where job_no = v_job and stage = 'cutting' and status = 'Pending';
  if p_cutting_length > 0 then
    update stage_records set params = params || jsonb_build_object('cuttingLength', p_cutting_length) where job_no = v_job and stage = 'cutting' and status = 'Pending';
  end if;

  insert into party_stock_use (job_no, party, material, size_mm, kg, kind, created_by) values (v_job, btrim(p_party), btrim(p_material), p_size_mm, v_w, 'cut', coalesce(p_user, ''));
  if v_e > 0 then
    insert into party_stock_use (job_no, party, material, size_mm, kg, kind, created_by) values (v_job, btrim(p_party), btrim(p_material), p_size_mm, v_e, 'end_piece', coalesce(p_user, ''));
    update stage_records set params = params || jsonb_build_object('endPieceKg', v_e) where job_no = v_job and stage = 'cutting';
    perform _move(v_ts, v_job, 'Party material', 'Rejection (end piece)', 0, 0, format('End piece %s KG', trim_scale(v_e)));
  end if;
  perform _log(v_ts, 'job', format('%s took %s KG of %s Ø%s from the party''s stock', v_job, trim_scale(v_w), p_material, coalesce(trim_scale(p_size_mm)::text, '—')), v_job);
  return v_job;
end $$;
revoke all on function create_job_party_stock(text, int, text, text, numeric, numeric, numeric, jsonb, numeric, date, text, text, text, timestamptz) from public, anon;
grant execute on function create_job_party_stock(text, int, text, text, numeric, numeric, numeric, jsonb, numeric, date, text, text, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------- end piece: the party's stock for a party job, Raw Inventory for ours
create or replace function record_cutting_end_piece(p_job_no text, p_kg numeric, p_user text) returns void
language plpgsql security definer set search_path = public as $$
declare
  j       jobs;
  w       job_work;
  v_mat   text;
  v_size  numeric;
  v_left  numeric;
begin
  perform _require_user();
  perform _require_write('cutting');
  if not (coalesce(p_kg, 0) > 0) then raise exception 'Enter the weight of the end piece (KG).'; end if;
  select * into j from jobs where job_no = p_job_no;
  if not found then raise exception 'Job card % does not exist.', p_job_no; end if;
  select * into w from job_work where job_no = p_job_no and material_source = 'customer';
  if found then
    -- the party's material: the end piece comes off the party's stock
    select coalesce(w.material, p.material), coalesce(w.size_mm, case when w.material is null then p.od end) into v_mat, v_size from products p where p.id = j.product_id;
    v_left := _party_balance(j.customer, v_mat, v_size);
    if round(p_kg, 3) > v_left + 0.0005 then
      raise exception 'Only % KG of %''s % is left in Party Inventory.', trim_scale(round(v_left, 3)), j.customer, v_mat;
    end if;
    insert into party_stock_use (job_no, party, material, size_mm, kg, kind, created_by) values (p_job_no, btrim(j.customer), btrim(v_mat), v_size, round(p_kg, 3), 'end_piece', coalesce(p_user, ''));
    perform _move(now(), p_job_no, 'Party material', 'Rejection (end piece)', 0, 0, format('End piece %s KG', trim_scale(round(p_kg, 3))));
  else
    perform _issue_raw(j, 0, round(p_kg, 3), now());                    -- our own job: the weight leaves Raw Inventory, oldest lot first
    perform _move(now(), p_job_no, 'Raw material', 'Rejection (end piece)', 0, 0, format('End piece %s KG', trim_scale(round(p_kg, 3))));
  end if;
  update stage_records set params = jsonb_set(coalesce(params, '{}'::jsonb), '{endPieceKg}', to_jsonb(round(coalesce((params ->> 'endPieceKg')::numeric, 0) + p_kg, 3)))
   where job_no = p_job_no and stage = 'cutting';
end $$;
revoke all on function record_cutting_end_piece(text, numeric, text) from public, anon;
grant execute on function record_cutting_end_piece(text, numeric, text) to authenticated;
