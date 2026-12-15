import { useCallback, useEffect, useState } from 'react';
import { useAccess } from '../auth/access';
import { dbMessage, supabase } from '../db/client';

/**
 * Crates and packing boxes that came back from a party (supabase/migrations/107). Each time the returned total of a challan goes up, a return is
 * recorded; it then waits to be CHECKED — so many approved, the rest rejected with a reason.
 */
export type ReturnKind = 'crates' | 'boxes';
export type ReturnStatus = 'Pending' | 'Approved' | 'Rejected' | 'Partly rejected';
export interface ContainerReturn {
  id: number;
  outId: number;
  outNo: string;
  challanNo: string;
  vendor: string;
  kind: ReturnKind;
  qty: number;
  returnedOn: string;
  status: ReturnStatus;
  approvedQty: number;
  rejectedQty: number;
  reason: string;
  decidedBy: string;
  decidedAt: string;
}

/** other parts of the page ask the list to read again (the "Received back" box changes the returns) */
export const RETURNS_CHANGED = 'ff:container-returns-changed';

const notSetUp = (m: string) => /v_job_work_out_container_returns|decide_container_return|reopen_container_return|schema cache|does not exist/i.test(m);
const fail = (e: { message: string } | null) => {
  if (e) throw new Error(notSetUp(e.message) ? 'Crates tracking needs the database update: run migration 107 in the Supabase SQL editor.' : dbMessage(e as never));
};

export async function fetchReturns(): Promise<ContainerReturn[]> {
  const { data, error } = await supabase.from('v_job_work_out_container_returns').select('*').order('returned_on', { ascending: false }).order('id', { ascending: false });
  fail(error);
  return (data ?? []).map((r) => ({
    id: Number(r.id),
    outId: Number(r.out_id),
    outNo: (r.out_no as string) ?? '',
    challanNo: (r.challan_no as string) ?? '',
    vendor: (r.vendor as string) ?? '',
    kind: r.kind as ReturnKind,
    qty: Number(r.qty),
    returnedOn: (r.returned_on as string) ?? '',
    status: r.status as ReturnStatus,
    approvedQty: Number(r.approved_qty ?? 0),
    rejectedQty: Number(r.rejected_qty ?? 0),
    reason: (r.reason as string) ?? '',
    decidedBy: (r.decided_by as string) ?? '',
    decidedAt: (r.decided_at as string) ?? '',
  }));
}
export const decideReturn = async (id: number, approved: number, reason: string, user: string) => fail((await supabase.rpc('decide_container_return', { p_id: id, p_approved: approved, p_reason: reason, p_user: user })).error);
export const reopenReturn = async (id: number) => fail((await supabase.rpc('reopen_container_return', { p_id: id })).error);

export function useReturns() {
  const { canRead } = useAccess();
  const allowed = canRead('job_work_out');
  const [items, setItems] = useState<ContainerReturn[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    if (!allowed) return;
    try {
      setItems(await fetchReturns());
      setError('');
    } catch (e) {
      setItems([]);
      setError(e instanceof Error ? e.message : String(e));
    }
    setLoaded(true);
  }, [allowed]);
  useEffect(() => {
    void reload();
    const again = () => void reload();
    window.addEventListener(RETURNS_CHANGED, again);
    return () => window.removeEventListener(RETURNS_CHANGED, again);
  }, [reload]);
  return { items, loaded, error, reload };
}

/** one party's crates and boxes: what went, what came back, what was approved / rejected / is waiting to be checked, and what is still with them */
export interface ContainerBalance {
  vendor: string;
  crates: { sent: number; back: number; approved: number; rejected: number; waiting: number; withParty: number };
  boxes: { sent: number; back: number; approved: number; rejected: number; waiting: number; withParty: number };
}
export function containerBalances(
  challans: { vendor: string; status: string; cratesSent: number; boxesSent: number; cratesReturned: number; boxesReturned: number }[],
  returns: Pick<ContainerReturn, 'vendor' | 'kind' | 'qty' | 'status' | 'approvedQty' | 'rejectedQty'>[],
): ContainerBalance[] {
  const empty = () => ({ sent: 0, back: 0, approved: 0, rejected: 0, waiting: 0, withParty: 0 });
  const by = new Map<string, ContainerBalance>();
  const get = (v: string) => by.get(v) ?? (by.set(v, { vendor: v, crates: empty(), boxes: empty() }), by.get(v)!);
  for (const c of challans) {
    if (c.status === 'Cancelled') continue;
    const b = get(c.vendor || '—');
    b.crates.sent += c.cratesSent;
    b.crates.back += c.cratesReturned;
    b.boxes.sent += c.boxesSent;
    b.boxes.back += c.boxesReturned;
  }
  for (const r of returns) {
    const b = get(r.vendor || '—')[r.kind];
    b.approved += r.approvedQty;
    b.rejected += r.rejectedQty;
    if (r.status === 'Pending') b.waiting += r.qty;
  }
  for (const b of by.values()) {
    b.crates.withParty = Math.max(0, b.crates.sent - b.crates.back);
    b.boxes.withParty = Math.max(0, b.boxes.sent - b.boxes.back);
  }
  return [...by.values()].filter((b) => b.crates.sent + b.boxes.sent > 0).sort((a, b) => a.vendor.localeCompare(b.vendor));
}
