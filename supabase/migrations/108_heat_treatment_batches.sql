-- ============================================================
-- 108 · Heat Treatment: no approval, furnace batches with quantity and weight, dates and times typed by hand
-- ============================================================
--  · The approval step is gone: pieces that finish Trimming wait at Heat Treatment and can be loaded straight away (the "enforce" switch is turned
--    off and Heat Treatment no longer asks for an approval or for a furnace before it can start).
--  · A furnace_loads row is now a BATCH (one run of a furnace): which furnace, how many pieces (nags), how many KG, the start and the end date and
--    time (typed by hand — yesterday's run can be entered today), cycle, shift, temperature, hardness and remarks. A job can have several batches,
--    so 4,500 pieces can be loaded as 1,500 + 1,500 + 1,500 until all are done. A furnace cannot have two batches at the same time.
--  · report  = the Heat Treatment chart report of the batch (customer, component, challan, hardness, the time-vs-temperature table, chart style)
-- Needs 50, 52, 53. Safe to run twice.

alter table furnace_loads add column if not exists qty         int check (qty is null or qty > 0);
alter table furnace_loads add column if not exists weight_kg   numeric(12, 3) check (weight_kg is null or weight_kg >= 0);
alter table furnace_loads add column if not exists temperature numeric(7, 1);
alter table furnace_loads add column if not exists hardness    text not null default '';
alter table furnace_loads add column if not exists remarks     text not null default '';
alter table furnace_loads add column if not exists report      jsonb not null default '{}'::jsonb;
drop index if exists furnace_loads_one_open_per_job;                  -- a job has several batches now

create or replace view v_furnace_loads as
select id, furnace_id, job_no, shift, cycle_no, started_at, duration_minutes, ends_at, released_at, loaded_by, qty, weight_kg, temperature, hardness, remarks, report
  from furnace_loads where is_active_user();
grant select on v_furnace_loads to authenticated;
revoke all on v_furnace_loads from anon;

-- ---------------------------------------------------------------- no approval, no furnace needed to start Heat Treatment
update production_settings set enforce = false where id = 1;
create or replace function _require_plan(p_stage text, p_job_no text, p_params jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  return;      -- Heat Treatment starts when the pieces are there: no approval and no furnace assignment is asked for any more
end $$;

-- ---------------------------------------------------------------- add / correct a batch
create or replace function save_furnace_batch(
  p_id bigint, p_job_no text, p_furnace_id bigint, p_shift text, p_cycle_no text, p_qty int, p_weight numeric,
  p_start timestamptz, p_end timestamptz, p_temperature numeric, p_hardness text, p_remarks text, p_user text
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_id   bigint := p_id;
  v_in   int;
  v_done int;
  v_rel  timestamptz;
  v_mins int;
  c      furnace_loads;
begin
  perform _require_user();
  perform _require_write('furnaces');
  if not exists (select 1 from furnaces where id = p_furnace_id and active) then raise exception 'That furnace is switched off or does not exist.'; end if;
  select input_qty into v_in from stage_records where job_no = p_job_no and stage = 'heatTreatment' order by id desc limit 1;
  if not found then raise exception '% has no Heat Treatment order — its pieces have not reached Heat Treatment yet.', p_job_no; end if;
  if not (coalesce(p_qty, 0) > 0) then raise exception 'Enter how many pieces (nags) are in this batch.'; end if;
  if p_weight is not null and p_weight < 0 then raise exception 'The weight cannot be negative.'; end if;
  if p_start is null or p_end is null then raise exception 'Enter the start and the end date and time.'; end if;
  if p_end <= p_start then raise exception 'The end must be after the start.'; end if;
  if p_end - p_start > interval '7 days' then raise exception 'A furnace batch cannot be longer than 7 days. Check the dates.'; end if;
  if p_start > now() + interval '2 days' then raise exception 'The start is too far ahead.'; end if;

  select coalesce(sum(qty), 0) into v_done from furnace_loads where job_no = p_job_no and id is distinct from p_id;
  if v_done + p_qty > v_in then raise exception 'Only % of the % pieces are left to load (% are already in other batches).', v_in - v_done, v_in, v_done; end if;

  -- a furnace holds one batch at a time: the times must not overlap another batch of the same furnace
  select * into c from furnace_loads where furnace_id = p_furnace_id and id is distinct from p_id and started_at < p_end and ends_at > p_start order by started_at limit 1;
  if found then
    raise exception 'That furnace is already in use from % to % (batch of %). Choose another furnace or other times.', to_char(c.started_at at time zone 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI'), to_char(c.ends_at at time zone 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI'), c.job_no;
  end if;

  v_mins := greatest(1, round(extract(epoch from (p_end - p_start)) / 60)::int);
  v_rel  := case when p_end <= now() then p_end end;                         -- a batch that has already ended is finished
  update furnace_loads set released_at = ends_at where released_at is null and ends_at <= now() and furnace_id = p_furnace_id;   -- free a run whose time is over

  if v_id is null then
    insert into furnace_loads (furnace_id, job_no, shift, cycle_no, started_at, duration_minutes, ends_at, released_at, loaded_by, qty, weight_kg, temperature, hardness, remarks)
    values (p_furnace_id, p_job_no, coalesce(p_shift, ''), btrim(coalesce(p_cycle_no, '')), p_start, v_mins, p_end, v_rel, coalesce(p_user, ''), p_qty, p_weight, p_temperature, btrim(coalesce(p_hardness, '')), btrim(coalesce(p_remarks, '')))
    returning id into v_id;
  else
    update furnace_loads set furnace_id = p_furnace_id, shift = coalesce(p_shift, ''), cycle_no = btrim(coalesce(p_cycle_no, '')), started_at = p_start, duration_minutes = v_mins, ends_at = p_end,
           released_at = v_rel, qty = p_qty, weight_kg = p_weight, temperature = p_temperature, hardness = btrim(coalesce(p_hardness, '')), remarks = btrim(coalesce(p_remarks, ''))
     where id = v_id and job_no = p_job_no;
    if not found then raise exception 'That batch no longer exists.'; end if;
  end if;
  return v_id;
end $$;

create or replace function delete_furnace_batch(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_user();
  perform _require_write('furnaces');
  delete from furnace_loads where id = p_id;
end $$;

-- the chart report of a batch (customer, component, challan, hardness, the time-vs-temperature table, the chart style)
create or replace function save_ht_report(p_id bigint, p_report jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_user();
  perform _require_write('furnaces');
  update furnace_loads set report = coalesce(p_report, '{}'::jsonb), hardness = coalesce(nullif(btrim(p_report ->> 'hardness'), ''), hardness) where id = p_id;
  if not found then raise exception 'That batch no longer exists.'; end if;
end $$;

revoke all on function save_furnace_batch(bigint, text, bigint, text, text, int, numeric, timestamptz, timestamptz, numeric, text, text, text), delete_furnace_batch(bigint), save_ht_report(bigint, jsonb) from public, anon;
grant execute on function save_furnace_batch(bigint, text, bigint, text, text, int, numeric, timestamptz, timestamptz, numeric, text, text, text), delete_furnace_batch(bigint), save_ht_report(bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- the Reports page in Access Control
insert into app_resources (key, label, section, sort, writable) values ('heat_treatment_reports', 'Heat Treatment Reports', 'Workflow', 107, false)
on conflict (key) do update set label = excluded.label, section = excluded.section, sort = excluded.sort, writable = excluded.writable;
insert into role_page_access (role, resource, level)
  select r, 'heat_treatment_reports', 'read' from unnest(array['plant_head', 'accounts', 'qc', 'operator', 'viewer']::app_role[]) r
on conflict (role, resource) do nothing;
