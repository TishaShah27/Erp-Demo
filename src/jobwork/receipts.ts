import { useCallback, useEffect, useState } from 'react';
import { useAccess } from '../auth/access';
import { dbMessage, supabase } from '../db/client';

/**
 * Job Work In receipts (supabase/migrations/105): material received from a customer is recorded first (status Waiting) and added to the workflow by
 * hand ("Add to workflow" makes the job cards). A receipt keeps exactly what the Receive form takes: the header (customer, challan, work to be done,
 * QC, due date, charges) and the lines.
 */
export interface WorkReceipt {
  id: number;
  receiptNo: string;
  status: 'Waiting' | 'In workflow';
  customer: string;
  challanNo: string;
  header: Record<string, unknown>;
  lines: Record<string, unknown>[];
  jobNos: string[];
  createdBy: string;
  createdAt: string;
}

/** other parts of the app (the Receive form is opened by the action host) ask the list to read again with this */
export const RECEIPTS_CHANGED = 'ff:receipts-changed';

const notSetUp = (m: string) => /v_job_work_receipts|save_job_work_receipt|release_job_work_receipt|delete_job_work_receipt|schema cache|does not exist/i.test(m);
const fail = (e: { message: string } | null) => {
  if (e) throw new Error(notSetUp(e.message) ? 'Receipts waiting for the workflow need the database update: run migration 105 in the Supabase SQL editor.' : dbMessage(e as never));
};

export async function fetchReceipts(): Promise<WorkReceipt[]> {
  const { data, error } = await supabase.from('v_job_work_receipts').select('*').eq('status', 'Waiting').order('created_at', { ascending: false });
  fail(error);
  return (data ?? []).map((r) => ({
    id: Number(r.id),
    receiptNo: r.receipt_no as string,
    status: r.status as WorkReceipt['status'],
    customer: (r.customer as string) ?? '',
    challanNo: (r.challan_no as string) ?? '',
    header: (r.header ?? {}) as Record<string, unknown>,
    lines: Array.isArray(r.lines) ? (r.lines as Record<string, unknown>[]) : [],
    jobNos: (r.job_nos as string[]) ?? [],
    createdBy: (r.created_by as string) ?? '',
    createdAt: (r.created_at as string) ?? '',
  }));
}

export const releaseReceipt = async (id: number, user: string): Promise<string[]> => {
  const { data, error } = await supabase.rpc('release_job_work_receipt', { p_id: id, p_user: user });
  fail(error);
  return (data ?? []) as string[];
};
export const deleteReceipt = async (id: number) => fail((await supabase.rpc('delete_job_work_receipt', { p_id: id })).error);

/** the receipts that are waiting to be added to the workflow */
export function useReceipts() {
  const { canRead } = useAccess();
  const allowed = canRead('job_work');
  const [items, setItems] = useState<WorkReceipt[]>([]);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    if (!allowed) return;
    try {
      setItems(await fetchReceipts());
      setError('');
    } catch (e) {
      setItems([]);
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [allowed]);
  useEffect(() => {
    void reload();
    const again = () => void reload();
    window.addEventListener(RECEIPTS_CHANGED, again);
    return () => window.removeEventListener(RECEIPTS_CHANGED, again);
  }, [reload]);
  return { items, error, reload };
}
