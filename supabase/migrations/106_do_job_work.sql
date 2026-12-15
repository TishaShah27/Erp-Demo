-- ============================================================
-- 106 · Do Job Work: the work to be done is asked when the job work is started, not when the material is received
-- ============================================================
-- Receiving (105) records only the customer, the challan and the items (name, weight, bags). "Do Job Work" on the waiting receipt now gives the rest —
-- the processes, whose material, QC, due date, charges and, for each item, what it is made into — and creates the job cards.
-- release_job_work_receipt gets a second form that takes that header and those lines; they are kept on the receipt, then receive_job_work makes the
-- job cards (all or nothing: if anything is wrong the receipt stays waiting). Needs 105. Safe to run twice.

create or replace function release_job_work_receipt(p_id bigint, p_header jsonb, p_lines jsonb, p_user text) returns text[]
language plpgsql security definer set search_path = public as $$
declare
  r      job_work_receipts;
  v_jobs text[];
  v_head jsonb := p_header;
begin
  perform _require_user();
  perform _require_write('job_work');
  select * into r from job_work_receipts where id = p_id for update;
  if not found then raise exception 'That receipt no longer exists.'; end if;
  if r.status <> 'Waiting' then raise exception 'Receipt % is already in the workflow.', r.receipt_no; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one item.'; end if;

  -- the customer is the one on the receipt (a person who may not see names gets a dash back from the view, never the real name)
  v_head := jsonb_set(v_head, '{customer}', to_jsonb(r.customer));
  if r.challan_no <> '' and btrim(coalesce(v_head ->> 'challan_no', '')) = '' then v_head := jsonb_set(v_head, '{challan_no}', to_jsonb(r.challan_no)); end if;
  -- charges are for people who may see them; for anybody else nothing is recorded
  if not can_see_field('sales_rates') then v_head := (v_head - 'rate' - 'process_rates') || jsonb_build_object('charge_basis', 'none'); end if;

  v_jobs := receive_job_work(v_head, p_lines, now());       -- one job card per line
  update job_work_receipts set status = 'In workflow', header = v_head, lines = p_lines, job_nos = v_jobs, released_by = coalesce(p_user, ''), released_at = now()
   where id = p_id;
  return v_jobs;
end $$;

revoke all on function release_job_work_receipt(bigint, jsonb, jsonb, text) from public, anon;
grant execute on function release_job_work_receipt(bigint, jsonb, jsonb, text) to authenticated;
