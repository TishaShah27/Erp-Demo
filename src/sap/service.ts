import { useCallback, useEffect, useState } from 'react';
import { useAccess } from '../auth/access';
import { dbMessage, supabase } from '../db/client';

/** SAP — the training and SOP portal (supabase/migrations/110): Rules & Regulations, PDFs and training videos, by the post they are for. */
export type SapKind = 'Rules' | 'PDF' | 'Video';
export interface SapDoc {
  id: number;
  kind: SapKind;
  title: string;
  post: string;
  description: string;
  filePath: string;
  fileName: string;
  mime: string;
  sizeBytes: number;
  createdBy: string;
  createdAt: string;
}
export const SAP_POSTS = ['All', 'Director', 'Plant Head', 'Supervisor', 'Operator', 'QC Inspector', 'Store', 'Accounts', 'Maintenance', 'Safety'];
export const MAX_SAP_BYTES = 200 * 1024 * 1024;

const notSetUp = (m: string) => /v_sap_documents|save_sap_document|delete_sap_document|sap-docs|schema cache|does not exist|bucket/i.test(m);
const fail = (e: { message: string } | null) => {
  if (e) throw new Error(notSetUp(e.message) ? 'SAP is not set up in the database yet. Run migration 110 in the Supabase SQL editor.' : dbMessage(e as never));
};

export async function fetchSap(): Promise<SapDoc[]> {
  const { data, error } = await supabase.from('v_sap_documents').select('*').order('created_at', { ascending: false });
  fail(error);
  return (data ?? []).map((r) => ({ id: Number(r.id), kind: r.kind as SapKind, title: r.title as string, post: (r.post as string) ?? 'All', description: (r.description as string) ?? '', filePath: r.file_path as string, fileName: (r.file_name as string) ?? '', mime: (r.mime as string) ?? '', sizeBytes: Number(r.size_bytes ?? 0), createdBy: (r.created_by as string) ?? '', createdAt: (r.created_at as string) ?? '' }));
}

export async function uploadSap(file: File, kind: SapKind, title: string, post: string, description: string, user: string) {
  if (file.size > MAX_SAP_BYTES) throw new Error('That file is larger than 200 MB.');
  const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, '-');
  const path = `${kind.toLowerCase()}/${Date.now()}-${safe}`;
  const up = await supabase.storage.from('sap-docs').upload(path, file, { contentType: file.type || undefined, upsert: false });
  if (up.error) throw new Error(notSetUp(up.error.message) ? 'SAP is not set up in the database yet. Run migration 110 in the Supabase SQL editor.' : up.error.message);
  const { error } = await supabase.rpc('save_sap_document', { p_kind: kind, p_title: title, p_post: post, p_description: description, p_file_path: path, p_file_name: file.name, p_mime: file.type, p_size: file.size, p_user: user });
  if (error) {
    await supabase.storage.from('sap-docs').remove([path]); // the file is not kept when its record could not be saved
    fail(error);
  }
}
export async function removeSap(id: number) {
  const { data, error } = await supabase.rpc('delete_sap_document', { p_id: id });
  fail(error);
  if (data) await supabase.storage.from('sap-docs').remove([String(data)]);
}
export async function sapUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from('sap-docs').createSignedUrl(path, 3600);
  if (error || !data) throw new Error(error?.message ?? 'Could not open the file.');
  return data.signedUrl;
}

export function useSap() {
  const { canRead } = useAccess();
  const allowed = canRead('sap');
  const [items, setItems] = useState<SapDoc[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    if (!allowed) return;
    try {
      setItems(await fetchSap());
      setError('');
    } catch (e) {
      setItems([]);
      setError(e instanceof Error ? e.message : String(e));
    }
    setLoaded(true);
  }, [allowed]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { items, loaded, error, reload };
}
