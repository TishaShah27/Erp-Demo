import { useCallback, useEffect, useState } from 'react';
import { useAccess } from '../auth/access';
import { supabase } from '../db/client';
import type { ERPState } from '../store/types';
import { buildPartyInventory } from './PartyInventory';
import { RECEIPTS_CHANGED, type WorkReceipt } from './receipts';

/**
 * KG taken from a party's material by a job card made from + New Job Card → Job Work / Party Material (supabase/migrations/114).
 * kind 'cut' = the job card's Total Weight, 'end_piece' = its End Piece. Nothing here touches our own Raw Inventory.
 */
export interface PartyUse {
  jobNo: string;
  party: string;
  material: string;
  sizeMm: number | null;
  kg: number;
  kind: 'cut' | 'end_piece';
}

export const PARTY_USE_CHANGED = 'ff:party-use-changed';

export async function fetchPartyUse(): Promise<PartyUse[]> {
  const { data, error } = await supabase.from('v_party_stock_use').select('*');
  if (error) return []; // before migration 114 there is no such view: nothing was taken this way
  return (data ?? []).map((r) => ({
    jobNo: String(r.job_no),
    party: String(r.party ?? ''),
    material: String(r.material ?? ''),
    sizeMm: r.size_mm == null ? null : Number(r.size_mm),
    kg: Number(r.kg),
    kind: r.kind as PartyUse['kind'],
  }));
}

export function usePartyUse() {
  const { canRead } = useAccess();
  const allowed = canRead('job_work') || canRead('cutting');
  const [items, setItems] = useState<PartyUse[]>([]);
  const reload = useCallback(async () => {
    if (allowed) setItems(await fetchPartyUse());
  }, [allowed]);
  useEffect(() => {
    void reload();
    window.addEventListener(PARTY_USE_CHANGED, reload);
    window.addEventListener(RECEIPTS_CHANGED, reload);
    return () => {
      window.removeEventListener(PARTY_USE_CHANGED, reload);
      window.removeEventListener(RECEIPTS_CHANGED, reload);
    };
  }, [reload]);
  return items;
}

export interface PartyStockRow {
  party: string;
  material: string;
  size?: number;
  /** KG of this party's material of this size that is left */
  kg: number;
}

const keyOf = (party: string, material: string, size?: number | null) => `${party.toLowerCase().trim()}|${material.toLowerCase().trim()}|${size ?? ''}`;

/** what each party still has with us, per material and size: Party Inventory's balance plus the receipts still waiting for Do Job Work */
export function partyStockRows(state: ERPState, receipts: WorkReceipt[], use: PartyUse[]): PartyStockRow[] {
  const m = new Map<string, PartyStockRow>();
  for (const r of buildPartyInventory(state, use)) {
    if (r.material === '—') continue;
    m.set(keyOf(r.party, r.material, r.size), { party: r.party, material: r.material, size: r.size, kg: r.recvKg - r.usedKg });
  }
  for (const rc of receipts) {
    for (const l of rc.lines as Record<string, any>[]) {
      const material = String(l.material ?? '').trim();
      const kg = Number(l.received_weight) || 0;
      if (!material || !(kg > 0)) continue;
      const size = l.size_mm != null && l.size_mm !== '' ? Number(l.size_mm) : undefined;
      const k = keyOf(rc.customer, material, size);
      const row = m.get(k) ?? { party: rc.customer, material, size, kg: 0 };
      row.kg += kg;
      m.set(k, row);
    }
  }
  return [...m.values()].filter((r) => r.kg > 0.0005).sort((a, b) => a.party.localeCompare(b.party) || a.material.localeCompare(b.material) || (a.size ?? 0) - (b.size ?? 0));
}
