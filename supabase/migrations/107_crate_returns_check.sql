-- ============================================================
-- 107 · Job Work Out: tracking of crates and boxes, and checking what comes back
-- ============================================================
-- Every time plastic crates or packing boxes come back from a party (the "Received back" box adds to the returned total of the challan),
-- a RETURN LINE is written: how many, of which kind, on which date. A return line then waits to be CHECKED: how many of them are good (approved) and how
-- many are not (rejected — damaged, dirty, wrong ones), with the reason. A person with Write on Job Work Out does the checking.
--   · job_work_out_container_returns   one line per return (a trigger writes it from the returned totals of the challan)
--   · decide_container_return          approve / reject a return line, in whole or in part
--   · reopen_container_return          undo a check made by mistake
-- Earlier returns (before this) are written as already approved, so nothing old is waiting.
-- Needs 102. Safe to run twice.

create table if not exists job_work_out_container_returns (
  id            bigint generated always as identity primary key,
  out_id        bigint not null references job_work_out (id) on delete cascade,
  kind          text   not null check (kind in ('crates', 'boxes')),
  qty           int    not null check (qty > 0),
  returned_on   date   not null default current_date,
  status        text   not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected', 'Partly rejected')),
  approved_qty  int    not null default 0 check (approved_qty >= 0),
  rejected_qty  int    not null default 0 check (rejected_qty >= 0),
  reason        text   not null default '',
  decided_by    text   not null default '',
  decided_at    timestamptz,
  created_by    text   not null default '',
  created_at    timestamptz not null default now(),
  check (approved_qty + rejected_qty <= qty)
);
create index if not exists container_returns_out_idx on job_work_out_container_returns (out_id);
create index if not exists container_returns_status_idx on job_work_out_container_returns (status, returned_on desc);
alter table job_work_out_container_returns enable row level security;
revoke all on job_work_out_container_returns from anon, authenticated;     -- read through the view, written through the functions

-- what is already recorded as returned becomes returns that are already approved (nobody has to go through old ones)
insert into job_work_out_container_returns (out_id, kind, qty, returned_on, status, approved_qty, decided_by, decided_at, created_by)
select j.id, 'crates', j.crates_returned, coalesce(j.received_on, j.out_date), 'Approved', j.crates_returned, 'Earlier record', now(), 'Earlier record'
  from job_work_out j
 where j.crates_returned > 0 and not exists (select 1 from job_work_out_container_returns r where r.out_id = j.id and r.kind = 'crates');
insert into job_work_out_container_returns (out_id, kind, qty, returned_on, status, approved_qty, decided_by, decided_at, created_by)
select j.id, 'boxes', j.boxes_returned, coalesce(j.received_on, j.out_date), 'Approved', j.boxes_returned, 'Earlier record', now(), 'Earlier record'
  from job_work_out j
 where j.boxes_returned > 0 and not exists (select 1 from job_work_out_container_returns r where r.out_id = j.id and r.kind = 'boxes');

-- ---------------------------------------------------------------- the trigger: the returned totals of a challan go up -> a return line; down -> the unchecked lines shrink
create or replace function trg_container_returns() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_kind  text;
  v_old   int;
  v_new   int;
  v_delta int;
  r       record;
  v_take  int;
begin
  foreach v_kind in array array['crates', 'boxes'] loop
    v_old := case when v_kind = 'crates' then old.crates_returned else old.boxes_returned end;
    v_new := case when v_kind = 'crates' then new.crates_returned else new.boxes_returned end;
    v_delta := v_new - v_old;
    if v_delta > 0 then
      insert into job_work_out_container_returns (out_id, kind, qty, returned_on, created_by)
      values (new.id, v_kind, v_delta, coalesce(new.received_on, current_date), coalesce(_who(), ''));
    elsif v_delta < 0 then
      -- a correction downwards takes back from the lines that are still waiting to be checked, newest first; a line that was checked is not touched here
      v_delta := -v_delta;
      for r in select id, qty from job_work_out_container_returns where out_id = new.id and kind = v_kind and status = 'Pending' order by id desc for update loop
        exit when v_delta <= 0;
        v_take := least(r.qty, v_delta);
        if v_take = r.qty then delete from job_work_out_container_returns where id = r.id;
        else update job_work_out_container_returns set qty = qty - v_take where id = r.id; end if;
        v_delta := v_delta - v_take;
      end loop;
      if v_delta > 0 then
        raise exception '% of the % returned have already been checked (approved or rejected). Undo that check on the Crates tracking page first.', v_delta, v_kind;
      end if;
    end if;
  end loop;
  return new;
end $$;

drop trigger if exists job_work_out_container_returns on job_work_out;
create trigger job_work_out_container_returns after update of crates_returned, boxes_returned on job_work_out for each row execute function trg_container_returns();

-- ---------------------------------------------------------------- the read model
create or replace view v_job_work_out_container_returns as
select r.id, r.out_id, j.out_no, j.challan_no, mask_text(j.vendor, 'party_names') as vendor, r.kind, r.qty, r.returned_on, r.status,
       r.approved_qty, r.rejected_qty, r.reason, r.decided_by, r.decided_at, r.created_by, r.created_at
  from job_work_out_container_returns r join job_work_out j on j.id = r.out_id
 where is_active_user();
grant select on v_job_work_out_container_returns to authenticated;
revoke all on v_job_work_out_container_returns from anon;

-- ---------------------------------------------------------------- check a return: p_approved of them are good, the rest are rejected (a reason is needed for those)
create or replace function decide_container_return(p_id bigint, p_approved int, p_reason text, p_user text) returns void
language plpgsql security definer set search_path = public as $$
declare
  r      job_work_out_container_returns;
  v_rej  int;
  v_why  text := btrim(coalesce(p_reason, ''));
begin
  perform _require_user();
  perform _require_write('job_work_out');
  select * into r from job_work_out_container_returns where id = p_id for update;
  if not found then raise exception 'That return no longer exists.'; end if;
  if r.status <> 'Pending' then raise exception 'This return has already been checked. Undo the check first to change it.'; end if;
  if p_approved is null or p_approved < 0 or p_approved > r.qty then raise exception 'Approved must be between 0 and %.', r.qty; end if;
  v_rej := r.qty - p_approved;
  if v_rej > 0 and v_why = '' then raise exception 'Write why % %s are rejected (for example damaged, dirty, wrong size).', v_rej, case when r.kind = 'crates' then 'crate' else 'box' end; end if;
  update job_work_out_container_returns set
         approved_qty = p_approved, rejected_qty = v_rej, reason = case when v_rej > 0 then v_why else '' end,
         status = case when v_rej = 0 then 'Approved' when p_approved = 0 then 'Rejected' else 'Partly rejected' end,
         decided_by = coalesce(p_user, ''), decided_at = now()
   where id = p_id;
end $$;

create or replace function reopen_container_return(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_user();
  perform _require_write('job_work_out');
  update job_work_out_container_returns set status = 'Pending', approved_qty = 0, rejected_qty = 0, reason = '', decided_by = '', decided_at = null where id = p_id and status <> 'Pending';
  if not found then raise exception 'That return is not checked.'; end if;
end $$;

revoke all on function decide_container_return(bigint, int, text, text), reopen_container_return(bigint) from public, anon;
grant execute on function decide_container_return(bigint, int, text, text), reopen_container_return(bigint) to authenticated;
