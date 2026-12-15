-- ============================================================
-- 104 · Job Work In: heat treatment only — item, weight and bags
-- ============================================================
-- When the only work to be done is Heat Treatment, the customer's parts are received as an item, its weight and the number of bags — there is no
-- product to make it into. The receipt line then names no real product: it uses one built-in item, "Job work — Heat Treatment" (P-JW-HT), and
-- the number of BAGS is the quantity of the job card (the job card counts bags, not pieces).
--   · job_work.bags                the bags received on the line (a separate view, v_job_work_bags, so the main view is not touched)
--   · P-JW-HT                      the built-in product; its heat-treatment settings are 0 (there is no standard — they are typed at the Heat Treatment step)
--   · receive_job_work             stores the bags of a line
-- Needs 26, 91, 99. Safe to run twice.

alter table job_work add column if not exists bags int check (bags is null or bags > 0);

create or replace view v_job_work_bags as
select w.job_no, w.bags from job_work w where w.bags is not null and is_active_user();
grant select on v_job_work_bags to authenticated;
revoke all on v_job_work_bags from anon;

-- the built-in product has no heat-treatment standard: allow 0 for temperature and soak time (everything else still needs a real value)
do $$
declare c record;
begin
  for c in select con.conname from pg_constraint con
            where con.conrelid = 'products'::regclass and con.contype = 'c'
              and (pg_get_constraintdef(con.oid) ilike '%ht_temperature > 0%' or pg_get_constraintdef(con.oid) ilike '%ht_soak_minutes > 0%') loop
    execute format('alter table products drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'products'::regclass and conname = 'products_ht_temperature_ck') then
    alter table products add constraint products_ht_temperature_ck check (ht_temperature >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'products'::regclass and conname = 'products_ht_soak_ck') then
    alter table products add constraint products_ht_soak_ck check (ht_soak_minutes >= 0);
  end if;
end $$;

do $$
declare v_mat text;
begin
  if not exists (select 1 from products where id = 'P-JW-HT') then
    select material into v_mat from material_master order by material limit 1;
    if v_mat is null then raise exception 'Material Master is empty — run seed.sql first.'; end if;
    insert into products (id, code, name, material, od, cutting_length, finished_weight, ht_temperature, ht_soak_minutes, ht_process, ht_quench, die_no, default_customer, active)
    values ('P-JW-HT', 'JW-HT', 'Job work — Heat Treatment', v_mat, 1, 1, 0.001, 0, 0, '', '', '', '', true);
  end if;
end $$;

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

do $$ begin
  perform _patch_fn('receive_job_work',
    $f$qty_estimated = v_est$f$,
    $f$qty_estimated = v_est,
           bags          = nullif(l ->> 'bags', '')::int$f$);
end $$;
