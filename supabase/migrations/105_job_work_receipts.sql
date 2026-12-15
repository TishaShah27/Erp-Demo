-- ============================================================
-- 105 · Job Work In: a receipt is recorded first, and added to the workflow by hand
-- ============================================================
-- Receiving a customer's material no longer creates the job card at once. The receipt is saved as WAITING (job_work_receipts), with its own
-- number (JWR-2026-0001) and everything that was entered — customer, challan, the items, the work to be done, QC, due date, charges.
-- A person then clicks "Add to workflow": that creates the job cards (receive_job_work, as before) and the receipt becomes IN WORKFLOW.
--   · save_job_work_receipt      new / change a WAITING receipt
--   · release_job_work_receipt   add it to the workflow — the job cards are made now, with the numbers of that moment
--   · delete_job_work_receipt    remove a WAITING receipt (one already in the workflow is a set of job cards, deleted from the list there)
-- Who may do it = Write on the Job Work page. The customer name and the charges follow the party-names and sales-rates settings.
-- Needs 26, 91, 99 (receive_job_work). Safe to run twice.

create table if not exists job_work_receipts (
  id          bigint generated always as identity primary key,
  receipt_no  text not null unique,
  status      text not null default 'Waiting' check (status in ('Waiting', 'In workflow')),
  customer    text not null default '',                 -- CONFIDENTIAL (party names)
  challan_no  text not null default '',
  header      jsonb not null,                           -- what receive_job_work takes as its header (customer, challan, processes, QC, due date, charges …)
  lines       jsonb not null,                           -- … and its lines (item, material, size, product, qty, weight, bags)
  job_nos     text[] not null default '{}',             -- the job cards it made, once added to the workflow
  created_by  text not null default '',
  created_at  timestamptz not null default now(),
  released_by text not null default '',
  released_at timestamptz
);
create index if not exists job_work_receipts_status_idx on job_work_receipts (status, created_at desc);
alter table job_work_receipts enable row level security;
revoke all on job_work_receipts from anon, authenticated;     -- read through the view, written through the functions

create or replace view v_job_work_receipts as
select r.id, r.receipt_no, r.status, mask_text(r.customer, 'party_names') as customer, r.challan_no,
       case when can_see_field('sales_rates') then jsonb_set(r.header, '{customer}', to_jsonb(mask_text(r.customer, 'party_names')))
            else jsonb_set(r.header, '{customer}', to_jsonb(mask_text(r.customer, 'party_names'))) - 'rate' - 'process_rates' - 'charge_basis' end as header,
       r.lines, r.job_nos, r.created_by, r.created_at, r.released_by, r.released_at
  from job_work_receipts r where is_active_user();
grant select on v_job_work_receipts to authenticated;
revoke all on v_job_work_receipts from anon;

-- ---------------------------------------------------------------- save (new / change a waiting receipt)
create or replace function save_job_work_receipt(p_id bigint, p_header jsonb, p_lines jsonb, p_user text) returns text
language plpgsql security definer set search_path = public as $$
declare
  l      jsonb;
  i      int := 0;
  v_cust text := btrim(coalesce(p_header ->> 'customer', ''));
  v_no   text;
  old    job_work_receipts;
  v_year int := extract(year from current_date)::int;
begin
  perform _require_user();
  perform _require_write('job_work');
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one item.'; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    if btrim(coalesce(l ->> 'item_name', '')) = '' then raise exception 'Line %: enter the item.', i; end if;
    if not coalesce(nullif(l ->> 'received_weight', '')::numeric > 0, false) then raise exception 'Line %: enter the weight received (KG).', i; end if;
  end loop;

  if p_id is not null then
    select * into old from job_work_receipts where id = p_id for update;
    if not found then raise exception 'That receipt no longer exists.'; end if;
    if old.status <> 'Waiting' then raise exception 'Receipt % is already in the workflow and cannot be changed here.', old.receipt_no; end if;
    -- what this person may not see is kept as it was
    if not can_see_field('party_names') then
      v_cust := old.customer;
      p_header := jsonb_set(p_header, '{customer}', to_jsonb(v_cust));
    end if;
    if not can_see_field('sales_rates') then
      p_header := (p_header - 'rate' - 'process_rates' - 'charge_basis')
               || jsonb_strip_nulls(jsonb_build_object('rate', old.header -> 'rate', 'process_rates', old.header -> 'process_rates', 'charge_basis', old.header -> 'charge_basis'));
    end if;
    update job_work_receipts set customer = v_cust, challan_no = btrim(coalesce(p_header ->> 'challan_no', '')), header = p_header, lines = p_lines where id = p_id
    returning receipt_no into v_no;
  else
    v_no := format('JWR-%s-%s', v_year, lpad(next_doc_no('jwreceipt', v_year)::text, 4, '0'));
    insert into job_work_receipts (receipt_no, customer, challan_no, header, lines, created_by)
    values (v_no, v_cust, btrim(coalesce(p_header ->> 'challan_no', '')), p_header, p_lines, coalesce(p_user, ''));
  end if;
  return v_no;
end $$;

-- ---------------------------------------------------------------- add to the workflow
create or replace function release_job_work_receipt(p_id bigint, p_user text) returns text[]
language plpgsql security definer set search_path = public as $$
declare
  r      job_work_receipts;
  v_jobs text[];
begin
  perform _require_user();
  perform _require_write('job_work');
  select * into r from job_work_receipts where id = p_id for update;
  if not found then raise exception 'That receipt no longer exists.'; end if;
  if r.status <> 'Waiting' then raise exception 'Receipt % is already in the workflow.', r.receipt_no; end if;
  v_jobs := receive_job_work(r.header, r.lines, now());     -- one job card per line; if anything is wrong the whole step is undone and the receipt stays waiting
  update job_work_receipts set status = 'In workflow', job_nos = v_jobs, released_by = coalesce(p_user, ''), released_at = now() where id = p_id;
  return v_jobs;
end $$;

create or replace function delete_job_work_receipt(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare r job_work_receipts;
begin
  perform _require_user();
  perform _require_write('job_work');
  select * into r from job_work_receipts where id = p_id for update;
  if not found then return; end if;
  if r.status <> 'Waiting' then raise exception 'Receipt % is already in the workflow — delete its job cards from the Job Work In list instead.', r.receipt_no; end if;
  delete from job_work_receipts where id = p_id;
end $$;

revoke all on function save_job_work_receipt(bigint, jsonb, jsonb, text), release_job_work_receipt(bigint, text), delete_job_work_receipt(bigint) from public, anon;
grant execute on function save_job_work_receipt(bigint, jsonb, jsonb, text), release_job_work_receipt(bigint, text), delete_job_work_receipt(bigint) to authenticated;
