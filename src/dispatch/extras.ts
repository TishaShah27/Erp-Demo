import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../db/client';

/** Empty crates and scrap of a dispatch (supabase/migrations/112). */
export interface CrateLine { qty: number; weight: number }
export interface ScrapLine { type: string; bag?: number; weight: number }
export interface DispatchExtras {
  dispatchNo: string;
  cratesQty: number;
  cratesWeight: number;
  scrapWeight: number;
  crates: CrateLine[];
  scrap: ScrapLine[];
}
export const DEFAULT_SCRAP_TYPES = ['End Piece', 'Bhukki', 'Babri'];
export const EXTRAS_CHANGED = 'ff:dispatch-extras-changed';

export async function fetchExtras(): Promise<DispatchExtras[]> {
  const { data, error } = await supabase.from('v_dispatch_extras').select('*');
  if (error) return []; // not installed yet: no crates, no scrap
  return (data ?? []).map((r) => ({ dispatchNo: r.dispatch_no as string, cratesQty: Number(r.crates_qty ?? 0), cratesWeight: Number(r.crates_weight ?? 0), scrapWeight: Number(r.scrap_weight ?? 0), crates: (r.crates ?? []) as CrateLine[], scrap: (r.scrap ?? []) as ScrapLine[] }));
}

export function useDispatchExtras() {
  const [items, setItems] = useState<DispatchExtras[]>([]);
  const reload = useCallback(async () => setItems(await fetchExtras()), []);
  useEffect(() => {
    void reload();
    window.addEventListener(EXTRAS_CHANGED, reload as never);
    return () => window.removeEventListener(EXTRAS_CHANGED, reload as never);
  }, [reload]);
  return { items, of: (no: string) => items.find((x) => x.dispatchNo === no), reload };
}
