-- ============================================================
-- 113 · Machine list: a Machine No. of its own
-- ============================================================
-- A machine now has a Name and a Machine No. (Bench / 15, Power Hammer / PH-01 …), both shown in the Machines list and offered together in the
-- forms ("Bench - 15"). Two machines may share a name when their numbers differ. Earlier machines keep their name and have no number until it is added.
-- Same rule as before for who may change the list (the Director or Plant Head). Safe to run twice.

alter table machines add column if not exists machine_no text not null default '';
alter table machines drop constraint if exists machines_name_key;                -- the name alone no longer has to be unique …
create unique index if not exists machines_name_no_key on machines (lower(btrim(name)), lower(btrim(machine_no)));   -- … the name together with the number does

create or replace function save_machine(p_id bigint, p_name text, p_machine_no text, p_stage text, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_no   text := btrim(coalesce(p_machine_no, ''));
begin
  perform _require_user();
  if not can_manage_masters() then raise exception 'Only the Director or Plant Head can change these lists.' using errcode = '42501'; end if;
  if v_name = '' then raise exception 'Enter the machine name.'; end if;
  if p_stage is null or p_stage not in ('cutting', 'forging', 'trimming', 'heatTreatment') then raise exception 'Choose the process the machine belongs to.'; end if;
  if p_id is null then
    insert into machines (name, machine_no, stage, active) values (v_name, v_no, p_stage::process_stage, coalesce(p_active, true));
  else
    update machines set name = v_name, machine_no = v_no, stage = p_stage::process_stage, active = coalesce(p_active, active) where id = p_id;
    if not found then raise exception 'That machine no longer exists.'; end if;
  end if;
exception when unique_violation then
  raise exception 'There is already a machine "%" with the number "%".', v_name, v_no;
end $$;

revoke all on function save_machine(bigint, text, text, text, boolean) from public, anon;
grant execute on function save_machine(bigint, text, text, text, boolean) to authenticated;
