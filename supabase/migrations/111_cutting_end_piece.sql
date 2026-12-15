-- ============================================================
-- 111 · Cutting: the END PIECE (the leftover end of a round bar)
-- ============================================================
-- At Cutting the end piece of a bar is weighed. Its weight (KG) is taken from the raw material stock of the job (oldest lot first, as the cut weight is)
-- and recorded as a rejection: on the Cutting entry (params.endPieceKg), on the quantity ledger (Raw material -> Rejection, with the KG in the note,
-- who and when). It can be entered more than once; the Cutting entry keeps the total. Needs 94 (stock by weight) and 59 (ledger). Safe to run twice.

create or replace function record_cutting_end_piece(p_job_no text, p_kg numeric, p_user text) returns void
language plpgsql security definer set search_path = public as $$
declare
  j jobs;
begin
  perform _require_user();
  perform _require_write('cutting');
  if not (coalesce(p_kg, 0) > 0) then raise exception 'Enter the weight of the end piece (KG).'; end if;
  select * into j from jobs where job_no = p_job_no;
  if not found then raise exception 'Job card % does not exist.', p_job_no; end if;
  if exists (select 1 from job_work where job_no = p_job_no and material_source = 'customer') then
    raise exception '% is on the customer''s material: its end piece comes off Party Inventory, not our Raw Inventory.', p_job_no;
  end if;
  perform _issue_raw(j, 0, round(p_kg, 3), now());                      -- the weight leaves the stock, oldest lot first
  update stage_records set params = jsonb_set(coalesce(params, '{}'::jsonb), '{endPieceKg}', to_jsonb(round(coalesce((params ->> 'endPieceKg')::numeric, 0) + p_kg, 3)))
   where job_no = p_job_no and stage = 'cutting';
  perform _move(now(), p_job_no, 'Raw material', 'Rejection (end piece)', 0, 0, format('End piece %s KG', trim_scale(round(p_kg, 3))));
end $$;

revoke all on function record_cutting_end_piece(text, numeric, text) from public, anon;
grant execute on function record_cutting_end_piece(text, numeric, text) to authenticated;
