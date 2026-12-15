-- ============================================================
-- 110 · SAP — training and SOP portal
-- ============================================================
-- A place for the company's Rules & Regulations, PDFs and Training Videos, set out by the post they are for (Supervisor, Operator, QC …) so a new person
-- finds what they have to read and watch. The files live in the private storage bucket "sap-docs"; sap_documents holds what each one is.
--   · everybody who may open the SAP page can read and download
--   · who may add / remove = Write on the SAP page (Director and Plant Head by default)
-- Safe to run twice.

create table if not exists sap_documents (
  id          bigint generated always as identity primary key,
  kind        text not null check (kind in ('Rules', 'PDF', 'Video')),
  title       text not null check (btrim(title) <> ''),
  post        text not null default 'All',                 -- who it is for: All, Supervisor, Operator, QC …
  description text not null default '',
  file_path   text not null,                                -- the file in the bucket sap-docs
  file_name   text not null default '',
  mime        text not null default '',
  size_bytes  bigint not null default 0,
  created_by  text not null default '',
  created_at  timestamptz not null default now()
);
create index if not exists sap_documents_post_idx on sap_documents (post, kind);
alter table sap_documents enable row level security;
revoke all on sap_documents from anon, authenticated;

create or replace view v_sap_documents as
select id, kind, title, post, description, file_path, file_name, mime, size_bytes, created_by, created_at from sap_documents where is_active_user();
grant select on v_sap_documents to authenticated;
revoke all on v_sap_documents from anon;

create or replace function save_sap_document(p_kind text, p_title text, p_post text, p_description text, p_file_path text, p_file_name text, p_mime text, p_size bigint, p_user text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  perform _require_user();
  perform _require_write('sap');
  if p_kind not in ('Rules', 'PDF', 'Video') then raise exception 'Choose what kind of file it is.'; end if;
  if btrim(coalesce(p_title, '')) = '' then raise exception 'Enter the title.'; end if;
  if btrim(coalesce(p_file_path, '')) = '' then raise exception 'The file was not uploaded.'; end if;
  insert into sap_documents (kind, title, post, description, file_path, file_name, mime, size_bytes, created_by)
  values (p_kind, btrim(p_title), coalesce(nullif(btrim(p_post), ''), 'All'), btrim(coalesce(p_description, '')), p_file_path, coalesce(p_file_name, ''), coalesce(p_mime, ''), coalesce(p_size, 0), coalesce(p_user, ''))
  returning id into v_id;
  return v_id;
end $$;

create or replace function delete_sap_document(p_id bigint) returns text
language plpgsql security definer set search_path = public as $$
declare v_path text;
begin
  perform _require_user();
  perform _require_write('sap');
  delete from sap_documents where id = p_id returning file_path into v_path;
  return v_path;                                            -- the app removes the file from the bucket
end $$;

revoke all on function save_sap_document(text, text, text, text, text, text, text, bigint, text), delete_sap_document(bigint) from public, anon;
grant execute on function save_sap_document(text, text, text, text, text, text, text, bigint, text), delete_sap_document(bigint) to authenticated;

-- ---------------------------------------------------------------- the files (private bucket: PDFs, Word / PowerPoint, pictures and videos up to 200 MB)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sap-docs', 'sap-docs', false, 200 * 1024 * 1024,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime', 'application/msword',
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-powerpoint',
              'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists sap_docs_read on storage.objects;
create policy sap_docs_read on storage.objects for select to authenticated using (bucket_id = 'sap-docs' and public.is_active_user());
drop policy if exists sap_docs_insert on storage.objects;
create policy sap_docs_insert on storage.objects for insert to authenticated with check (bucket_id = 'sap-docs' and public.is_active_user() and public.page_level('sap') = 'write');
drop policy if exists sap_docs_delete on storage.objects;
create policy sap_docs_delete on storage.objects for delete to authenticated using (bucket_id = 'sap-docs' and public.page_level('sap') = 'write');

-- ---------------------------------------------------------------- the page in Access Control
insert into app_resources (key, label, section, sort, writable) values ('sap', 'SAP — Training & SOP', 'SAP', 900, true)
on conflict (key) do update set label = excluded.label, section = excluded.section, sort = excluded.sort, writable = excluded.writable;
insert into role_page_access (role, resource, level)
  select r, 'sap', case when r = 'plant_head' then 'write' else 'read' end from unnest(array['plant_head', 'accounts', 'qc', 'operator', 'viewer']::app_role[]) r
on conflict (role, resource) do nothing;
