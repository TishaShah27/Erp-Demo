-- ============================================================
-- 76 · Metal prices: every grade of the circular, saved in one go
-- ============================================================
-- NALCO's price circular lists many grades (IA10 ... IE20 ...) with the basic ex-works price per tonne from one date.
-- This adds the description of each grade and a function that saves the whole circular at once (a grade already saved for that date is replaced).
-- Needs 75. Safe to run twice.

alter table metal_prices add column if not exists description text not null default '';

-- (a column can only be added at the END of an existing view)
create or replace view v_metal_prices as
select id, metal, grade, price_per_mt, effective_date, source, note, created_by, created_at, description
  from metal_prices where is_active_user();
grant select on v_metal_prices to authenticated;
revoke all on v_metal_prices from anon;

-- p_rows = [{ "grade": "IE07", "description": "Aluminium ingot", "price_per_mt": 323650 }, ...]; returns how many grades were saved
create or replace function save_metal_prices(p_effective date, p_source text, p_rows jsonb, p_user text) returns int
language plpgsql security definer set search_path = public as $$
declare
  x     jsonb;
  v_n   int := 0;
  v_g   text;
  v_p   numeric;
begin
  perform _require_user();
  if not _is_full_access() then raise exception 'Only the Director or the Plant Head can enter the metal prices.' using errcode = '42501'; end if;
  if p_effective is null then raise exception 'Enter the date the prices are effective from.'; end if;
  if p_effective > current_date + 7 then raise exception 'The effective date is too far ahead.'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'There are no prices to save.'; end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    v_g := upper(btrim(coalesce(x ->> 'grade', '')));
    v_p := nullif(x ->> 'price_per_mt', '')::numeric;
    if v_g = '' then raise exception 'A row has no grade.'; end if;
    if not (coalesce(v_p, 0) > 0) then raise exception 'The price of % is missing.', v_g; end if;
    insert into metal_prices (grade, description, price_per_mt, effective_date, source, created_by)
    values (v_g, btrim(coalesce(x ->> 'description', '')), round(v_p, 2), p_effective, coalesce(nullif(btrim(p_source), ''), 'Entered by hand'), coalesce(p_user, ''))
    on conflict (metal, grade, effective_date) do update
       set price_per_mt = excluded.price_per_mt, description = excluded.description, source = excluded.source, created_by = excluded.created_by, created_at = now();
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke all on function save_metal_prices(date, text, jsonb, text) from public, anon;
grant execute on function save_metal_prices(date, text, jsonb, text) to authenticated;
