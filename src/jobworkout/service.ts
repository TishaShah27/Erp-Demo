import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAccess } from '../auth/access';
import { dbMessage, supabase } from '../db/client';

/** Work we gave to somebody else (Workflow → Job Work Out). Entries only — our own inventory is never touched. */
export type OutStatus = 'Sent' | 'Received' | 'Cancelled';
export interface JobWorkOut {
  id: number;
  outNo: string;
  outDate: string;
  vendor: string;
  contact: string;
  phone: string;
  jobNo: string;
  item: string;
  process: string;
  qty: number;
  uom: string;
  challanNo: string;
  dueDate: string;
  remindDays: number;
  charges?: number;
  status: OutStatus;
  receivedOn: string;
  receivedQty?: number;
  remarks: string;
  createdBy: string;
  /** migration 102: the items of the challan (an entry made before it is one item) */
  items: OutItem[];
  /** plastic crates / packing boxes sent with the challan, and returned so far (running totals) */
  cratesSent: number;
  boxesSent: number;
  cratesReturned: number;
  boxesReturned: number;
  /** the party's own challan number for what came back */
  partyReturnChallan: string;
  /** the bags / cartons of the challan (none when everything is loose) */
  packs: OutPack[];
}
export interface OutItem {
  line: number;
  item: string;
  qty: number;
  uom: string;
  receivedQty?: number;
  /** migration 109: how many of the items that came back were rejected */
  rejectedQty?: number;
  /** migration 103: which bag / carton (OutPack.packNo) the item is in — empty when it is loose — and its weight in KG */
  packNo?: number;
  weightKg?: number;
}
/** a bag or a carton (or another kind of pack) of the challan; the items with its number are inside it */
export interface OutPack {
  packNo: number;
  packType: string;
  weightKg?: number;
}
export type OutInput = Omit<JobWorkOut, 'id' | 'status' | 'receivedOn' | 'receivedQty' | 'createdBy' | 'cratesReturned' | 'boxesReturned' | 'partyReturnChallan' | 'item' | 'qty' | 'uom' | 'jobNo' | 'items' | 'packs'> & {
  items: { item: string; qty: number; uom: string; packNo?: number; weightKg?: number }[];
  packs: OutPack[];
};
export interface ReceiveInput {
  receivedOn: string;
  partyReturnChallan: string;
  cratesReturned: number;
  boxesReturned: number;
  items: { line: number; receivedQty?: number; rejectedQty?: number }[];
}

const notSetUp = (m: string) => /v_job_work_out|save_job_work_out|set_job_work_out_status|delete_job_work_out|job_work_out_reminders|schema cache|does not exist/i.test(m);
const needs102 = (m: string) => /receive_job_work_out|job_work_out_items|crates_|boxes_/i.test(m);
const fail = (e: { message: string } | null) => {
  if (e)
    throw new Error(
      needs102(e.message)
        ? 'Crates, boxes and several items need the database update: run migration 102 in the Supabase SQL editor.'
        : notSetUp(e.message)
          ? 'Job Work Out is not set up in the database yet. Run migration 57 in the Supabase SQL editor.'
          : dbMessage(e as never),
    );
};
const n0 = (v: unknown) => (v == null ? 0 : Number(v));

export async function fetchJobWorkOut(): Promise<JobWorkOut[]> {
  const { data, error } = await supabase.from('v_job_work_out').select('*').order('out_date', { ascending: false }).order('id', { ascending: false });
  fail(error);
  return (data ?? []).map((r) => ({
    id: Number(r.id),
    outNo: r.out_no as string,
    outDate: (r.out_date as string) ?? '',
    vendor: (r.vendor as string) ?? '',
    contact: (r.contact as string) ?? '',
    phone: (r.phone as string) ?? '',
    jobNo: (r.job_no as string) ?? '',
    item: (r.item as string) ?? '',
    process: (r.process as string) ?? '',
    qty: Number(r.qty),
    uom: (r.uom as string) ?? 'PCS',
    challanNo: (r.challan_no as string) ?? '',
    dueDate: (r.due_date as string) ?? '',
    remindDays: Number(r.remind_days ?? 2),
    charges: r.charges == null ? undefined : Number(r.charges),
    status: r.status as OutStatus,
    receivedOn: (r.received_on as string) ?? '',
    receivedQty: r.received_qty == null ? undefined : Number(r.received_qty),
    remarks: (r.remarks as string) ?? '',
    createdBy: (r.created_by as string) ?? '',
    // before migration 102 there is no items list: the entry's own item is its only line
    items:
      Array.isArray(r.items) && r.items.length
        ? (r.items as Record<string, unknown>[]).map((x) => ({ line: n0(x.line), item: String(x.item ?? ''), qty: n0(x.qty), uom: String(x.uom ?? 'PCS'), receivedQty: x.received_qty == null ? undefined : Number(x.received_qty), rejectedQty: x.rejected_qty == null ? undefined : Number(x.rejected_qty), packNo: x.pack_no == null ? undefined : Number(x.pack_no), weightKg: x.weight_kg == null ? undefined : Number(x.weight_kg) }))
        : [{ line: 1, item: (r.item as string) ?? '', qty: Number(r.qty), uom: (r.uom as string) ?? 'PCS', receivedQty: r.received_qty == null ? undefined : Number(r.received_qty) }],
    cratesSent: n0(r.crates_sent),
    boxesSent: n0(r.boxes_sent),
    cratesReturned: n0(r.crates_returned),
    boxesReturned: n0(r.boxes_returned),
    partyReturnChallan: (r.party_return_challan as string) ?? '',
    packs: Array.isArray(r.packs) ? (r.packs as Record<string, unknown>[]).map((k) => ({ packNo: n0(k.pack_no), packType: String(k.pack_type ?? 'Bag'), weightKg: k.weight_kg == null ? undefined : Number(k.weight_kg) })) : [],
  }));
}

export async function saveJobWorkOut(id: number | null, i: OutInput, user: string): Promise<number> {
  const { data, error } = await supabase.rpc('save_job_work_out', {
    p_id: id,
    p_payload: {
      out_no: i.outNo, out_date: i.outDate || null, vendor: i.vendor, contact: i.contact, phone: i.phone, process: i.process,
      // the first item is sent the old way too, so a database without migration 102 still saves the entry (its first item)
      item: i.items[0]?.item ?? '', qty: i.items[0]?.qty ?? null, uom: i.items[0]?.uom ?? 'PCS',
      items: i.items.map((x) => ({ item: x.item, qty: x.qty, uom: x.uom, pack_no: x.packNo ?? null, weight_kg: x.weightKg ?? null })),
      packs: i.packs.map((k) => ({ pack_no: k.packNo, pack_type: k.packType, weight_kg: k.weightKg ?? null })),
      crates_sent: i.cratesSent, boxes_sent: i.boxesSent,
      challan_no: i.challanNo, due_date: i.dueDate || null, remind_days: i.remindDays, charges: i.charges ?? null, remarks: i.remarks,
    },
    p_user: user,
  });
  fail(error);
  return Number(data);
}

export async function setJobWorkOutStatus(id: number, status: OutStatus, receivedOn?: string, receivedQty?: number) {
  fail((await supabase.rpc('set_job_work_out_status', { p_id: id, p_status: status, p_received_on: receivedOn || null, p_received_qty: receivedQty ?? null })).error);
}

/** Received back (migration 102) — or, once received, update what came back (e.g. the last crates returned later). */
export async function receiveJobWorkOut(id: number, i: ReceiveInput) {
  fail(
    (
      await supabase.rpc('receive_job_work_out', {
        p_id: id,
        p_payload: {
          received_on: i.receivedOn || null,
          party_return_challan: i.partyReturnChallan,
          crates_returned: i.cratesReturned,
          boxes_returned: i.boxesReturned,
          items: i.items.map((x) => ({ line: x.line, received_qty: x.receivedQty ?? null, rejected_qty: x.rejectedQty ?? null })),
        },
      })
    ).error,
  );
}

// ------------------------------------------------------------------ crates and boxes
/** crates / boxes still with the party on one entry (none on a cancelled one) */
export const cratesPending = (j: JobWorkOut) => (j.status === 'Cancelled' ? 0 : Math.max(0, j.cratesSent - j.cratesReturned));
export const boxesPending = (j: JobWorkOut) => (j.status === 'Cancelled' ? 0 : Math.max(0, j.boxesSent - j.boxesReturned));

/** whole days the work was away: given → received back (or → today while it is still away) */
export function turnaroundDays(j: Pick<JobWorkOut, 'outDate' | 'receivedOn' | 'status'>): number | null {
  if (!j.outDate) return null;
  const end = j.status === 'Received' && j.receivedOn ? day(j.receivedOn) : day(new Date().toISOString().slice(0, 10));
  return Math.max(0, Math.round((end - day(j.outDate)) / 86400000));
}

export interface VendorBalance {
  vendor: string;
  entries: JobWorkOut[];
  open: number;
  cratesSent: number;
  cratesReturned: number;
  cratesPending: number;
  boxesSent: number;
  boxesReturned: number;
  boxesPending: number;
  /** average days away of the entries received back */
  avgDays: number | null;
  lastSent: string;
}

/** crates / boxes sent, returned and pending, and the turnaround, per vendor (cancelled entries left out) */
export function vendorBalances(list: JobWorkOut[]): VendorBalance[] {
  const by = new Map<string, JobWorkOut[]>();
  for (const j of list) {
    if (j.status === 'Cancelled') continue;
    const k = j.vendor || '—';
    by.set(k, [...(by.get(k) ?? []), j]);
  }
  return [...by.entries()]
    .map(([vendor, entries]) => {
      const back = entries.filter((j) => j.status === 'Received').map((j) => turnaroundDays(j)).filter((x): x is number => x != null);
      return {
        vendor,
        entries: entries.slice().sort((a, b) => b.outDate.localeCompare(a.outDate) || b.id - a.id),
        open: entries.filter((j) => j.status === 'Sent').length,
        cratesSent: entries.reduce((t, j) => t + j.cratesSent, 0),
        cratesReturned: entries.reduce((t, j) => t + j.cratesReturned, 0),
        cratesPending: entries.reduce((t, j) => t + cratesPending(j), 0),
        boxesSent: entries.reduce((t, j) => t + j.boxesSent, 0),
        boxesReturned: entries.reduce((t, j) => t + j.boxesReturned, 0),
        boxesPending: entries.reduce((t, j) => t + boxesPending(j), 0),
        avgDays: back.length ? Math.round((back.reduce((t, x) => t + x, 0) / back.length) * 10) / 10 : null,
        lastSent: entries.reduce((m, j) => (j.outDate > m ? j.outDate : m), ''),
      };
    })
    .sort((a, b) => b.cratesPending + b.boxesPending - (a.cratesPending + a.boxesPending) || a.vendor.localeCompare(b.vendor));
}

/** "2 Crates pending at Delta Electronics" / "2 Crates and 1 Box pending at …" */
export function pendingText(v: Pick<VendorBalance, 'vendor' | 'cratesPending' | 'boxesPending'>) {
  const parts = [v.cratesPending ? `${v.cratesPending} Crate${v.cratesPending === 1 ? '' : 's'}` : '', v.boxesPending ? `${v.boxesPending} Box${v.boxesPending === 1 ? '' : 'es'}` : ''].filter(Boolean);
  return parts.length ? `${parts.join(' and ')} pending at ${v.vendor}` : '';
}

/** "Brass Bush, Brass Nut" — the item names of an entry */
export const itemNames = (j: JobWorkOut) => j.items.map((x) => x.item).join(', ');
/** the total quantity when every item has the same unit (else null) */
export function totalQty(items: { qty: number; uom: string }[]): { qty: number; uom: string } | null {
  if (!items.length || items.some((x) => x.uom !== items[0].uom)) return null;
  return { qty: Math.round(items.reduce((t, x) => t + x.qty, 0) * 1000) / 1000, uom: items[0].uom };
}

export async function deleteJobWorkOut(id: number) {
  fail((await supabase.rpc('delete_job_work_out', { p_id: id })).error);
}

// ------------------------------------------------------------------ due dates
const day = (iso: string) => Date.parse(iso.slice(0, 10) + 'T00:00:00');
/** whole days from today to the due date: 0 = today, negative = late; null when there is no due date */
export function daysLeft(j: Pick<JobWorkOut, 'dueDate'>): number | null {
  if (!j.dueDate) return null;
  const t = new Date();
  const local = Date.parse(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}T00:00:00`);
  return Math.round((day(j.dueDate) - local) / 86400000);
}
export const dueLabel = (n: number) => (n < 0 ? `${-n} day${n === -1 ? '' : 's'} overdue` : n === 0 ? 'Due today' : `Due in ${n} day${n === 1 ? '' : 's'}`);
/** an open entry whose reminder window has started (or that is already late) */
export const needsReminder = (j: JobWorkOut) => {
  const n = j.status === 'Sent' ? daysLeft(j) : null;
  return n !== null && n <= j.remindDays;
};

/**
 * The job-work-out entries the signed-in person may see, with the ones that need a reminder.
 * Once an hour it also asks the database to send the reminder notifications (once a day per entry) — it quietly does nothing until migration 57 is run.
 */
export function useJobWorkOut() {
  const { canRead, user } = useAccess();
  const allowed = canRead('job_work_out');
  const [items, setItems] = useState<JobWorkOut[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!allowed) return;
    try {
      setItems(await fetchJobWorkOut());
      setError(null);
    } catch (e) {
      setItems([]);
      setError(e instanceof Error ? e.message : String(e));
    }
    setLoaded(true);
  }, [allowed]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!allowed || !user) return;
    const ask = () => void supabase.rpc('job_work_out_reminders').then(() => undefined, () => undefined);
    ask();
    const t = window.setInterval(ask, 3600_000);
    return () => window.clearInterval(t);
  }, [allowed, user]);

  const due = useMemo(() => items.filter(needsReminder).sort((a, b) => (daysLeft(a) ?? 0) - (daysLeft(b) ?? 0)), [items]);
  return { items, due, loaded, error, reload };
}
